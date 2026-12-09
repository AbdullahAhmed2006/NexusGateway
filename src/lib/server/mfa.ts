import { randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import { decrypt, digest, encrypt } from "./credentials";
import { database } from "./db";
import type { Sql } from "./db";
import { HttpError, text } from "./http";
import { notifyAccount } from "./identity";
import { limitAttempts, newSession, requireRecent, requireSession, setSessionCookie } from "./session";
import type { Session } from "./session";

function authenticator(secret: string, email: string) {
  return new TOTP({ issuer: "Nexus Gateway", label: email, secret: Secret.fromBase32(secret) });
}

async function saveNewCodes(sql: Sql, ownerId: string) {
  const codes = Array.from({ length: 10 }, () => randomBytes(8).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"));
  const hashes = await Promise.all(codes.map((code) => digest("recovery codes", `${ownerId}:${code}`)));
  await sql.query("DELETE FROM nexus.recovery_codes WHERE owner_id = $1", [ownerId]);
  await sql.query(`
    INSERT INTO nexus.recovery_codes (owner_id, code_hash)
    SELECT $1, unnest($2::text[])
  `, [ownerId, hashes]);
  return codes;
}

async function takeTotpStep(sql: Sql, session: Session, secret: string, code: string) {
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "Enter the six-digit code from your authenticator.");
  const time = Date.now();
  const delta = authenticator(secret, session.email).validate({ token: code, timestamp: time, window: 1 });
  if (delta === null) throw new HttpError(400, "That authenticator code is invalid or expired.");
  const step = Math.floor(time / 30_000) + delta;
  const [changed] = await sql.query(`
    UPDATE nexus.accounts SET last_totp_step = $2 WHERE id = $1 AND last_totp_step < $2 RETURNING id
  `, [session.owner_id, step]);
  if (!changed) throw new HttpError(400, "That code has already been used. Wait for the next code.");
}

async function lockedSession(sql: Sql, session: Session) {
  const [account] = await sql.query<{ totp_secret: string | null; requires_enrollment: boolean }>(
    "SELECT totp_secret, requires_enrollment FROM nexus.accounts WHERE id = $1 FOR UPDATE", [session.owner_id],
  );
  const [active] = await sql.query<{ pending_totp: string | null }>(`
    SELECT pending_totp FROM nexus.sessions
    WHERE id = $1 AND owner_id = $2 AND level = $3 AND revoked_at IS NULL AND expires_at > now()
    FOR UPDATE
  `, [session.id, session.owner_id, session.level]);
  if (!account || !active) throw new HttpError(401, "Sign in again to continue.");
  return { ...account, ...active };
}

export async function handleFactor(input: Record<string, unknown>) {
  const code = text(input.code, 40).toUpperCase();
  const db = await database();
  switch (input.action) {
    case "enroll": {
      const session = await requireSession(["full", "reenroll"]);
      requireRecent(session);
      if (session.totp_secret && session.level !== "reenroll") throw new HttpError(409, "An authenticator is already active.");
      const secret = new Secret({ size: 20 }).base32;
      const [saved] = await db.query(`
        UPDATE nexus.sessions SET pending_totp = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING id
      `, [session.id, await encrypt(secret)]);
      if (!saved) throw new HttpError(401, "Sign in again to continue.");
      return { secret, qr: await QRCode.toDataURL(authenticator(secret, session.email).toString(), { width: 216, margin: 2 }) };
    }
    case "activate": {
      const session = await requireSession(["full", "reenroll"]);
      requireRecent(session);
      await limitAttempts("authenticator", session.owner_id, 8, 300);
      const result = await db.transaction(async (sql) => {
        const account = await lockedSession(sql, session);
        if (!account.pending_totp || (account.totp_secret && session.level !== "reenroll")) {
          throw new HttpError(409, "Start a new authenticator enrollment.");
        }
        await sql.query("UPDATE nexus.accounts SET last_totp_step = -1 WHERE id = $1", [session.owner_id]);
        await takeTotpStep(sql, session, await decrypt(account.pending_totp), code);
        await sql.query(`
          UPDATE nexus.accounts SET totp_secret = $2, requires_enrollment = false WHERE id = $1
        `, [session.owner_id, account.pending_totp]);
        const recoveryCodes = await saveNewCodes(sql, session.owner_id);
        await sql.query("UPDATE nexus.sessions SET revoked_at = now(), pending_totp = NULL WHERE owner_id = $1 AND revoked_at IS NULL", [session.owner_id]);
        return { recoveryCodes, session: await newSession(sql, session.owner_id, "full", session.device, session.password_verified) };
      });
      await setSessionCookie(result.session);
      return { recoveryCodes: result.recoveryCodes, level: "full" };
    }
    case "verify": {
      const session = await requireSession(["challenge"]);
      await limitAttempts("authenticator", session.owner_id, 8, 300);
      const next = await db.transaction(async (sql) => {
        const account = await lockedSession(sql, session);
        if (!account.totp_secret) throw new HttpError(409, "Sign in again to continue.");
        await takeTotpStep(sql, session, await decrypt(account.totp_secret), code);
        await sql.query("UPDATE nexus.sessions SET revoked_at = now() WHERE id = $1", [session.id]);
        return newSession(sql, session.owner_id, account.requires_enrollment ? "reenroll" : "full", session.device, session.password_verified);
      });
      await setSessionCookie(next);
      return { level: next.level };
    }
    case "recover": {
      const session = await requireSession(["challenge"]);
      if (!session.password_verified) throw new HttpError(403, "Sign in with your password to use a recovery code.");
      await limitAttempts("recovery code", session.owner_id, 6, 300);
      const next = await db.transaction(async (sql) => {
        await lockedSession(sql, session);
        const [consumed] = await sql.query(`
          DELETE FROM nexus.recovery_codes WHERE owner_id = $1 AND code_hash = $2 RETURNING owner_id
        `, [session.owner_id, await digest("recovery codes", `${session.owner_id}:${code}`)]);
        if (!consumed) throw new HttpError(400, "That recovery code is invalid or has already been used.");
        await sql.query(`
          UPDATE nexus.accounts SET requires_enrollment = true WHERE id = $1
        `, [session.owner_id]);
        await sql.query("UPDATE nexus.sessions SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL", [session.owner_id]);
        return newSession(sql, session.owner_id, "reenroll", session.device, true);
      });
      await setSessionCookie(next);
      await notifyAccount(session.email, "Nexus Gateway authenticator recovery started", "A recovery code was used. Enroll a new authenticator to restore workspace access.");
      return { level: "reenroll" };
    }
    case "regenerate": {
      const session = await requireSession();
      requireRecent(session);
      await limitAttempts("authenticator", session.owner_id, 8, 300);
      const recoveryCodes = await db.transaction(async (sql) => {
        const account = await lockedSession(sql, session);
        if (!account.totp_secret) throw new HttpError(409, "Enroll an authenticator first.");
        await takeTotpStep(sql, session, await decrypt(account.totp_secret), code);
        return saveNewCodes(sql, session.owner_id);
      });
      return { recoveryCodes, level: "full" };
    }
    default:
      throw new HttpError(400, "Choose an authenticator action.");
  }
}
