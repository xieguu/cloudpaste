import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { sha256 } from "hono/utils/crypto";

// A fixed, versioned format shared by browsers' Web Crypto, Workers and Node.
// Only admin passwords use this format. Existing file / paste formats stay unchanged.
const SCHEME = "pbkdf2-sha256";
const ROUNDS = 100000;
const encoder = new TextEncoder();

async function derive(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: ROUNDS, salt }, key, 256,
  );
  return Buffer.from(bits);
}

export async function hashAdminPassword(password) {
  if (typeof password !== "string" || !password.trim()) throw new Error("管理员密码不能为空");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const result = await derive(password, salt);
  return [SCHEME, ROUNDS, Buffer.from(salt).toString("hex"), result.toString("hex")].join("$");
}

export async function verifyAdminPassword(password, stored) {
  if (typeof password !== "string" || !password || typeof stored !== "string") return false;
  // Legacy administrator records are hex SHA-256 digests.
  if (/^[a-f0-9]{64}$/i.test(stored)) {
    return timingSafeEqual(Buffer.from(await sha256(password), "hex"), Buffer.from(stored, "hex"));
  }
  const [scheme, rounds, salt, digest, extra] = stored.split("$");
  if (scheme !== SCHEME || rounds !== String(ROUNDS) || extra !== undefined ||
      !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{64}$/.test(digest)) return false;
  const actual = await derive(password, Buffer.from(salt, "hex"));
  return timingSafeEqual(actual, Buffer.from(digest, "hex"));
}
