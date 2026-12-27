import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { createServerSupabaseClient } from "../supabase/server";
import { checkPassword, digest, hashPassword, validEmail, validPassword } from "./credentials";
import { database } from "./db";
import type { Sql } from "./db";
import { HttpError, text } from "./http";
import { localMode, requestOrigin } from "./settings";
import { clearAttempts, currentSession, limitAttempts, newSession, requireSession, setSessionCookie } from "./session";

type Account = {
  id: string;
  email: string;
  password_hash: string | null;
  verified: boolean;
  requires_enrollment: boolean;
  totp_secret: string | null;
};

type LinkPurpose = "verify" | "reset";
const confirmation = "If this email can receive a verification code, check your inbox for the 6-digit code or verification link.";
const resetConfirmation = "If an account exists for this email, you will receive a password reset link.";

async function localLink(sql: Sql, account: Account, purpose: LinkPurpose, origin: string) {
  const token = randomBytes(32).toString("base64url");
  const hours = purpose === "verify" ? 24 : 1;
  await sql.query("DELETE FROM nexus.auth_links WHERE owner_id = $1 AND purpose = $2", [account.id, purpose]);
  await sql.query(`
    INSERT INTO nexus.auth_links (token_hash, owner_id, purpose, expires_at)
    VALUES ($1, $2, $3, now() + $4 * interval '1 hour')
  `, [await digest("email links", token), account.id, purpose, hours]);
  const url = new URL("/auth/confirm", origin);
  url.hash = new URLSearchParams({ purpose, token }).toString();
  await sql.query(
    "INSERT INTO nexus.demo_mail (recipient, subject, action_url) VALUES ($1, $2, $3)",
    [account.email, purpose === "verify" ? "Verify your Nexus Gateway email" : "Reset your Nexus Gateway password", url.toString()],
  );
}

async function localOtp(sql: Sql, account: Account) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await sql.query("DELETE FROM nexus.auth_links WHERE owner_id = $1 AND purpose = 'otp'", [account.id]);
  await sql.query(`
    INSERT INTO nexus.auth_links (token_hash, owner_id, purpose, expires_at)
    VALUES ($1, $2, 'otp', now() + interval '15 minutes')
  `, [await digest("email otp", `${account.id}:${code}`), account.id]);
  await sql.query(
    "INSERT INTO nexus.demo_mail (recipient, subject) VALUES ($1, $2)",
    [account.email, `Your Nexus Gateway verification code is ${code}`],
  );
}

export async function notifyAccount(email: string, subject: string, message: string) {
  if (localMode) {
    const db = await database();
    await db.query("INSERT INTO nexus.demo_mail (recipient, subject) VALUES ($1, $2)", [email, subject]);
    return true;
  }
  if (!process.env.NEXUS_SMTP_URL?.startsWith("smtps://") || !process.env.NEXUS_MAIL_FROM) return false;
  try {
    const transport = nodemailer.createTransport(process.env.NEXUS_SMTP_URL);
    await transport.sendMail({ from: process.env.NEXUS_MAIL_FROM, to: email, subject, text: message });
    return true;
  } catch {
    return false;
  }
}

