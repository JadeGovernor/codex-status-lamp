import fs from "node:fs";
import path from "node:path";

export class BarkNotifier {
  constructor(options) {
    this.key = options.key || "";
    this.pushUrl = options.pushUrl || "https://api.day.app/push";
    this.deliveryPath = options.deliveryPath;
    this.fetch = options.fetch || globalThis.fetch;
    this.delivered = this.#load();
    this.running = false;
    this.again = false;
    this.timer = null;
  }

  #load() {
    try {
      return JSON.parse(fs.readFileSync(this.deliveryPath, "utf8"));
    } catch {
      return {};
    }
  }

  #save() {
    fs.mkdirSync(path.dirname(this.deliveryPath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.deliveryPath, `${JSON.stringify(this.delivered, null, 2)}\n`, {
      mode: 0o600
    });
  }

  schedule(projects, delay = 200) {
    this.projects = projects;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
    this.timer.unref?.();
  }

  async flush() {
    if (!this.key) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      const activeIds = new Set(this.projects.map((project) => project.id));
      for (const id of Object.keys(this.delivered)) {
        if (!activeIds.has(id)) delete this.delivered[id];
      }
      for (const project of this.projects) {
        if (!project.noticeId) continue;
        const notification = this.notification(project);
        if (!notification || this.delivered[project.id] === project.noticeId) continue;
        const success = await this.send(notification);
        if (success) {
          this.delivered[project.id] = project.noticeId;
          this.#save();
        }
      }
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.schedule(this.projects, 150);
      }
    }
  }

  notification(project) {
    if (project.status === "waiting") {
      return {
        title: `🟡 需要你处理｜${project.name}`,
        body: project.reason || "Codex 正在等待你的处理。",
        level: "timeSensitive",
        group: "codex-status-lamp"
      };
    }
    if (project.status === "complete") {
      return {
        title: `🔴 已完成｜${project.name}`,
        body: project.evidence || "已达到约定的完成条件。",
        level: "active",
        group: "codex-status-lamp"
      };
    }
    return null;
  }

  async send(payload) {
    try {
      const response = await this.fetch(this.pushUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ device_key: this.key, ...payload }),
        signal: AbortSignal.timeout(8000)
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
