import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readSecrets } from "./config.mjs";
import { paths } from "./paths.mjs";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));

async function request(pathname, options = {}) {
  const locations = paths();
  const config = loadConfig(locations.config);
  const secrets = readSecrets(locations.secrets);
  if (!secrets.hookToken) throw new Error("状态灯尚未初始化");
  const response = await fetch(
    `http://${config.service.host}:${config.service.port}${pathname}`,
    {
      method: options.method || "GET",
      headers: {
        Authorization: `Bearer ${secrets.hookToken}`,
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeout || 2500)
    }
  );
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}

export async function localRequest(pathname, options = {}) {
  try {
    return await request(pathname, options);
  } catch (firstError) {
    if (options.noSpawn) throw firstError;
    try {
      const child = spawn(
        process.execPath,
        [path.join(moduleDirectory, "daemon.mjs")],
        {
          detached: true,
          stdio: "ignore",
          env: process.env
        }
      );
      child.unref();
      await new Promise((resolve) => setTimeout(resolve, 750));
      return await request(pathname, options);
    } catch {
      throw firstError;
    }
  }
}

export function appendHookError(message) {
  try {
    const file = path.join(paths().home, "hook-errors.log");
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
  } catch {
    // Hook failures must never interrupt the user's Codex conversation.
  }
}
