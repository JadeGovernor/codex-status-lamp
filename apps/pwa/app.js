import {
  decryptFeed,
  FeedAccessError,
  feedTopic,
  normalizeFeedCode
} from "./feed.js";

const STORAGE_CONNECTION = "codex-status-lamp.connection";
const STORAGE_SNAPSHOT = "codex-status-lamp.snapshot";
const APP_VERSION = "0.1.5";
const FOREGROUND_REFRESH_MS = 8_000;

const STATUS = {
  idle: {
    label: "已监控，等待开始",
    short: "等待开始",
    detail: "这个对话已加入监控，但当前没有任务在运行。"
  },
  working: {
    label: "正在推进",
    short: "进行中",
    detail: "Codex 正在工作，暂时不需要你。"
  },
  waiting: {
    label: "需要你处理",
    short: "需要你",
    detail: "只有你处理之后，Codex 才能继续。"
  },
  complete: {
    label: "已完成",
    short: "已完成",
    detail: "已经达到约定的完成条件。"
  },
  offline: {
    label: "连接中断",
    short: "连接中断",
    detail: "无法取得当前状态，下面保留最后一次确认的内容。"
  }
};

const ORDER = { waiting: 0, working: 1, complete: 2, idle: 3, offline: 0 };

const elements = Object.fromEntries(
  [
    "pairingView", "dashboardView", "settingsButton", "pairForm", "pairCode",
    "pairError", "pairSubmit", "connectionBanner", "connectionMessage",
    "summaryHeadline", "summaryDetail", "summaryCounts", "projectCount",
    "projectList", "emptyState", "detailSheet", "closeDetail", "detailLamp",
    "detailStatus", "detailName", "detailReason", "detailEvidenceWrap",
    "detailEvidence", "detailUpdated", "detailConnection", "settingsSheet",
    "closeSettings", "apiHost", "appVersion", "refreshButton", "unpairButton"
  ].map((id) => [id, document.getElementById(id)])
);

let connection = readJson(STORAGE_CONNECTION, null);
let snapshot = readJson(STORAGE_SNAPSHOT, null);
let lastSuccessfulRefresh = null;
let online = false;
let selectedProjectId = new URLSearchParams(location.search).get("project");
let refreshInFlight = false;
let feedBody = "";
let feedDecoded = null;
let feedMeta = null;
let topicForCode = "";
let cachedTopic = "";
let serviceWorkerRegistration = null;

function readJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value || fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing can still use the app without a local cache.
  }
}

function apiBase() {
  const configured = String(window.STATUS_LAMP_CONFIG?.apiBase || "").replace(/\/+$/, "");
  return configured || connection?.apiBase || "";
}

function appMode() {
  return window.STATUS_LAMP_CONFIG?.mode || "cloudflare";
}

function showPairing(message = "") {
  elements.pairingView.hidden = false;
  elements.dashboardView.hidden = true;
  elements.settingsButton.hidden = true;
  elements.pairError.hidden = !message;
  elements.pairError.textContent = message;
}

function showDashboard() {
  elements.pairingView.hidden = true;
  elements.dashboardView.hidden = false;
  elements.settingsButton.hidden = false;
}

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function relativeTime(value) {
  const time = typeof value === "number" ? value : Date.parse(value || "");
  if (!Number.isFinite(time)) return "刚刚";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 8) return "刚刚";
  if (seconds < 60) return `${seconds} 秒前`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function isConnectionUsable() {
  if (!online || !snapshot) return false;
  return snapshot.connection?.connected !== false;
}

function projectVisualStatus(project) {
  return isConnectionUsable() ? project.status : "offline";
}

function sortedProjects() {
  return [...(snapshot?.projects || [])].sort((left, right) => {
    const statusOrder = ORDER[projectVisualStatus(left)] - ORDER[projectVisualStatus(right)];
    if (statusOrder) return statusOrder;
    return String(right.updatedAt).localeCompare(String(left.updatedAt));
  });
}

