import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { encryptFeedSnapshot } from "../local/src/feed-crypto.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webRoot = path.join(root, "apps", "pwa");
const output = process.env.VISUAL_OUTPUT || "/tmp/codex-status-lamp-visual";
fs.mkdirSync(output, { recursive: true });

const now = Date.now();
const feedCode = "ABCDE-FGHJK-MNPQR-STUVW";
let mode = "idle";
const projectBase = {
  id: "thread-method",
  name: "方法论述",
  statusSince: new Date(now - 48_000).toISOString(),
  updatedAt: new Date(now - 12_000).toISOString(),
  noticeId: null
};
const variants = {
  idle: {
    ...projectBase,
    status: "idle",
    reason: "已监控，等待开始"
  },
  working: {
    ...projectBase,
    status: "working",
    reason: "正在整理核心论点与证据"
  },
  waiting: {
    ...projectBase,
    status: "waiting",
    reason: "需要你确认这一节的论述顺序",
    noticeId: "notice-waiting"
  },
  complete: {
    ...projectBase,
    status: "complete",
    reason: "已完成",
    evidence: "最终版本已保存，结构、引用和关键论证均已检查。",
    noticeId: "notice-complete"
  }
};

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

function visualFeedBody() {
  const disconnected = mode === "offline";
  const selected = variants[disconnected ? "working" : mode];
  const generatedAt = disconnected ? now - 185_000 : now - 1000;
  const snapshot = {
    schemaVersion: 1,
    agentId: "visual-test",
    revision: 12,
    generatedAt: new Date(generatedAt).toISOString(),
    standby: false,
    powerHeld: true,
    projects: [selected]
  };
  return [
    "<!-- codex-status-lamp:v1 -->",
    "LAMP_FEED_V1",
    `generated_at=${generatedAt}`,
    `active=${["working", "waiting"].includes(selected.status) ? 1 : 0}`,
    "standby=0",
    `payload=${encryptFeedSnapshot(snapshot, feedCode)}`,
    ""
  ].join("\n");
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const site = `http://${request.headers.host}`;
  if (request.method === "POST" && url.pathname.startsWith("/v1/pair/")) {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ readToken: "mock-read-token" }));
    return;
  }
  if (request.method === "GET" && url.pathname.endsWith("/json")) {
    if (url.searchParams.has("t")) {
      response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
      response.end("");
      return;
    }
    const body = visualFeedBody();
    response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
    response.end(`${JSON.stringify({ event: "message", message: body })}\n`);
    return;
  }
  if (url.pathname === "/config.js") {
    response.writeHead(200, { "Content-Type": mime[".js"] });
    response.end(`window.STATUS_LAMP_CONFIG = ${JSON.stringify({
      mode: "github-feed",
      liveFeedUrl: site,
      offlineAfterSeconds: 180
    })};\n`);
    return;
  }
  let pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  const file = path.resolve(webRoot, `.${pathname}`);
  if (!file.startsWith(`${webRoot}${path.sep}`) || !fs.existsSync(file)) {
    response.writeHead(404);
    response.end("not found");
    return;
  }
  response.writeHead(200, {
    "Content-Type": mime[path.extname(file)] || "application/octet-stream"
  });
  fs.createReadStream(file).pipe(response);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true
});

try {
  const context = await browser.newContext({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark"
  });
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.screenshot({ path: path.join(output, "00-pairing.png") });
  await page.locator("#pairCode").fill(feedCode);
  await page.locator("#pairSubmit").click();
  await page.locator("#dashboardView").waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(output, "01-idle.png") });

  for (const [index, state] of ["working", "waiting", "complete", "offline"].entries()) {
    mode = state;
    await page.reload();
    await page.locator("#dashboardView").waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(output, `0${index + 2}-${state}.png`)
    });
  }
  console.log(output);
} finally {
  await browser.close();
  server.close();
}
