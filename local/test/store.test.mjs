import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { StateStore } from "../src/store.mjs";

function storeFixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "status-lamp-store-"));
  let now = Date.parse("2026-12-26T10:00:00.000Z");
  const store = new StateStore(path.join(directory, "state.json"), {
    clock: () => now
  });
  return {
    store,
    advance(milliseconds = 1000) {
      now += milliseconds;
    },
    cleanup() {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
}

test("a monitored conversation follows green, yellow, red, and resumes", () => {
  const fixture = storeFixture();
  try {
    const { store } = fixture;
    const { project } = store.register("thread-1", "方法论述");
    assert.equal(project.status, "idle");
    assert.equal(store.endTurn("thread-1").status, "idle");

    assert.equal(store.beginTurn("thread-1").status, "working");
    assert.equal(store.endTurn("thread-1").status, "waiting");
    assert.match(store.findProject("thread-1").reason, /等待你的下一步/);

    store.beginTurn("thread-1");
    assert.throws(
      () => store.setStatus("thread-1", "complete"),
      /完成依据/
    );
    const complete = store.setStatus("thread-1", "complete", {
      evidence: "12 项测试通过，最终文件已保存"
    });
    assert.equal(complete.project.status, "complete");
    assert.ok(complete.project.noticeId);

    fixture.advance();
    assert.equal(store.endTurn("thread-1").status, "complete");
    assert.equal(store.beginTurn("thread-1").status, "working");
    assert.equal(store.findProject("thread-1").noticeId, null);
  } finally {
    fixture.cleanup();
  }
});

test("permissions are yellow until every pending permission is resolved", () => {
  const fixture = storeFixture();
  try {
    const { store } = fixture;
    store.register("thread-1", "项目");
    store.beginTurn("thread-1");
    store.requestPermission("thread-1", "permission-1", "需要你批准执行终端操作");
    store.requestPermission("thread-1", "permission-2", "需要你批准修改文件");
    assert.equal(store.findProject("thread-1").pendingPermissions.length, 2);

    store.finishPermission("thread-1", "permission-1");
    assert.equal(store.findProject("thread-1").status, "waiting");
    store.finishPermission("thread-1", "permission-2");
    assert.equal(store.findProject("thread-1").status, "working");
  } finally {
    fixture.cleanup();
  }
});

test("unmonitored conversations remain untouched", () => {
  const fixture = storeFixture();
  try {
    assert.equal(fixture.store.beginTurn("not-monitored"), null);
    assert.equal(fixture.store.endTurn("not-monitored"), null);
    assert.equal(fixture.store.state.projects.length, 0);
  } finally {
    fixture.cleanup();
  }
});
