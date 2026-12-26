import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CloudSync } from "./cloud-sync.mjs";
import { ensureSecrets, loadConfig } from "./config.mjs";
import { HookController } from "./controller.mjs";
import { paths } from "./paths.mjs";
import { PowerKeeper } from "./power.mjs";
import { StateStore } from "./store.mjs";

const MAX_BODY_BYTES = 256 * 1024;

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("请求内容过大"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("JSON 格式无效"));
      }
    });
    request.on("error", reject);
  });
}

function json(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(body));
}

function authorized(request, token) {
  return request.headers.authorization === `Bearer ${token}`;
}

export async function startDaemon() {
  const locations = paths();
  fs.mkdirSync(locations.home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(locations.pid, `${process.pid}\n`, { mode: 0o600 });

  const config = loadConfig(locations.config);
  const secrets = ensureSecrets(locations.secrets);
  const store = new StateStore(locations.state);
  const controller = new HookController(store);
  let lastCloudSuccess = null;
  let shutdown = false;

  const power = new PowerKeeper({ enabled: config.power.keepAwakeWhileNeeded });
  const cloud = new CloudSync({
    baseUrl: config.cloud.enabled ? config.cloud.baseUrl : "",
    token: secrets.agentToken,
    heartbeatSeconds: config.cloud.heartbeatSeconds,
    getSnapshot: () => store.publicSnapshot({
      standby: !power.desired,
      powerHeld: power.held
    }),
    onResult: (ok, error) => {
      if (ok) lastCloudSuccess = new Date().toISOString();
      if (!ok) console.error(`[cloud] ${error?.message || "同步失败"}`);
    }
  });

  const reconcile = () => {
    power.reconcile(store.hasActiveProjects());
    cloud.schedule();
  };
  power.onChange = () => cloud.schedule();
  power.reconcile(store.hasActiveProjects());

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
      if (request.method === "GET" && url.pathname === "/health") {
        return json(response, 200, {
          ok: true,
          pid: process.pid,
          revision: store.state.revision,
          powerHeld: power.held,
          cloudConfigured: Boolean(config.cloud.enabled && config.cloud.baseUrl),
          lastCloudSuccess
        });
      }
      if (!authorized(request, secrets.hookToken)) {
        return json(response, 401, { error: "unauthorized" });
      }
      if (request.method === "POST" && url.pathname === "/internal/hook") {
        const event = await readBody(request);
        const result = controller.handle(event);
        reconcile();
        return json(response, 200, { ok: true, output: result.output });
      }
      if (request.method === "GET" && url.pathname === "/api/projects") {
        return json(response, 200, store.publicSnapshot({ powerHeld: power.held }));
      }
      if (request.method === "POST" && url.pathname === "/api/report") {
        const body = await readBody(request);
        const reference = body.project_id || body.project_name || body.project;
        const { project } = store.setStatus(reference, body.status, {
          reason: body.reason,
          evidence: body.evidence
        });
        reconcile();
        return json(response, 200, { ok: true, project });
      }
      return json(response, 404, { error: "not found" });
    } catch (error) {
      return json(response, 400, { error: error.message || String(error) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.service.port, config.service.host, resolve);
  });
  cloud.start();

  console.log(
    `[daemon] listening on http://${config.service.host}:${config.service.port}`
  );

  const close = async (signal) => {
    if (shutdown) return;
    shutdown = true;
    console.log(`[daemon] ${signal}, shutting down`);
    power.stop();
    await cloud.stop(store.publicSnapshot({ standby: true, powerHeld: false }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on("SIGTERM", () => close("SIGTERM"));
  process.on("SIGINT", () => close("SIGINT"));
  process.on("exit", () => {
    try {
      if (fs.readFileSync(locations.pid, "utf8").trim() === String(process.pid)) {
        fs.unlinkSync(locations.pid);
      }
    } catch {
      // Best effort cleanup.
    }
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  startDaemon().catch((error) => {
    console.error(`[daemon] ${error.stack || error}`);
    process.exit(1);
  });
}
