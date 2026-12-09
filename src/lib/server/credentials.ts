import {
  createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt, timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { HttpError } from "./http";
import { localDataPath, localMode } from "./settings";

declare global {
  var nexusSecret: Promise<Buffer> | undefined;
}

const derivePassword = promisify(scrypt);

async function loadSecret() {
  if (!localMode) {
    const configured = Buffer.from(process.env.NEXUS_AUTH_SECRET || "", "base64url");
    if (configured.length < 32) throw new Error("A 32-byte application secret is required.");
    return configured;
  }

  const path = localDataPath("auth.key");
  await mkdir(localDataPath(), { recursive: true });
  try {
    await writeFile(path, randomBytes(32), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  return readFile(path);
}

export async function secretFor(purpose: string) {
  globalThis.nexusSecret ??= loadSecret();
  return createHmac("sha256", await globalThis.nexusSecret).update(purpose).digest();
}

export async function digest(purpose: string, value: string) {
  return createHmac("sha256", await secretFor(purpose)).update(value).digest("hex");
}

export async function encrypt(value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await secretFor("authenticator encryption"), nonce);
  const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString("base64url");
}

export async function decrypt(value: string) {
  const bytes = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", await secretFor("authenticator encryption"), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export function validEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Enter a valid email address.");
  }
  return email;
}

export function validPassword(value: unknown, isNew = false) {
  if (typeof value !== "string" || !value || value.length > 128 || (isNew && value.length < 12)) {
    throw new HttpError(400, isNew ? "Use a password between 12 and 128 characters." : "Enter your password.");
  }
  return value;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derivePassword(password, salt, 64) as Buffer;
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function checkPassword(password: string, storedHash: string | null | undefined) {
  const [salt, hash] = storedHash?.split(":") ?? [];
  const key = await derivePassword(password, salt ? Buffer.from(salt, "hex") : Buffer.alloc(16), 64) as Buffer;
  return Boolean(hash) && timingSafeEqual(key, Buffer.from(hash, "hex"));
}
