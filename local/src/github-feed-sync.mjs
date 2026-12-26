import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { encryptFeedSnapshot } from "./feed-crypto.mjs";

const run = promisify(execFile);
const FEED_MARKER = "<!-- codex-status-lamp:v1 -->";

export function feedDocument(snapshot, code) {
  const payload = encryptFeedSnapshot(snapshot, code);
  const active = snapshot.projects.some(
    (project) => project.status === "working" || project.status === "waiting"
  );
  return [
    FEED_MARKER,
    "LAMP_FEED_V1",
    `generated_at=${Date.parse(snapshot.generatedAt)}`,
    `active=${active ? 1 : 0}`,
    `standby=${snapshot.standby ? 1 : 0}`,
    `payload=${payload}`,
    ""
  ].join("\n");
}

export class GithubFeedSync {
  constructor(options) {
    this.repository = options.repository;
    this.issueNumber = options.issueNumber;
    this.code = options.code;
    this.heartbeatMs = (options.heartbeatSeconds || 60) * 1000;
    this.getSnapshot = options.getSnapshot;
    this.onResult = options.onResult || (() => {});
    this.gh = options.gh || "gh";
    this.stopped = true;
    this.sending = false;
    this.pending = false;
  }

  start() {
    if (!this.repository || !this.issueNumber || !this.code) return;
    this.stopped = false;
    this.schedule(0);
    this.timer = setInterval(() => this.schedule(0), this.heartbeatMs);
    this.timer.unref?.();
  }

  schedule(delay = 250) {
    if (this.stopped) return;
    this.pending = true;
    clearTimeout(this.quickTimer);
    this.quickTimer = setTimeout(() => this.flush(), delay);
    this.quickTimer.unref?.();
  }

  async ghApi(args, body) {
    const commandArgs = ["api", ...args];
    if (body !== undefined) commandArgs.push("--field", `body=${body}`);
    return run(this.gh, commandArgs, {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 12_000,
      env: process.env
    });
  }

  async clearOfflineLabel() {
    try {
      await this.ghApi([
        "--method",
        "DELETE",
        `repos/${this.repository}/issues/${this.issueNumber}/labels/status-lamp-offline`
      ]);
    } catch {
      // A 404 means the label is already absent, which is the desired state.
    }
  }

  async flush() {
    if (this.stopped || this.sending) return false;
    this.pending = false;
    this.sending = true;
    try {
      const body = feedDocument(this.getSnapshot(), this.code);
      await this.ghApi(
        [
          "--method",
          "PATCH",
          `repos/${this.repository}/issues/${this.issueNumber}`
        ],
        body
      );
      await this.clearOfflineLabel();
      this.onResult(true);
      return true;
    } catch (error) {
      this.onResult(false, error);
      if (!this.stopped) this.schedule(10_000);
      return false;
    } finally {
      this.sending = false;
      if (this.pending && !this.stopped) this.schedule(150);
    }
  }

  async stop(finalSnapshot) {
    clearInterval(this.timer);
    clearTimeout(this.quickTimer);
    this.stopped = true;
    if (!this.repository || !this.issueNumber || !finalSnapshot) return;
    try {
      const body = feedDocument(finalSnapshot, this.code);
      await this.ghApi(
        [
          "--method",
          "PATCH",
          `repos/${this.repository}/issues/${this.issueNumber}`
        ],
        body
      );
    } catch {
      // The PWA will derive a gray lamp after the freshness window.
    }
  }
}
