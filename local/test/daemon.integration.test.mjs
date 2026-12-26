import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForHealth(url) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch {
      // Service is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("daemon did not become healthy");
}

test("background daemon accepts hooks and MCP reports end to end", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "status-lamp-daemon-"));
  const port = await freePort();
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({
    service: { host: "127.0.0.1", port },
    cloud: { enabled: false, baseUrl: "" },
    power: { keepAwakeWhileNeeded: false }
  }));
  const child = spawn(process.execPath, [path.join(root, "local", "src", "cli.mjs"), "daemon"], {
    env: { ...process.env, CODEX_STATUS_LAMP_HOME: home },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(base);
    const { hookToken } = JSON.parse(
      fs.readFileSync(path.join(home, "secrets.json"), "utf8")
    );
    const headers = {
      Authorization: `Bearer ${hookToken}`,
      "Content-Type": "application/json"
    };
    const hook = async (event) => {
      const response = await fetch(`${base}/internal/hook`, {
        method: "POST",
        headers,
        body: JSON.stringify(event)
      });
      assert.equal(response.status, 200);
      return response.json();
    };

    const added = await hook({
      hook_event_name: "UserPromptSubmit",
      session_id: "thread-method",
      prompt: "把这个对话以“方法论述”的名字添加到状态灯"
    });
    assert.match(added.output, /方法论述/);

    await hook({
      hook_event_name: "UserPromptSubmit",
      session_id: "thread-method",
      prompt: "继续整理第二部分"
    });
    let state = await (await fetch(`${base}/api/projects`, { headers })).json();
    assert.equal(state.projects[0].status, "working");

    await hook({
      hook_event_name: "Stop",
      session_id: "thread-method"
    });
    state = await (await fetch(`${base}/api/projects`, { headers })).json();
    assert.equal(state.projects[0].status, "waiting");

    const report = await fetch(`${base}/api/report`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        project_name: "方法论述",
        status: "complete",
        evidence: "最终稿已保存，引用与结构检查通过"
      })
    });
    assert.equal(report.status, 200);
    state = await (await fetch(`${base}/api/projects`, { headers })).json();
    assert.equal(state.projects[0].status, "complete");
    assert.match(state.projects[0].evidence, /引用与结构检查通过/);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    fs.rmSync(home, { recursive: true, force: true });
  }
});
