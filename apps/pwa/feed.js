const encoder = new TextEncoder();
const SALT = encoder.encode("codex-status-lamp:v1");
const ITERATIONS = 120_000;
let cachedNormalized = "";
let cachedKey = null;

export class FeedAccessError extends Error {}

export function normalizeFeedCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z2-9]/g, "");
}

export async function feedTopic(code) {
  const normalized = normalizeFeedCode(code);
  if (!/^[A-Z2-9]{20}$/.test(normalized)) {
    throw new FeedAccessError("访问码应为 20 个字符，请从 Mac 上完整复制。");
  }
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(normalized));
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `csl-${hex.slice(0, 24)}`;
}

async function deriveKey(code) {
  const normalized = normalizeFeedCode(code);
  if (!/^[A-Z2-9]{20}$/.test(normalized)) {
    throw new FeedAccessError("访问码应为 20 个字符，请从 Mac 上的“状态灯访问码”完整复制。");
  }
  if (cachedKey && cachedNormalized === normalized) return cachedKey;
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalized),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  cachedKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: SALT, iterations: ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  cachedNormalized = normalized;
  return cachedKey;
}

function fromBase64Url(value) {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

export function readFeedBody(body) {
  const text = String(body || "");
  if (!text.includes("<!-- codex-status-lamp:v1 -->") || !text.includes("LAMP_FEED_V1")) {
    throw new Error("状态灯状态流还没有初始化。");
  }
  const generated = text.match(/^generated_at=(\d+)$/m);
  const standby = text.match(/^standby=([01])$/m);
  const payload = text.match(/^payload=([A-Za-z0-9_-]+)$/m);
  if (!generated || !standby || !payload) throw new Error("状态灯状态流格式不完整。");
  return {
    generatedAt: Number(generated[1]),
    standby: standby[1] === "1",
    payload: payload[1]
  };
}

export async function decryptFeed(body, code) {
  const feed = readFeedBody(body);
  const bytes = fromBase64Url(feed.payload);
  if (bytes.length < 29) throw new Error("状态数据不完整。");
  try {
    const key = await deriveKey(code);
    const encrypted = new Uint8Array(bytes.length - 12);
    encrypted.set(bytes.subarray(28), 0);
    encrypted.set(bytes.subarray(12, 28), bytes.length - 28);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12) },
      key,
      encrypted
    );
    return {
      feed,
      snapshot: JSON.parse(new TextDecoder().decode(plaintext))
    };
  } catch (error) {
    if (error instanceof FeedAccessError) throw error;
    throw new FeedAccessError("访问码不正确，或者状态数据已经更换。");
  }
}