function renderSummary(projects) {
  const counts = { waiting: 0, working: 0, complete: 0, idle: 0, offline: 0 };
  for (const project of projects) counts[projectVisualStatus(project)] += 1;

  if (!isConnectionUsable()) {
    elements.summaryHeadline.textContent = snapshot ? "状态已过期" : "正在连接…";
    elements.summaryDetail.textContent = snapshot
      ? "恢复连接后会立即取得最新状态"
      : "正在等待 Mac 上的状态服务";
  } else if (!projects.length) {
    elements.summaryHeadline.textContent = "等待第一个项目";
    elements.summaryDetail.textContent = "在 Codex 对话里把它加入状态灯";
  } else if (counts.waiting) {
    elements.summaryHeadline.textContent = `${counts.waiting} 个项目需要你处理`;
    elements.summaryDetail.textContent = counts.working
      ? `仍有 ${counts.working} 个项目在继续推进`
      : "处理完成后，状态会自动继续变化";
  } else if (counts.working) {
    elements.summaryHeadline.textContent = `${counts.working} 个项目正在推进`;
    elements.summaryDetail.textContent = "暂时不需要你，可以放心离开";
  } else if (counts.complete) {
    elements.summaryHeadline.textContent = "目前都已处理完成";
    elements.summaryDetail.textContent = "可以放松了；继续对话时会重新开始";
  } else {
    elements.summaryHeadline.textContent = "已经准备就绪";
    elements.summaryDetail.textContent = "下一轮对话开始后会自动亮起绿灯";
  }

  elements.summaryCounts.replaceChildren();
  for (const key of ["waiting", "working", "complete", "idle"]) {
    if (!counts[key]) continue;
    const chip = createElement("span", "count-chip");
    const dot = createElement("i");
    dot.style.setProperty("--chip", `var(--${{
      waiting: "yellow",
      working: "green",
      complete: "red",
      idle: "gray"
    }[key]})`);
    chip.append(dot, document.createTextNode(`${STATUS[key].short} ${counts[key]}`));
    elements.summaryCounts.append(chip);
  }
}

function projectReason(project, visualStatus) {
  if (visualStatus === "offline") {
    const last = STATUS[project.status]?.short || "未知";
    return `最后一次确认是${last}。${project.reason || ""}`;
  }
  if (visualStatus === "complete" && project.evidence) return project.evidence;
  return project.reason || STATUS[project.status].detail;
}

function projectCard(project) {
  const visualStatus = projectVisualStatus(project);
  const card = createElement(
    "button",
    `project-card status-${visualStatus}`
  );
  card.type = "button";
  card.dataset.projectId = project.id;
  card.setAttribute("aria-label", `${project.name}，${STATUS[visualStatus].label}`);

  const lamp = createElement("span", "project-lamp");
  lamp.append(createElement("span"));

  const copy = createElement("span", "project-copy");
  copy.append(
    createElement("h3", "", project.name),
    createElement("span", "project-status", STATUS[visualStatus].label),
    createElement("span", "project-reason", projectReason(project, visualStatus))
  );
  const time = createElement(
    "span",
    "project-time",
    relativeTime(project.updatedAt)
  );
  card.append(lamp, copy, time);
  card.addEventListener("click", () => openDetail(project.id));
  return card;
}

function renderDashboard() {
  if (!snapshot) return;
  const projects = sortedProjects();
  elements.projectCount.textContent = String(projects.length);
  elements.emptyState.hidden = projects.length > 0;
  elements.projectList.replaceChildren(...projects.map(projectCard));

  const usable = isConnectionUsable();
  elements.connectionBanner.hidden = usable;
  if (!usable) {
    const last = snapshot.connection?.lastHeartbeatAt
      ? relativeTime(snapshot.connection.lastHeartbeatAt)
      : "未知";
    elements.connectionMessage.textContent =
      `最后一次确认在${last}。恢复前所有项目都按灰灯显示。`;
  }
  renderSummary(projects);
  renderDetail();
}

