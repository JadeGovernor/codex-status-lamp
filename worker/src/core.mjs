export const STATUSES = new Set(["idle", "working", "waiting", "complete"]);

export function text(value, max = 500) {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

export function cleanSnapshot(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.projects)) {
    throw new Error("invalid snapshot");
  }
  if (input.projects.length > 50) throw new Error("too many projects");
  return {
    schemaVersion: 1,
    agentId: text(input.agentId, 80),
    revision: Number.isSafeInteger(input.revision) ? input.revision : 0,
    generatedAt: text(input.generatedAt, 40),
    standby: Boolean(input.standby),
    powerHeld: Boolean(input.powerHeld),
    projects: input.projects.map((project) => {
      if (!project || typeof project !== "object") throw new Error("invalid project");
      if (!STATUSES.has(project.status)) throw new Error("invalid status");
      const noticeId = text(project.noticeId, 80) || null;
      return {
        id: text(project.id, 160),
        name: text(project.name, 80) || "未命名对话",
        status: project.status,
        reason: text(project.reason, 240),
        evidence: text(project.evidence, 500),
        statusSince: text(project.statusSince, 40),
        updatedAt: text(project.updatedAt, 40),
        noticeId
      };
    })
  };
}

export function connectionFor(snapshot, lastHeartbeatAt, now, offlineAfterMs) {
  if (!snapshot) {
    return {
      connected: false,
      standby: false,
      lastHeartbeatAt: null,
      offlineAfterSeconds: Math.floor(offlineAfterMs / 1000)
    };
  }
  return {
    connected: Boolean(snapshot.standby || now - lastHeartbeatAt <= offlineAfterMs),
    standby: Boolean(snapshot.standby),
    lastHeartbeatAt,
    offlineAfterSeconds: Math.floor(offlineAfterMs / 1000)
  };
}

export function activeProjects(snapshot) {
  return (snapshot?.projects || []).filter(
    (project) => project.status === "working" || project.status === "waiting"
  );
}

export function notificationFor(project, pwaUrl) {
  const base = String(pwaUrl || "").replace(/\/+$/, "");
  const url = `${base}/?project=${encodeURIComponent(project.id)}`;
  if (project.status === "waiting") {
    return {
      title: `🟡 需要你处理｜${project.name}`,
      body: project.reason || "Codex 正在等待你的处理。",
      level: "timeSensitive",
      group: "codex-status-lamp",
      url
    };
  }
  if (project.status === "complete") {
    return {
      title: `🔴 已完成｜${project.name}`,
      body: project.evidence || "已达到约定的完成条件。",
      level: "active",
      group: "codex-status-lamp",
      url
    };
  }
  return null;
}
