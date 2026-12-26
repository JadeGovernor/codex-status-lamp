import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureSecrets, loadConfig } from "./config.mjs";
import { paths } from "./paths.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const hookScript = path.join(repoRoot, "local", "src", "hook.mjs");
const cliScript = path.join(repoRoot, "local", "src", "cli.mjs");
const mcpScript = path.join(repoRoot, "local", "src", "mcp.mjs");
const HOOK_MARKER = "codex-status-lamp/local/src/hook.mjs";
const MCP_START = "# BEGIN codex-status-lamp";
const MCP_END = "# END codex-status-lamp";

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'\\''`)}'`;
}

function xmlEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function backup(filePath) {
  if (!fs.existsSync(filePath)) return;
  const target = `${filePath}.codex-status-lamp.bak`;
  if (!fs.existsSync(target)) fs.copyFileSync(filePath, target);
}

function writeLaunchAgent(locations) {
  fs.mkdirSync(path.dirname(locations.launchAgent), { recursive: true });
  const environmentPath = [
    path.dirname(process.execPath),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin"
  ].join(":");
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.jadegovernor.codex-status-lamp</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(process.execPath)}</string>
    <string>${xmlEscape(cliScript)}</string>
    <string>daemon</string>
  </array>
  <key>WorkingDirectory</key><string>${xmlEscape(repoRoot)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xmlEscape(environmentPath)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${xmlEscape(locations.log)}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(locations.log)}</string>
</dict>
</plist>
`;
  fs.mkdirSync(locations.home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(locations.launchAgent, plist, { mode: 0o644 });
}

function mergeHooks() {
  const filePath = path.join(os.homedir(), ".codex", "hooks.json");
  backup(filePath);
  const document = fs.existsSync(filePath)
    ? JSON.parse(fs.readFileSync(filePath, "utf8"))
    : { hooks: {} };
  document.hooks ||= {};
  const command = `${shellQuote(process.execPath)} ${shellQuote(hookScript)}`;
  for (const eventName of ["UserPromptSubmit", "PermissionRequest", "PostToolUse", "Stop"]) {
    const groups = Array.isArray(document.hooks[eventName])
      ? document.hooks[eventName]
      : [];
    const alreadyThere = groups.some((group) =>
      group.hooks?.some((hook) => String(hook.command || "").includes(HOOK_MARKER))
    );
    if (!alreadyThere) {
      groups.push({
        matcher: ".*",
        hooks: [{ type: "command", command, timeout: 5 }]
      });
    }
    document.hooks[eventName] = groups;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(document, null, 2)}\n`);
}

function mergeMcpConfig() {
  const filePath = path.join(os.homedir(), ".codex", "config.toml");
  backup(filePath);
  const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const block = [
    MCP_START,
    "[mcp_servers.codex_status_lamp]",
    `command = ${JSON.stringify(process.execPath)}`,
    `args = [${JSON.stringify(mcpScript)}]`,
    "startup_timeout_sec = 10",
    MCP_END
  ].join("\n");
  const pattern = new RegExp(`${MCP_START}[\\s\\S]*?${MCP_END}`, "m");
  const next = pattern.test(current)
    ? current.replace(pattern, block)
    : `${current.trimEnd()}${current.trimEnd() ? "\n\n" : ""}${block}\n`;
  fs.writeFileSync(filePath, next);
}

function launchctl(args) {
  try {
    return execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: "pipe" });
  } catch {
    return "";
  }
}

export function installAll() {
  const locations = paths();
  loadConfig(locations.config);
  ensureSecrets(locations.secrets);
  writeLaunchAgent(locations);
  mergeHooks();
  mergeMcpConfig();
  launchctl(["bootout", `gui/${process.getuid()}`, locations.launchAgent]);
  launchctl(["bootstrap", `gui/${process.getuid()}`, locations.launchAgent]);
  launchctl(["kickstart", "-k", `gui/${process.getuid()}/com.jadegovernor.codex-status-lamp`]);
  return locations;
}

export function uninstallAll() {
  const locations = paths();
  launchctl(["bootout", `gui/${process.getuid()}`, locations.launchAgent]);
  try {
    fs.unlinkSync(locations.launchAgent);
  } catch {
    // Already removed.
  }

  const hooksPath = path.join(os.homedir(), ".codex", "hooks.json");
  if (fs.existsSync(hooksPath)) {
    const document = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
    for (const [eventName, groups] of Object.entries(document.hooks || {})) {
      const kept = (groups || []).filter((group) =>
        !group.hooks?.some((hook) => String(hook.command || "").includes(HOOK_MARKER))
      );
      if (kept.length) document.hooks[eventName] = kept;
      else delete document.hooks[eventName];
    }
    fs.writeFileSync(hooksPath, `${JSON.stringify(document, null, 2)}\n`);
  }

  const configPath = path.join(os.homedir(), ".codex", "config.toml");
  if (fs.existsSync(configPath)) {
    const pattern = new RegExp(
      `\\n?${MCP_START}[\\s\\S]*?${MCP_END}\\n?`,
      "m"
    );
    const current = fs.readFileSync(configPath, "utf8");
    fs.writeFileSync(configPath, current.replace(pattern, "\n").trimEnd() + "\n");
  }
  return locations;
}
