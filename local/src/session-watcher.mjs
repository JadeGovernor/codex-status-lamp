import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function sqliteDatabase(databasePath) {
  const sqlite = process.getBuiltinModule("node:sqlite");
  if (!sqlite?.DatabaseSync || !fs.existsSync(databasePath)) return null;
  try {
    return new sqlite.DatabaseSync(databasePath, { readOnly: true });
  } catch {
    return null;
  }
}

export class SessionWatcher {
  constructor(store, options = {}) {
    this.store = store;
    this.onChange = options.onChange || (() => {});
    this.onResult = options.onResult || (() => {});
    this.pollMs = options.pollMs || 350;
    this.codexHome = options.codexHome || path.join(os.homedir(), ".codex");
    this.databasePath = options.databasePath ||
      path.join(this.codexHome, "state_5.sqlite");
    this.resolvePath = options.resolvePath || null;
    this.files = new Map();
    this.timer = null;
  }

  start() {
    this.poll();
    this.timer = setInterval(() => this.poll(), this.pollMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  #rolloutPath(projectId) {
    if (this.resolvePath) return this.resolvePath(projectId);
    const database = sqliteDatabase(this.databasePath);
    if (!database) return null;
    try {
      return database.prepare(
        "SELECT rollout_path FROM threads WHERE id = ? LIMIT 1"
      ).get(projectId)?.rollout_path || null;
    } catch {
      return null;
    } finally {
      database.close();
    }
  }

  poll() {
    for (const project of this.store.state.projects) {
      try {
        this.#watchProject(project);
      } catch (error) {
        this.onResult(false, error);
      }
    }
  }

  #watchProject(project) {
    let state = this.files.get(project.id);
    if (!state) {
      const rolloutPath = this.#rolloutPath(project.id);
      if (!rolloutPath || !fs.existsSync(rolloutPath)) return;
      state = {
        path: rolloutPath,
        offset: fs.statSync(rolloutPath).size,
        remainder: ""
      };
      this.files.set(project.id, state);
      return;
    }
    const stat = fs.statSync(state.path);
    if (stat.size < state.offset) {
      state.offset = 0;
      state.remainder = "";
    }
    if (stat.size === state.offset) return;

    const length = stat.size - state.offset;
    const buffer = Buffer.alloc(length);
    const descriptor = fs.openSync(state.path, "r");
    try {
      fs.readSync(descriptor, buffer, 0, length, state.offset);
    } finally {
      fs.closeSync(descriptor);
    }
    state.offset = stat.size;
    const text = state.remainder + buffer.toString("utf8");
    const lines = text.split("\n");
    state.remainder = lines.pop() || "";

    for (const line of lines) {
      if (!line.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.type !== "event_msg") continue;
      const eventType = entry.payload?.type;
      if (entry.payload?.thread_id && entry.payload.thread_id !== project.id) continue;
      if (eventType === "task_started") {
        const result = this.store.beginTurn(project.id);
        if (result) this.onChange("task_started", result);
      } else if (eventType === "task_complete") {
        const result = this.store.endTurn(project.id);
        if (result) this.onChange("task_complete", result);
      }
    }
  }
}
