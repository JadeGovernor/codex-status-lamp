export class CloudSync {
  constructor(options) {
    this.baseUrl = String(options.baseUrl || "").replace(/\/+$/, "");
    this.token = options.token || "";
    this.heartbeatMs = (options.heartbeatSeconds || 20) * 1000;
    this.getSnapshot = options.getSnapshot;
    this.onResult = options.onResult || (() => {});
    this.fetch = options.fetch || globalThis.fetch;
    this.timer = null;
    this.stopped = true;
    this.sending = false;
    this.pending = false;
  }

  start() {
    if (!this.baseUrl || !this.token) return;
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

  async flush() {
    if (!this.baseUrl || !this.token || this.sending || this.stopped) return false;
    this.pending = false;
    this.sending = true;
    try {
      const response = await this.fetch(`${this.baseUrl}/v1/sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(this.getSnapshot()),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.onResult(true);
      return true;
    } catch (error) {
      this.onResult(false, error);
      if (!this.stopped) this.schedule(8000);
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
    if (!this.baseUrl || !this.token || !finalSnapshot) return;
    try {
      await this.fetch(`${this.baseUrl}/v1/sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(finalSnapshot),
        signal: AbortSignal.timeout(2500)
      });
    } catch {
      // The online relay will mark the lamp gray after the heartbeat expires.
    }
  }
}
