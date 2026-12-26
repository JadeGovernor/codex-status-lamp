import { spawn } from "node:child_process";

export class PowerKeeper {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.child = null;
    this.desired = false;
    this.onChange = options.onChange || (() => {});
    this.caffeinate = options.caffeinate || "/usr/bin/caffeinate";
  }

  get held() {
    return Boolean(this.child && this.child.exitCode === null);
  }

  reconcile(active) {
    this.desired = Boolean(active);
    if (!this.enabled) return;
    if (this.desired && !this.held) {
      this.child = spawn(this.caffeinate, ["-i", "-s", "-w", String(process.pid)], {
        stdio: "ignore"
      });
      this.child.once("exit", () => {
        this.child = null;
        if (this.desired) {
          setTimeout(() => this.reconcile(this.desired), 1000).unref();
        }
        this.onChange();
      });
      this.onChange();
    } else if (!this.desired && this.held) {
      this.child.kill("SIGTERM");
      this.onChange();
    }
  }

  stop() {
    this.desired = false;
    if (this.held) this.child.kill("SIGTERM");
  }
}
