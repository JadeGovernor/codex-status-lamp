import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SALT = Buffer.from("codex-status-lamp:v1", "utf8");
const ITERATIONS = 120_000;

export function normalizeFeedCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z2-9]/g, "");
}

export function generateFeedCode() {
  const bytes = crypto.randomBytes(20);
  const raw = [...bytes].map((value) => ALPHABET[value % ALPHABET.length]).join("");
  return raw.match(/.{1,5}/g).join("-");
}

export function deriveFeedKey(code) {
  const normalized = normalizeFeedCode(code);
  if (!/^[A-Z2-9]{20}$/.test(normalized)) {
    throw new Error("状态灯访问码应为 20 个字符。");
  }
  return crypto.pbkdf2Sync(normalized, SALT, ITERATIONS, 32, "sha256");
}

export function encryptFeedSnapshot(snapshot, code) {
  const key = deriveFeedKey(code);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(snapshot), "utf8"),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function decryptFeedSnapshot(payload, code) {
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.length < 29) throw new Error("状态数据不完整。");
  const key = deriveFeedKey(code);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const plaintext = Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final()
  ]).toString("utf8");
  return JSON.parse(plaintext);
}

export function formatFeedCode(code) {
  return normalizeFeedCode(code).match(/.{1,5}/g).join("-");
}

export function feedTopic(code) {
  const normalized = normalizeFeedCode(code);
  if (!/^[A-Z2-9]{20}$/.test(normalized)) {
    throw new Error("状态灯访问码应为 20 个字符。");
  }
  const digest = crypto.createHash("sha256").update(normalized).digest("hex");
  return `csl-${digest.slice(0, 24)}`;
}