function openDetail(projectId) {
  selectedProjectId = projectId;
  renderDetail();
  elements.detailSheet.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeDetail() {
  selectedProjectId = null;
  elements.detailSheet.hidden = true;
  document.body.style.overflow = "";
}

function renderDetail() {
  if (!selectedProjectId || !snapshot) return;
  const project = snapshot.projects?.find((item) => item.id === selectedProjectId);
  if (!project) {
    closeDetail();
    return;
  }
  const visualStatus = projectVisualStatus(project);
  elements.detailLamp.className = `detail-lamp status-${visualStatus}`;
  elements.detailStatus.textContent =
    visualStatus === "offline"
      ? `⚪ 连接中断 · 上次${STATUS[project.status]?.short || "未知"}`
      : `${{
          idle: "⚪",
          working: "🟢",
          waiting: "🟡",
          complete: "🔴"
        }[visualStatus]} ${STATUS[visualStatus].label}`;
  elements.detailName.textContent = project.name;
  elements.detailReason.textContent = projectReason(project, visualStatus);
  const hasEvidence = visualStatus !== "offline" &&
    project.status === "complete" && project.evidence;
  elements.detailEvidenceWrap.hidden = !hasEvidence;
  elements.detailEvidence.textContent = project.evidence || "";
  elements.detailUpdated.textContent = `${relativeTime(project.updatedAt)}更新`;
  elements.detailConnection.textContent = usableConnectionText();
}

function usableConnectionText() {
  if (!snapshot?.connection?.connected || !online) return "当前状态未确认";
  if (snapshot.connection.standby) return "Mac 已完成本轮值班，可以正常休眠";
  return "Mac 连接正常";
}

function withFeedConnection(decoded, meta, now = Date.now()) {
  const offlineAfterMs =
    Number(window.STATUS_LAMP_CONFIG?.offlineAfterSeconds || 180) * 1000;
  return {
    ...decoded,
    connection: {
      connected: Boolean(meta.standby || now - meta.generatedAt <= offlineAfterMs),
      standby: Boolean(meta.standby),
      lastHeartbeatAt: meta.generatedAt,
      offlineAfterSeconds: Math.floor(offlineAfterMs / 1000)
    }
  };
}

async function fetchGithubFeed(force = false, code = connection?.feedCode) {
  const liveFeedUrl = String(window.STATUS_LAMP_CONFIG?.liveFeedUrl || "").replace(/\/+$/, "");
  if (!liveFeedUrl) throw new Error("手机网页尚未配置实时状态流地址。");
  if (topicForCode !== normalizeFeedCode(code)) {
    cachedTopic = await feedTopic(code);
    topicForCode = normalizeFeedCode(code);
  }
  const response = await fetch(
    `${liveFeedUrl}/${cachedTopic}/json?poll=1&since=10m`,
    {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000)
    }
  );
  if (!response.ok) throw new Error(`GitHub 状态流暂时不可用（${response.status}）`);
  const lines = (await response.text()).split("\n").filter(Boolean);
  let body = "";
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const message = JSON.parse(lines[index]);
      if (String(message.message || "").includes("LAMP_FEED_V1")) {
        body = message.message;
        break;
      }
    } catch {
      // Ignore a non-message line from the live feed.
    }
  }
  if (!body) throw new Error("还没有收到 Mac 的实时状态。");
  if (!force && body === feedBody && feedDecoded && feedMeta) {
    return withFeedConnection(feedDecoded, feedMeta);
  }
  const decrypted = await decryptFeed(body, code);
  feedDecoded = decrypted.snapshot;
  feedMeta = decrypted.feed;
  feedBody = body;
  return withFeedConnection(feedDecoded, feedMeta);
}

