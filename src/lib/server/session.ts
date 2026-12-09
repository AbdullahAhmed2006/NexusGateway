import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { jwtVerify, SignJWT } from "jose";
import { digest, secretFor } from "./credentials";
import { database } from "./db";
import type { Sql } from "./db";
import { HttpError, uuid } from "./http";
import { localMode } from "./settings";

export type SessionLevel = "full" | "challenge" | "reenroll" | "reset";

export type Session = {
  id: string;
  owner_id: string;
  level: SessionLevel;
  password_verified: boolean;
  created_at: string | Date;
  last_seen: string | Date;
  expires_at: string | Date;
  device: string;
  pending_totp: string | null;
  email: string;
  totp_secret: string | null;
  last_totp_step: string | number;
  requires_enrollment: boolean;
};

const cookieName = localMode ? "nexus-local-session" : "__Host-nexus-session";
const cookieOptions = { httpOnly: true, secure: !localMode, sameSite: "lax" as const, path: "/" };
const issuer = "nexus-gateway";
const audience = "nexus-workspace";

export async function clearSessionCookie() {
  (await cookies()).set(cookieName, "", { ...cookieOptions, maxAge: 0 });
}

export async function currentSession() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return null;

  let ownerId: string;
  let sessionId: string;
  try {
    const { payload } = await jwtVerify(token, await secretFor("session signing"), {
      issuer, audience, algorithms: ["HS256"], requiredClaims: ["sub", "jti", "iat", "exp"],
    });
    if (!uuid(payload.sub) || !uuid(payload.jti)) return null;
    ownerId = payload.sub;
    sessionId = payload.jti;
  } catch {
    return null;
  }

  const db = await database();
  const [session] = await db.query<Session>(`
    SELECT s.*, a.email, a.totp_secret, a.last_totp_step, a.requires_enrollment
    FROM nexus.sessions s JOIN nexus.accounts a ON a.id = s.owner_id
    WHERE s.id = $1 AND s.owner_id = $2 AND a.verified
      AND s.revoked_at IS NULL AND s.expires_at > now()
  `, [sessionId, ownerId]);
  if (!session || (session.level === "full" && session.requires_enrollment)) return null;
  if (Date.now() - new Date(session.last_seen).getTime() > 60_000) {
    await db.query("UPDATE nexus.sessions SET last_seen = now() WHERE id = $1", [sessionId]);
  }
  return session;
}

export async function requireSession(levels: readonly SessionLevel[] = ["full"]) {
  const session = await currentSession();
  if (!session) throw new HttpError(401, "Sign in to continue.");
  if (!levels.includes(session.level)) throw new HttpError(403, "Complete account verification to continue.");
  return session;
}

export function requireRecent(session: Session) {
  if (Date.now() - new Date(session.created_at).getTime() > 10 * 60_000) {
    throw new HttpError(403, "Sign out and sign in again before changing account security.");
  }
}

export async function newSession(
  sql: Sql, ownerId: string, level: SessionLevel, device: string, passwordVerified = false,
) {
  const id = randomUUID();
  const maxAge = level === "full" ? 7 * 24 * 3600 : 15 * 60;
  await sql.query(`
    INSERT INTO nexus.sessions (id, owner_id, level, device, password_verified, expires_at)
    VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 second')
  `, [id, ownerId, level, device.slice(0, 300), passwordVerified, maxAge]);
  return { id, ownerId, maxAge, level };
}

export async function setSessionCookie(session: Awaited<ReturnType<typeof newSession>>) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(issuer).setAudience(audience).setSubject(session.ownerId)
    .setJti(session.id).setIssuedAt().setExpirationTime(`${session.maxAge}s`)
    .sign(await secretFor("session signing"));
  (await cookies()).set(cookieName, token, { ...cookieOptions, maxAge: session.maxAge });
}

export async function limitAttempts(topic: string, subject: string, max: number, windowSeconds: number) {
  const db = await database();
  const bucket = await digest("rate-limit key", `${topic}:${subject}`);
  const [result] = await db.query<{ attempts: number }>(`
    INSERT INTO nexus.auth_rate_limits (bucket, attempts, expires_at)
    VALUES ($1, 1, now() + $2 * interval '1 second')
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN auth_rate_limits.expires_at <= now() THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, $3) END,
      expires_at = CASE WHEN auth_rate_limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE auth_rate_limits.expires_at END
    RETURNING attempts
  `, [bucket, windowSeconds, max + 1]);
  if (result.attempts > max) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
}

export async function clearAttempts(topic: string, subject: string) {
  const db = await database();
  await db.query("DELETE FROM nexus.auth_rate_limits WHERE bucket = $1", [
    await digest("rate-limit key", `${topic}:${subject}`),
  ]);
}
