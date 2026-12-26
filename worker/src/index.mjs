import { DurableObject } from "cloudflare:workers";
import {
  activeProjects,
  cleanSnapshot,
  connectionFor,
  notificationFor
} from "./core.mjs";

const EMPTY_ROOM = {
  snapshot: null,
  lastHeartbeatAt: 0,
  notifiedNotices: {},
  offlineNotified: false,
  pairCodes: {}
};

function secureEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return mismatch === 0;
}

function cors(response) {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function json(body, status = 200) {
  return cors(new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  }));
}

function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 128 * 1024) throw new Error("request too large");
  return request.json();
}

function pairCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((value) => alphabet[value % alphabet.length]).join("");
}

export class StatusLampRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
  }

  async load() {
    return { ...EMPTY_ROOM, ...(await this.ctx.storage.get("room")) };
  }

  async save(room) {
    await this.ctx.storage.put("room", room);
  }

  async sendBark(payload) {
    if (!this.env.BARK_DEVICE_KEY) return false;
    try {
      const response = await fetch(
        this.env.BARK_PUSH_URL || "https://api.day.app/push",
        {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            device_key: this.env.BARK_DEVICE_KEY,
            ...payload
          }),
          signal: AbortSignal.timeout(8000)
        }
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  async sync(request) {
    const room = await this.load();
    const snapshot = cleanSnapshot(await readJson(request));
    const now = Date.now();
    const offlineAfterMs = Number(this.env.OFFLINE_AFTER_SECONDS || 120) * 1000;
    room.snapshot = snapshot;
    room.lastHeartbeatAt = now;
    room.offlineNotified = false;

    let pushFailures = 0;
    for (const project of snapshot.projects) {
      const notification = notificationFor(project, this.env.PWA_URL);
      if (!project.noticeId || !notification) continue;
      if (room.notifiedNotices[project.id] === project.noticeId) continue;
      const delivered = await this.sendBark(notification);
      if (delivered) room.notifiedNotices[project.id] = project.noticeId;
      else pushFailures += 1;
    }
    const activeIds = new Set(snapshot.projects.map((project) => project.id));
    for (const id of Object.keys(room.notifiedNotices)) {
      if (!activeIds.has(id)) delete room.notifiedNotices[id];
    }
    await this.save(room);
    await this.ctx.storage.setAlarm(
      snapshot.standby || !activeProjects(snapshot).length ? now + 86_400_000 : now + offlineAfterMs
    );
    return { ok: true, revision: snapshot.revision, pushFailures };
  }

  async state() {
    const room = await this.load();
    const offlineAfterMs = Number(this.env.OFFLINE_AFTER_SECONDS || 120) * 1000;
    return {
      ...(room.snapshot || {
        schemaVersion: 1,
        agentId: "",
        revision: 0,
        generatedAt: null,
        projects: []
      }),
      connection: connectionFor(
        room.snapshot,
        room.lastHeartbeatAt,
        Date.now(),
        offlineAfterMs
      )
    };
  }

  async createPairCode(request) {
    const room = await this.load();
    const now = Date.now();
    room.pairCodes = Object.fromEntries(
      Object.entries(room.pairCodes || {}).filter(([, expiresAt]) => expiresAt > now)
    );
    let code;
    do code = pairCode(); while (room.pairCodes[code]);
    room.pairCodes[code] = now + 5 * 60_000;
    await this.save(room);
    return { code, expiresIn: 300 };
  }

  async consumePairCode(code) {
    const room = await this.load();
    const normalized = String(code || "").trim().toUpperCase();
    const expiresAt = room.pairCodes?.[normalized];
    if (!expiresAt || expiresAt <= Date.now()) {
      throw new Error("配对码不存在或已经过期");
    }
    delete room.pairCodes[normalized];
    await this.save(room);
    return { readToken: this.env.READ_TOKEN };
  }

  async testPush() {
    const delivered = await this.sendBark({
      title: "🟢 连接成功｜Codex 状态灯",
      body: "这是测试通知。真正的黄灯和红灯提醒会在项目状态改变时发送。",
      level: "active",
      group: "codex-status-lamp",
      url: this.env.PWA_URL
    });
    return { ok: delivered };
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/sync") return json(await this.sync(request));
      if (url.pathname === "/state") return json(await this.state());
      if (url.pathname === "/pair-codes") return json(await this.createPairCode(request));
      if (url.pathname.startsWith("/pair/")) {
        return json(await this.consumePairCode(url.pathname.slice("/pair/".length)));
      }
      if (url.pathname === "/test-push") return json(await this.testPush());
      return json({ error: "not found" }, 404);
    } catch (error) {
      return json({ error: error.message || "invalid request" }, 400);
    }
  }

  async alarm() {
    const room = await this.load();
    const snapshot = room.snapshot;
    if (!snapshot) return;
    const offlineAfterMs = Number(this.env.OFFLINE_AFTER_SECONDS || 120) * 1000;
    const active = activeProjects(snapshot);
    if (
      !snapshot.standby &&
      active.length &&
      Date.now() - room.lastHeartbeatAt >= offlineAfterMs &&
      !room.offlineNotified
    ) {
      const first = active[0];
      const label = first.status === "waiting" ? "黄灯" : "绿灯";
      const delivered = await this.sendBark({
        title: "⚪ 连接中断｜Codex 状态灯",
        body: `“${first.name}”最后确认是${label}，但 Mac 已失联。`,
        level: "timeSensitive",
        group: "codex-status-lamp",
        url: `${String(this.env.PWA_URL || "").replace(/\/+$/, "")}/?project=${encodeURIComponent(first.id)}`
      });
      if (delivered) room.offlineNotified = true;
      await this.save(room);
      if (!delivered) await this.ctx.storage.setAlarm(Date.now() + 15_000);
    }
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }));
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "codex-status-lamp" });
    }

    let roomPath;
    if (request.method === "POST" && url.pathname === "/v1/sync") {
      if (!secureEqual(bearer(request), env.AGENT_TOKEN)) return json({ error: "unauthorized" }, 401);
      roomPath = "/sync";
    } else if (request.method === "GET" && url.pathname === "/v1/state") {
      if (!secureEqual(bearer(request), env.READ_TOKEN)) return json({ error: "unauthorized" }, 401);
      roomPath = "/state";
    } else if (request.method === "POST" && url.pathname === "/v1/pair-codes") {
      if (!secureEqual(bearer(request), env.AGENT_TOKEN)) return json({ error: "unauthorized" }, 401);
      roomPath = "/pair-codes";
    } else if (request.method === "POST" && url.pathname.startsWith("/v1/pair/")) {
      roomPath = `/pair/${url.pathname.slice("/v1/pair/".length)}`;
    } else if (request.method === "POST" && url.pathname === "/v1/test-push") {
      if (!secureEqual(bearer(request), env.AGENT_TOKEN)) return json({ error: "unauthorized" }, 401);
      roomPath = "/test-push";
    } else {
      return json({ error: "not found" }, 404);
    }

    const room = env.ROOM.get(env.ROOM.idFromName("personal"));
    return cors(await room.fetch(`https://room${roomPath}`, {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" ? undefined : request.body
    }));
  }
};
