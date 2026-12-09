import nodemailer from "nodemailer";
import { Redis } from "@upstash/redis";
import { secretFor } from "./credentials";
import { forOwner } from "./db";
import { selectCodeProvider } from "./providers";
import { appOrigin, isLoopback, localMode } from "./settings";

declare global {
  var nexusReadiness: { until: number; check: Promise<boolean> } | undefined;
}

async function authReady() {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!rawUrl || !key) return false;
  const url = new URL("/auth/v1/settings", rawUrl);
  if (url.protocol !== "https:" || isLoopback(url.hostname)) return false;
  const result = await fetch(url, { headers: { apikey: key }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000) });
  if (!result.ok) return false;
  const auth = await result.json();
  return auth.external?.email === true && auth.external?.google === true
    && auth.external?.github === true && auth.mailer_autoconfirm === false;
}

async function redisReady() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url?.startsWith("https://") || !token) return false;
  return await new Redis({ url, token, retry: false, signal: () => AbortSignal.timeout(2500) }).ping() === "PONG";
}

async function mailReady() {
  const config = process.env.NEXUS_SMTP_URL;
  if (!config?.startsWith("smtps://") || !process.env.NEXUS_MAIL_FROM) return false;
  const url = new URL(config);
  const transport = nodemailer.createTransport({
    host: url.hostname, port: Number(url.port || 465), secure: true,
    auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    connectionTimeout: 3500, greetingTimeout: 3500, socketTimeout: 3500,
  });
  try { return await transport.verify(); } finally { transport.close(); }
}

async function schemaReady() {
  return forOwner("00000000-0000-0000-0000-000000000000", async (sql) => {
    await sql.query("SELECT id FROM nexus.threads LIMIT 0");
    await sql.query("SELECT results FROM nexus.turns LIMIT 0");
    await sql.query("SELECT allow_remote FROM nexus.routing_preferences LIMIT 0");
    return true;
  });
}

async function hostedServicesReady() {
  try {
    appOrigin();
    await secretFor("session signing");
    const checks = await Promise.allSettled([
      authReady(), redisReady(), mailReady(), schemaReady(),
      selectCodeProvider(false, "release check").then(Boolean),
    ]);
    return checks.every((check) => check.status === "fulfilled" && check.value === true);
  } catch {
    return false;
  }
}

export function releaseReady() {
  if (localMode) return Promise.resolve(false);
  const now = Date.now();
  if (!globalThis.nexusReadiness || now >= globalThis.nexusReadiness.until) {
    globalThis.nexusReadiness = { until: now + 30_000, check: hostedServicesReady() };
  }
  return globalThis.nexusReadiness.check;
}
