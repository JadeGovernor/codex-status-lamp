#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { parseBarkDeviceKey } from "./bark.mjs";
import {
  ensureSecrets,
  loadConfig,
  readSecrets,
  saveConfig,
  saveSecrets
} from "./config.mjs";
import { installAll, uninstallAll } from "./installer.mjs";
import { paths } from "./paths.mjs";
import { StateStore } from "./store.mjs";

const STATUS_LABEL = {
  idle: "⚪ 灰灯｜等待开始",
  working: "🟢 绿灯｜正在推进",
  waiting: "🟡 黄灯｜需要你处理",
  complete: "🔴 红灯｜已完成"
};

async function setup() {
  const locations = paths();
  const config = loadConfig(locations.config);
  const secrets = ensureSecrets(locations.secrets);
  const prompt = readline.createInterface({ input, output });
  try {
    console.log("配置 Codex 状态灯（直接回车可保留当前值）。\n");
    const cloudUrl = (await prompt.question(`在线中继地址 [${config.cloud.baseUrl || "尚未配置"}]: `)).trim();
    const pwaUrl = (await prompt.question(`手机网页 App 地址 [${config.pwaUrl || "尚未配置"}]: `)).trim();
    const barkKey = (await prompt.question("Bark device key（可稍后再填）: ")).trim();
    if (cloudUrl) {
      config.cloud.baseUrl = cloudUrl.replace(/\/+$/, "");
      config.cloud.enabled = true;
    }
    if (pwaUrl) config.pwaUrl = pwaUrl.replace(/\/+$/, "");
    if (barkKey) secrets.barkDeviceKey = barkKey;
    saveConfig(locations.config, config);
    saveSecrets(locations.secrets, secrets);
    console.log(`配置已保存到 ${locations.home}，文件权限仅当前用户可读。`);
  } finally {
    prompt.close();
  }
}

