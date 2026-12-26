import os from "node:os";
import path from "node:path";

export function appHome() {
  return process.env.CODEX_STATUS_LAMP_HOME ||
    path.join(os.homedir(), ".config", "codex-status-lamp");
}

export function paths() {
  const home = appHome();
  return {
    home,
    state: path.join(home, "state.json"),
    config: path.join(home, "config.json"),
    secrets: path.join(home, "secrets.json"),
    log: path.join(home, "daemon.log"),
    pid: path.join(home, "daemon.pid"),
    launchAgent: path.join(
      os.homedir(),
      "Library",
      "LaunchAgents",
      "com.jadegovernor.codex-status-lamp.plist"
    )
  };
}
