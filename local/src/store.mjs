import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROJECT_STATUSES = new Set(["idle", "working", "waiting", "complete"]);

const STATUS_COPY = {
  idle: "已监控，等待开始",
  working: "正在推进",
  waiting: "需要你处理",
  complete: "已完成"
};

function nowIso(clock) {
  return new Date(clock()).toISOString();
}

function cleanText(value, max = 320) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function emptyState() {
  return {
    schemaVersion: 1,
    agentId: crypto.randomUUID(),
    revision: 0,
    updatedAt: new Date().toISOString(),
    projects: []
  };
}

function freshProject(id, name, at) {
  return {
    id,
    name: cleanText(name, 80) || "未命名对话",
    status: "idle",
    reason: STATUS_COPY.idle,
    evidence: "",
    statusSince: at,
    updatedAt: at,
    noticeId: null,
    waitingKind: null,
    pendingPermissions: [],
    turnActive: false,
    suppressNextStop: false
  };
}

export function publicProject(project) {
  return {
    id: project.id,
    name: project.name,
    status: project.status,
    reason: project.reason,
    evidence: project.evidence || "",
    statusSince: project.statusSince,
    updatedAt: project.updatedAt,
    noticeId: project.noticeId
  };
}

export class StateStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.clock = options.clock || Date.now;
    this.state = this.#load();
  }

  #load() {
    if (!fs.existsSync(this.filePath)) return emptyState();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!Array.isArray(parsed.projects)) return emptyState();
      return parsed;
    } catch {
      const corrupt = `${this.filePath}.corrupt-${Date.now()}`;
      fs.copyFileSync(this.filePath, corrupt);
      return emptyState();
    }
  }

  #save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(this.state, null, 2)}\n`, {
      mode: 0o600
    });
    fs.renameSync(temporary, this.filePath);
  }

  #changed(at) {
    this.state.revision += 1;
    this.state.updatedAt = at;
    this.#save();
  }

  findProject(reference) {
    const value = cleanText(reference, 120);
    if (!value) return null;
    const exactId = this.state.projects.find((project) => project.id === value);
    if (exactId) return exactId;
    const matches = this.state.projects.filter(
      (project) => project.name.localeCompare(value, "zh-CN", { sensitivity: "accent" }) === 0
    );
    if (matches.length > 1) {
      throw new Error(`有多个项目都叫“${value}”，请使用项目 ID 指定。`);
    }
    return matches[0] || null;
  }

  register(id, name) {
    if (!cleanText(id, 160)) throw new Error("缺少当前对话 ID。");
    const at = nowIso(this.clock);
    const existing = this.findProject(id);
    if (existing) {
      const nextName = cleanText(name, 80);
      if (nextName && nextName !== existing.name) {
        existing.name = nextName;
        existing.updatedAt = at;
        this.#changed(at);
      }
      return { project: existing, created: false };
    }
    const project = freshProject(id, name, at);
    project.suppressNextStop = true;
    this.state.projects.push(project);
    this.#changed(at);
    return { project, created: true };
  }

  remove(reference) {
    const project = this.findProject(reference);
    if (!project) return null;
    this.state.projects = this.state.projects.filter((item) => item.id !== project.id);
    this.#changed(nowIso(this.clock));
    return project;
  }

  rename(reference, name) {
    const project = this.findProject(reference);
    const nextName = cleanText(name, 80);
    if (!project || !nextName) return null;
    const at = nowIso(this.clock);
    project.name = nextName;
    project.updatedAt = at;
    if (project.status === "idle") project.reason = STATUS_COPY.idle;
    this.#changed(at);
    return project;
  }

  setStatus(reference, status, details = {}) {
    if (!PROJECT_STATUSES.has(status)) throw new Error(`未知状态：${status}`);
    const project = this.findProject(reference);
    if (!project) throw new Error(`没有找到项目“${reference}”。`);

    const at = nowIso(this.clock);
    const nextReason = cleanText(details.reason, 240) || STATUS_COPY[status];
    const nextEvidence = cleanText(details.evidence, 500);
    if (status === "complete" && !nextEvidence) {
      throw new Error("完成项目时必须提供完成依据。");
    }
    if (status === "waiting" && !cleanText(details.reason, 240)) {
      throw new Error("等待项目必须说明需要用户做什么。");
    }

    const changed = project.status !== status ||
      project.reason !== nextReason ||
      project.evidence !== nextEvidence;
    if (!changed) return { project, changed: false };

    project.status = status;
    project.reason = nextReason;
    project.evidence = status === "complete" ? nextEvidence : "";
    project.statusSince = at;
    project.updatedAt = at;
    project.noticeId = status === "waiting" || status === "complete"
      ? crypto.randomUUID()
      : null;
    project.waitingKind = status === "waiting"
      ? (details.waitingKind || "blocked")
      : null;
    if (status !== "waiting") project.pendingPermissions = [];
    if (status === "working") {
      project.turnActive = true;
      project.suppressNextStop = false;
    }
    this.#changed(at);
    return { project, changed: true };
  }

  beginTurn(id) {
    const project = this.findProject(id);
    if (!project) return null;
    const at = nowIso(this.clock);
    project.suppressNextStop = false;
    project.turnActive = true;
    if (project.status !== "working") {
      project.status = "working";
      project.reason = "正在推进";
      project.evidence = "";
      project.statusSince = at;
      project.noticeId = null;
      project.waitingKind = null;
      project.pendingPermissions = [];
      project.updatedAt = at;
      this.#changed(at);
    }
    return project;
  }

  suppressControlTurn(id) {
    const project = this.findProject(id);
    if (!project) return;
    project.suppressNextStop = true;
    project.turnActive = false;
    project.updatedAt = nowIso(this.clock);
    this.#changed(project.updatedAt);
  }

  requestPermission(id, permissionId, reason) {
    const project = this.findProject(id);
    if (!project) return null;
    const at = nowIso(this.clock);
    if (!project.pendingPermissions.includes(permissionId)) {
      project.pendingPermissions.push(permissionId);
    }
    project.status = "waiting";
    project.reason = cleanText(reason, 200) || "Codex 正在等你批准一项操作";
    project.evidence = "";
    project.statusSince = at;
    project.noticeId = crypto.randomUUID();
    project.waitingKind = "permission";
    project.turnActive = true;
    project.updatedAt = at;
    this.#changed(at);
    return project;
  }

  finishPermission(id, permissionId) {
    const project = this.findProject(id);
    if (!project) return null;
    project.pendingPermissions = project.pendingPermissions.filter(
      (item) => item !== permissionId
    );
    if (
      project.status === "waiting" &&
      project.waitingKind === "permission" &&
      project.pendingPermissions.length === 0
    ) {
      return this.setStatus(project.id, "working", { reason: "权限已处理，继续推进" }).project;
    }
    if (project.pendingPermissions.length === 0) {
      project.updatedAt = nowIso(this.clock);
      this.#changed(project.updatedAt);
    }
    return project;
  }

  endTurn(id) {
    const project = this.findProject(id);
    if (!project) return null;
    project.turnActive = false;
    if (project.suppressNextStop) {
      project.suppressNextStop = false;
      return project;
    }
    if (project.status === "complete") return project;
    if (project.status === "waiting" && project.waitingKind === "permission") return project;
    if (project.status === "waiting" && project.waitingKind) return project;
    return this.setStatus(project.id, "waiting", {
      reason: "Codex 已停下，正在等待你的下一步或补充",
      waitingKind: "turn_end"
    }).project;
  }

  hasActiveProjects() {
    return this.state.projects.some(
      (project) => project.status === "working" || project.status === "waiting"
    );
  }

  publicSnapshot(extra = {}) {
    return {
      schemaVersion: 1,
      agentId: this.state.agentId,
      revision: this.state.revision,
      generatedAt: nowIso(this.clock),
      ...extra,
      projects: this.state.projects.map(publicProject)
    };
  }
}