async function setBark() {
  const locations = paths();
  const secrets = ensureSecrets(locations.secrets);
  const prompt = readline.createInterface({ input, output });
  try {
    const key = parseBarkDeviceKey(await prompt.question(
      "请粘贴 Bark 首页的测试 URL（输入不会写入仓库）: "
    ));
    secrets.barkDeviceKey = key;
    saveSecrets(locations.secrets, secrets);
    const repo = loadConfig(locations.config).feed?.repository ||
      "JadeGovernor/codex-status-lamp";
    const secret = spawnSync(
      "gh",
      ["secret", "set", "BARK_DEVICE_KEY", "--repo", repo],
      { input: key, encoding: "utf8" }
    );
    if (secret.status !== 0) {
      throw new Error("Bark key 已保存到本机，但同步到 GitHub offline watcher 失败。");
    }
    spawnSync("launchctl", [
      "kickstart",
      "-k",
      `gui/${process.getuid()}/com.jadegovernor.codex-status-lamp`
    ]);
    const response = await fetch("https://api.day.app/push", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        device_key: key,
        title: "🟢 绑定成功｜Codex 状态灯",
        body: "Bark 已经可以接收黄灯、红灯和 Mac 失联提醒。",
        level: "active",
        group: "codex-status-lamp"
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error("Bark 测试通知发送失败，请重新复制测试 URL。");
    console.log("已保存 Bark URL，并发送了一条绑定成功通知。");
    console.log("请检查 iPhone 锁屏上的 Bark 通知。");
  } finally {
    prompt.close();
  }
}

function printStatus() {
  const locations = paths();
  if (!fs.existsSync(locations.state)) {
    console.log("状态灯还没有登记任何对话。");
    return;
  }
  const store = new StateStore(locations.state);
  if (!store.state.projects.length) {
    console.log("状态灯目前没有监控任何对话。");
    return;
  }
  for (const project of store.state.projects) {
    console.log(`${STATUS_LABEL[project.status]}  ${project.name}`);
    if (project.reason) console.log(`  ${project.reason}`);
  }
}

async function printPairing() {
  const locations = paths();
  const config = loadConfig(locations.config);
  const secrets = ensureSecrets(locations.secrets);
  if (config.feed.enabled && config.feed.issueNumber) {
    console.log("\n状态灯访问码（已分组，可连同横线一起复制）：\n");
    console.log(`  ${secrets.feedCode}\n`);
    const copied = spawnSync("pbcopy", [], { input: secrets.feedCode, encoding: "utf8" });
    if (copied.status === 0) {
      console.log("已同时复制到 Mac 剪贴板，可直接在 iPhone 的通用剪贴板中粘贴。");
    }
    console.log("在已经添加到主屏幕的“状态灯”App 中输入或粘贴这 20 个字符。");
    console.log("它只用于解密只读状态；手机仍不能修改 Codex 或执行任何操作。");
    return;
  }
  if (!config.cloud.enabled || !config.cloud.baseUrl) {
    throw new Error("请先配置在线中继地址。");
  }
  if (!config.pwaUrl) throw new Error("请先配置手机网页 App 地址。");
  const response = await fetch(`${config.cloud.baseUrl}/v1/pair-codes`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secrets.agentToken}`,
      "Content-Type": "application/json"
    },
    body: "{}"
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  const url = `${config.pwaUrl}/?pair=${encodeURIComponent(payload.code)}`;
  console.log(`\n配对码：${payload.code}（${Math.ceil(payload.expiresIn / 60)} 分钟内有效，只能使用一次）\n`);
  console.log("在 iPhone 状态灯 App 中输入配对码；或者直接用相机扫描：\n");
  try {
    const QRCode = await import("qrcode");
    const qr = await QRCode.default.toString(url, { type: "terminal", small: true });
    console.log(qr);
  } catch {
    console.log(url);
  }
  if (process.argv.includes("--open")) {
    console.log("请在 Mac 的浏览器中打开下面的配对链接，再用 iPhone 扫描页面上的二维码：");
    console.log(url);
  }
}

async function testPush() {
  const locations = paths();
  const config = loadConfig(locations.config);
  const secrets = ensureSecrets(locations.secrets);
  if (secrets.barkDeviceKey) {
    const response = await fetch("https://api.day.app/push", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        device_key: secrets.barkDeviceKey,
        title: "🟢 测试通知｜Codex 状态灯",
        body: "Bark 连接正常。",
        level: "active",
        group: "codex-status-lamp"
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error("Bark 测试通知发送失败。");
    console.log("测试通知已发出，请检查 iPhone 的 Bark。");
    return;
  }
  if (!config.cloud.enabled || !config.cloud.baseUrl) {
    throw new Error("请先配置在线中继地址。");
  }
  const response = await fetch(`${config.cloud.baseUrl}/v1/test-push`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secrets.agentToken}`,
      "Content-Type": "application/json"
    },
    body: "{}"
  });
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error("测试推送没有发出；请检查 Cloudflare 中的 Bark secret。");
  }
  console.log("测试通知已发出，请检查 iPhone 的 Bark。");
}

async function main() {
  const command = process.argv[2] || "help";
  if (command === "daemon") {
    const { startDaemon } = await import("./daemon.mjs");
    await startDaemon();
  } else if (command === "setup") {
    await setup();
  } else if (command === "set-bark") {
    await setBark();
  } else if (command === "install") {
    const locations = installAll();
    console.log("已安装并启动 Codex 状态灯。");
    console.log(`状态文件：${locations.state}`);
    console.log("重新打开 Codex 后，新的对话工具和生命周期钩子会生效。");
  } else if (command === "uninstall") {
    uninstallAll();
    console.log("已移除状态灯的后台服务和 Codex 接入；项目状态与凭证仍保留。");
  } else if (command === "status") {
    printStatus();
  } else if (command === "print-pairing") {
    await printPairing();
  } else if (command === "test-push") {
    await testPush();
  } else {
    console.log(`Codex 状态灯

  npm run setup          配置在线中继和手机网页地址
  npm run set-bark       在本地安全保存 Bark device key
  npm run install:hooks  安装 Mac 后台服务与 Codex 接入
  npm run print-pairing  生成一次性手机配对码
  npm run test-push      发送一条 Bark 测试通知
  npm run status         查看本机项目状态
  npm run uninstall:hooks 移除 Mac 后台服务与 Codex 接入`);
  }
}

main().catch((error) => {
  console.error(`错误：${error.message || error}`);
  process.exit(1);
});
