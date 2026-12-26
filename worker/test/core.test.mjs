import assert from "node:assert/strict";
import test from "node:test";
import {
  activeProjects,
  cleanSnapshot,
  connectionFor,
  notificationFor
} from "../src/core.mjs";

const raw = {
  agentId: "agent",
  revision: 4,
  standby: false,
  projects: [{
    id: "thread-1",
    name: "方法论述",
    status: "waiting",
    reason: "需要你批准执行终端操作",
    evidence: "",
    updatedAt: "2026-12-26T10:00:00.000Z",
    noticeId: "notice-1"
  }]
};

test("online relay validates and trims a snapshot", () => {
  const snapshot = cleanSnapshot(raw);
  assert.equal(snapshot.projects[0].name, "方法论述");
  assert.equal(activeProjects(snapshot).length, 1);
  assert.throws(() => cleanSnapshot({ projects: [{ status: "unknown" }] }), /invalid status/);
});

test("connection becomes stale only after the heartbeat window", () => {
  const snapshot = cleanSnapshot(raw);
  assert.equal(connectionFor(snapshot, 1000, 121_000, 120_000).connected, true);
  assert.equal(connectionFor(snapshot, 1000, 121_001, 120_000).connected, false);
  snapshot.standby = true;
  assert.equal(connectionFor(snapshot, 1000, 10_000_000, 120_000).connected, true);
});

test("waiting and completion notifications carry project context", () => {
  const waiting = notificationFor(raw.projects[0], "https://example.test/lamp/");
  assert.match(waiting.title, /需要你处理｜方法论述/);
  assert.equal(waiting.level, "timeSensitive");
  assert.match(waiting.url, /project=thread-1/);
  const complete = notificationFor({
    ...raw.projects[0],
    status: "complete",
    evidence: "测试通过，最终版本已保存"
  }, "https://example.test/lamp/");
  assert.match(complete.title, /已完成｜方法论述/);
  assert.match(complete.body, /测试通过/);
  assert.equal(notificationFor(raw.projects[0], "https://example.test").level, "timeSensitive");
});