export async function register(input: Record<string, unknown>, request: Request) {
  const email = validEmail(input.email);
  const password = validPassword(input.password, true);
  const name = text(input.full_name, 80) || email.split("@")[0].slice(0, 80);
  await limitAttempts("signup", email, 4, 300);
  if (!localMode) {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${requestOrigin(request)}/auth/callback`, data: { full_name: name } },
    });
    if (error && error.code !== "user_already_exists") throw new HttpError(400, "Registration could not be completed. Check your details or try again later.");
    if (data.session) {
      await supabase.auth.signOut({ scope: "local" });
      throw new HttpError(503, "Email verification is currently unavailable.");
    }
    return confirmation;
  }

  const db = await database();
  const hash = await hashPassword(password);
  await db.transaction(async (sql) => {
    const [account] = await sql.query<Account>(`
      INSERT INTO nexus.accounts (id, email, password_hash) VALUES ($1, $2, $3)
      ON CONFLICT (email) DO NOTHING RETURNING *
    `, [randomUUID(), email, hash]);
    if (!account) return;
    await sql.query("INSERT INTO nexus.profiles (owner_id, display_name) VALUES ($1, $2)", [account.id, name]);
    await localLink(sql, account, "verify", requestOrigin(request));
    await localOtp(sql, account);
  });
  return confirmation;
}

export async function resendVerification(input: Record<string, unknown>, request: Request) {
  const email = validEmail(input.email);
  await limitAttempts("resend email", email, 4, 300);
  if (!localMode) {
    await (await createServerSupabaseClient()).auth.resend({
      type: "signup", email, options: { emailRedirectTo: `${requestOrigin(request)}/auth/callback` },
    });
    return confirmation;
  }
  const db = await database();
  await db.transaction(async (sql) => {
    const [account] = await sql.query<Account>("SELECT * FROM nexus.accounts WHERE email = $1 AND NOT verified FOR UPDATE", [email]);
    if (account) {
      await localLink(sql, account, "verify", requestOrigin(request));
      await localOtp(sql, account);
    }
  });
  return confirmation;
}

async function verifiedAccount(sql: Sql, user: User) {
  if (!user.email || !user.email_confirmed_at) throw new HttpError(403, "Verify your email before signing in.");
  const email = validEmail(user.email);
  const name = text(user.user_metadata?.full_name, 80)
    || text(user.user_metadata?.name, 80)
    || email.split("@")[0].slice(0, 80);
  const [account] = await sql.query<Account>(`
    INSERT INTO nexus.accounts (id, email, verified) VALUES ($1, $2, true)
    ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, verified = true RETURNING *
  `, [user.id, email]);
  await sql.query(`
    INSERT INTO nexus.profiles (owner_id, display_name) VALUES ($1, $2)
    ON CONFLICT (owner_id) DO NOTHING
  `, [user.id, name]);
  return account;
}

function signInLevel(account: Account) {
  return account.totp_secret || account.requires_enrollment ? "challenge" : "full";
}

export async function signIn(input: Record<string, unknown>, request: Request) {
  const email = validEmail(input.email);
  const password = validPassword(input.password);
  const device = request.headers.get("user-agent") ?? "Unknown browser";
  await limitAttempts("password", email, 10, 300);
  const db = await database();
  const session = localMode
    ? await (async () => {
        const [account] = await db.query<Account>("SELECT * FROM nexus.accounts WHERE email = $1", [email]);
        if (!await checkPassword(password, account?.password_hash)) throw new HttpError(401, "Incorrect email or password.");
        if (!account.verified) throw new HttpError(403, "Verify your email before signing in.");
        return db.transaction(async (sql) => {
          const [current] = await sql.query<Account>("SELECT * FROM nexus.accounts WHERE id = $1 FOR UPDATE", [account.id]);
          if (!current || current.password_hash !== account.password_hash) throw new HttpError(401, "Incorrect email or password.");
          return newSession(sql, current.id, signInLevel(current), device, true);
        });
      })()
    : await (async () => {
        const supabase = await createServerSupabaseClient();
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error || !data.user) {
          if (error?.code === "email_not_confirmed") throw new HttpError(403, "Verify your email before signing in.");
          throw new HttpError(401, "Incorrect email or password.");
        }
        return db.transaction(async (sql) => {
          const account = await verifiedAccount(sql, data.user);
          return newSession(sql, account.id, signInLevel(account), device, true);
        });
      })();
  const previous = await currentSession();
  if (previous && previous.id !== session.id) {
    await db.query("UPDATE nexus.sessions SET revoked_at = now() WHERE id = $1", [previous.id]);
  }
  await clearAttempts("password", email);
  await setSessionCookie(session);
  return session.level;
}

export async function requestReset(input: Record<string, unknown>, request: Request) {
  const email = validEmail(input.email);
  await limitAttempts("reset email", email, 4, 300);
  if (!localMode) {
    await (await createServerSupabaseClient()).auth.resetPasswordForEmail(email, { redirectTo: `${requestOrigin(request)}/auth/callback` });
    return resetConfirmation;
  }
  const db = await database();
  await db.transaction(async (sql) => {
    const [account] = await sql.query<Account>("SELECT * FROM nexus.accounts WHERE email = $1 AND verified FOR UPDATE", [email]);
    if (account) await localLink(sql, account, "reset", requestOrigin(request));
  });
  return resetConfirmation;
}

export async function acceptLocalLink(token: string | null, purpose: string | null, request: Request) {
  if (!localMode || !token || !/^[\w-]{43}$/.test(token) || (purpose !== "verify" && purpose !== "reset")) {
    return "invalid-link";
  }
  const db = await database();
  const result = await db.transaction(async (sql) => {
    const [link] = await sql.query<{ owner_id: string }>(`
      DELETE FROM nexus.auth_links WHERE token_hash = $1 AND purpose = $2 AND expires_at > now()
      RETURNING owner_id
    `, [await digest("email links", token), purpose]);
    if (!link) return "invalid-link";
    if (purpose === "verify") {
      await sql.query("UPDATE nexus.accounts SET verified = true WHERE id = $1", [link.owner_id]);
      return "verified";
    }
    return newSession(sql, link.owner_id, "reset", request.headers.get("user-agent") ?? "Unknown browser");
  });
  if (typeof result === "string") return result;
  await setSessionCookie(result);
  return "reset";
}

export async function acceptEmailLink(token: string, purpose: string, request: Request) {
  if (localMode) return acceptLocalLink(token, purpose, request);
  if (!/^[a-zA-Z0-9_-]{24,128}$/.test(token) || (purpose !== "verify" && purpose !== "reset")) {
    return "invalid-link";
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: token, type: purpose === "reset" ? "recovery" : "email",
  });
  if (error || !data.user?.email_confirmed_at) return "invalid-link";
  const user = data.user;
  const db = await database();
  if (purpose === "verify") {
    await db.transaction((sql) => verifiedAccount(sql, user));
    await supabase.auth.signOut({ scope: "local" });
    return "verified";
  }

  const session = await db.transaction(async (sql) => {
    const account = await verifiedAccount(sql, user);
    return newSession(sql, account.id, "reset", request.headers.get("user-agent") ?? "Unknown browser");
  });
  await setSessionCookie(session);
  return "reset";
}

export async function acceptEmailOtp(input: Record<string, unknown>) {
  const email = validEmail(input.email);
  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "Enter the 6-digit code from your email.");
  await limitAttempts("email otp", email, 5, 300);
  if (!localMode) {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "signup" });
    if (error || !data.user?.email_confirmed_at) {
      throw new HttpError(400, "This code is invalid or has expired. Request a new code and try again.");
    }
    const user = data.user;
    const db = await database();
    await db.transaction((sql) => verifiedAccount(sql, user));
    await supabase.auth.signOut({ scope: "local" });
    await clearAttempts("email otp", email);
    return "verified";
  }
  const db = await database();
  const verified = await db.transaction(async (sql) => {
    const [account] = await sql.query<Account>(
      "SELECT * FROM nexus.accounts WHERE email = $1 AND NOT verified FOR UPDATE", [email],
    );
    if (!account) return false;
    const [link] = await sql.query<{ owner_id: string }>(`
      DELETE FROM nexus.auth_links WHERE token_hash = $1 AND purpose = 'otp' AND expires_at > now()
      RETURNING owner_id
    `, [await digest("email otp", `${account.id}:${code}`)]);
    if (!link || link.owner_id !== account.id) return false;
    await sql.query("UPDATE nexus.accounts SET verified = true WHERE id = $1", [account.id]);
    await sql.query("DELETE FROM nexus.auth_links WHERE owner_id = $1 AND purpose = 'verify'", [account.id]);
    return true;
  });
  if (!verified) throw new HttpError(400, "This code is invalid or has expired. Request a new code and try again.");
  await clearAttempts("email otp", email);
  return "verified";
}

export async function acceptHostedCallback(request: Request) {
  if (localMode) return "oauth-unavailable";
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
  if (!code) return "oauth-failed";
  const flowId = query.get("sb_flow_id");
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
  if (error || !data.user) return "invalid-link";
  const user = data.user;
  const db = await database();
  const session = await db.transaction(async (sql) => {
    const account = await verifiedAccount(sql, user);
    const level = "redirectType" in data && data.redirectType === "recovery" ? "reset" : signInLevel(account);
    return newSession(sql, account.id, level, request.headers.get("user-agent") ?? "Unknown browser");
  });
  await setSessionCookie(session);
  return session.level === "reset" ? "reset" : "signed-in";
}

export async function updatePassword(input: Record<string, unknown>) {
  const password = validPassword(input.password, true);
  const session = await requireSession(["reset"]);
  await limitAttempts("password update", session.id, 5, 900);
  const supabase = localMode ? null : await createServerSupabaseClient();
  if (supabase && (await supabase.auth.getUser()).data.user?.id !== session.owner_id) {
    throw new HttpError(401, "Request a new password reset link.");
  }
  const hash = localMode ? await hashPassword(password) : null;
  const db = await database();
  await db.transaction(async (sql) => {
    await sql.query("SELECT id FROM nexus.accounts WHERE id = $1 FOR UPDATE", [session.owner_id]);
    const [active] = await sql.query(`
      UPDATE nexus.sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING id
    `, [session.id]);
    if (!active) throw new HttpError(409, "Request a new password reset link.");
    if (supabase) {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw new HttpError(400, "The provider could not set that password. Choose a different password or request a new link.");
    }
    if (hash) await sql.query("UPDATE nexus.accounts SET password_hash = $1 WHERE id = $2", [hash, session.owner_id]);
    await sql.query("UPDATE nexus.sessions SET revoked_at = now() WHERE owner_id = $1 AND revoked_at IS NULL", [session.owner_id]);
    await sql.query("DELETE FROM nexus.auth_links WHERE owner_id = $1 AND purpose = 'reset'", [session.owner_id]);
  });
  if (supabase) await supabase.auth.signOut({ scope: "global" }).catch(() => null);
  await notifyAccount(session.email, "Your Nexus Gateway password changed", "Your password changed and your Nexus Gateway sessions were signed out.");
}
