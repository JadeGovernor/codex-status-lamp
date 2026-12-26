import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_CONFIG = {
  schemaVersion: 1,
  service: {
    host: "127.0.0.1",
    port: 47831
  },
  cloud: {
    enabled: false,
    baseUrl: "",
    heartbeatSeconds: 20
  },
  power: {
    keepAwakeWhileNeeded: true
  }
};

function readJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return structuredClone(fallback);
  try {
    return { ...structuredClone(fallback), ...JSON.parse(fs.readFileSync(filePath, "utf8")) };
  } catch {
    return structuredClone(fallback);
  }
}

function writePrivateJson(filePath, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
  fs.renameSync(temporary, filePath);
}

export function loadConfig(configPath) {
  const config = readJson(configPath, DEFAULT_CONFIG);
  config.service = { ...DEFAULT_CONFIG.service, ...(config.service || {}) };
  config.cloud = { ...DEFAULT_CONFIG.cloud, ...(config.cloud || {}) };
  config.power = { ...DEFAULT_CONFIG.power, ...(config.power || {}) };
  return config;
}

export function saveConfig(configPath, config) {
  writePrivateJson(configPath, config, 0o600);
}

export function ensureSecrets(secretsPath) {
  const existing = fs.existsSync(secretsPath)
    ? JSON.parse(fs.readFileSync(secretsPath, "utf8"))
    : {};
  let changed = false;
  for (const key of ["hookToken", "agentToken", "readToken"]) {
    if (!existing[key]) {
      existing[key] = crypto.randomBytes(32).toString("base64url");
      changed = true;
    }
  }
  if (changed || !fs.existsSync(secretsPath)) {
    writePrivateJson(secretsPath, existing, 0o600);
  }
  return existing;
}

export function readSecrets(secretsPath) {
  if (!fs.existsSync(secretsPath)) return {};
  return JSON.parse(fs.readFileSync(secretsPath, "utf8"));
}

export function saveSecrets(secretsPath, secrets) {
  writePrivateJson(secretsPath, secrets, 0o600);
}