async function refresh() {
  if (refreshInFlight) return;
  const isFeed = appMode() === "github-feed";
  if (isFeed ? !connection?.feedCode : !connection?.readToken) return;
  refreshInFlight = true;
  try {
    if (isFeed) {
      snapshot = await fetchGithubFeed();
      online = true;
      lastSuccessfulRefresh = Date.now();
      writeJson(STORAGE_SNAPSHOT, snapshot);
      renderDashboard();
      return;
    }
    const base = apiBase();
    if (!base) throw new Error("网页尚未配置在线服务地址");
    const response = await fetch(`${base}/v1/state`, {
      headers: { Authorization: `Bearer ${connection.readToken}` },
      signal: AbortSignal.timeout(9000),
      cache: "no-store"
    });
    if (response.status === 401) {
      forgetConnection();
      showPairing("这次配对已经失效，请在 Mac 上生成新的配对码。");
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const next = await response.json();
    snapshot = next;
    online = true;
    lastSuccessfulRefresh = Date.now();
    writeJson(STORAGE_SNAPSHOT, snapshot);
    renderDashboard();
  } catch (error) {
    if (error instanceof FeedAccessError) {
      forgetConnection();
      showPairing(error.message);
      return;
    }
    online = false;
    renderDashboard();
  } finally {
    refreshInFlight = false;
  }
}

async function pairWithCode(rawCode) {
  if (appMode() === "github-feed") {
    const code = normalizeFeedCode(rawCode);
    if (!/^[A-Z2-9]{20}$/.test(code)) {
      throw new Error("请从 Mac 完整复制 20 个字符的状态灯访问码。");
    }
    const nextSnapshot = await fetchGithubFeed(true, code);
    connection = { mode: "github-feed", feedCode: code };
    writeJson(STORAGE_CONNECTION, connection);
    snapshot = nextSnapshot;
    online = true;
    writeJson(STORAGE_SNAPSHOT, snapshot);
    showDashboard();
    renderDashboard();
    return;
  }
  const code = rawCode.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z2-9]{8}$/.test(code)) {
    throw new Error("请输入 Mac 上显示的 8 位配对码。");
  }
  const base = apiBase();
  if (!base) {
    throw new Error("网页尚未配置在线服务地址，请先完成部署。");
  }
  const response = await fetch(`${base}/v1/pair/${encodeURIComponent(code)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "无法使用这个配对码");
  connection = { mode: "cloudflare", apiBase: base, readToken: payload.readToken };
  writeJson(STORAGE_CONNECTION, connection);
  showDashboard();
  await refresh();
}

function forgetConnection() {
  connection = null;
  snapshot = null;
  online = false;
  feedBody = "";
  feedDecoded = null;
  feedMeta = null;
  localStorage.removeItem(STORAGE_CONNECTION);
  localStorage.removeItem(STORAGE_SNAPSHOT);
}

elements.pairForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.pairError.hidden = true;
  elements.pairSubmit.disabled = true;
  elements.pairSubmit.textContent = "正在连接…";
  try {
    await pairWithCode(elements.pairCode.value);
  } catch (error) {
    elements.pairError.textContent = error.message || "连接失败";
    elements.pairError.hidden = false;
  } finally {
    elements.pairSubmit.disabled = false;
    elements.pairSubmit.textContent = "连接状态灯";
  }
});

elements.closeDetail.addEventListener("click", closeDetail);
elements.detailSheet.addEventListener("click", (event) => {
  if (event.target === elements.detailSheet) closeDetail();
});

elements.settingsButton.addEventListener("click", () => {
  elements.apiHost.textContent = appMode() === "github-feed"
    ? "GitHub 加密状态流"
    : (() => {
        try {
          return new URL(apiBase()).host;
        } catch {
          return "—";
        }
      })();
  elements.settingsSheet.hidden = false;
  elements.appVersion.textContent = APP_VERSION;
  document.body.style.overflow = "hidden";
});

elements.closeSettings.addEventListener("click", () => {
  elements.settingsSheet.hidden = true;
  document.body.style.overflow = "";
});
elements.settingsSheet.addEventListener("click", (event) => {
  if (event.target === elements.settingsSheet) {
    elements.closeSettings.click();
  }
});
elements.refreshButton.addEventListener("click", async () => {
  elements.refreshButton.textContent = "正在刷新…";
  await refresh();
  elements.refreshButton.textContent = "立即刷新";
});
elements.unpairButton.addEventListener("click", () => {
  if (!window.confirm("解除后，需要重新输入访问码才能查看。")) return;
  forgetConnection();
  elements.settingsSheet.hidden = true;
  document.body.style.overflow = "";
  showPairing();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!elements.detailSheet.hidden) closeDetail();
  if (!elements.settingsSheet.hidden) elements.closeSettings.click();
});

async function boot() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      const lastReload = Number(
        sessionStorage.getItem("codex-status-lamp.controller-reloaded") || 0
      );
      if (Date.now() - lastReload < 10_000) return;
      sessionStorage.setItem(
        "codex-status-lamp.controller-reloaded",
        String(Date.now())
      );
      location.reload();
    });
    try {
      serviceWorkerRegistration = await navigator.serviceWorker.register("./sw.js", {
        updateViaCache: "none"
      });
      serviceWorkerRegistration.update().catch(() => {});
    } catch {
      // The page still works when service workers are unavailable.
    }
  }
  if (connection && (connection.mode || "cloudflare") !== appMode()) {
    forgetConnection();
  }
  const params = new URLSearchParams(location.search);
  const pair = params.get("pair");
  if (pair) {
    history.replaceState(null, "", `${location.pathname}${location.hash}`);
    showPairing();
    elements.pairCode.value = pair.toUpperCase();
    try {
      await pairWithCode(pair);
    } catch (error) {
      showPairing(error.message || "配对失败");
    }
  } else if (connection?.readToken || connection?.feedCode) {
    showDashboard();
    if (snapshot) {
      online = false;
      renderDashboard();
    }
    await refresh();
  } else {
    showPairing();
  }
}

setInterval(() => {
  if (!document.hidden && (connection?.readToken || connection?.feedCode)) refresh();
}, FOREGROUND_REFRESH_MS);

setInterval(() => {
  if (!document.hidden && snapshot) renderDashboard();
}, 30_000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    serviceWorkerRegistration?.update().catch(() => {});
    if (connection?.readToken || connection?.feedCode) refresh();
  }
});

boot();
