import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionWatcher } from "../src/session-watcher.mjs";
import { StateStore } from "../src/store.mjs";

function event(payload) {
  return `${JSON.stringify({ type: "event_msg", payload })}\n`;
}

test("the session watcher turns green from Codex task_started and yellow at task_complete", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "status-lamp-watch-"));
  const rollout = path.join(directory, "rollout.jsonl");
  fs.writeFileSync(rollout, event({
    type: "task_started",
    turn_id: "old-turn"
  }));
  const store = new StateStore(path.join(directory, "state.json"));
  store.register("thread-1", "方法论树");
  store.suppressControlTurn("thread-1");

  const changes = [];
  const watcher = new SessionWatcher(store, {
    resolvePath: () => rollout,
    onChange: (kind, project) => changes.push([kind, project.status])
  });
  watcher.poll();
  assert.equal(store.findProject("thread-1").status, "idle");

  fs.appendFileSync(rollout, [
    event({ type: "task_started", thread_id: "thread-1", turn_id: "turn-1" }),
    event({ type: "task_complete", thread_id: "thread-1", turn_id: "turn-1" })
  ].join(""));
  watcher.poll();
  assert.deepEqual(changes, [
    ["task_started", "working"],
    ["task_complete", "waiting"]
  ]);
  assert.equal(store.findProject("thread-1").status, "waiting");
  fs.rmSync(directory, { recursive: true, force: true });
});

test("task_complete preserves a specific waiting reason already reported by the model", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "status-lamp-watch-"));
  const rollout = path.join(directory, "rollout.jsonl");
  fs.writeFileSync(rollout, "");
  const store = new StateStore(path.join(directory, "state.json"));
  store.register("thread-1", "方法论树");
  store.beginTurn("thread-1");
  store.setStatus("thread-1", "waiting", {
    reason: "等待你确认具体方案",
    waitingKind: "blocked"
  });
  const watcher = new SessionWatcher(store, { resolvePath: () => rollout });
  watcher.poll();
  fs.appendFileSync(rollout, event({ type: "task_complete", thread_id: "thread-1" }));
  watcher.poll();
  assert.equal(store.findProject("thread-1").reason, "等待你确认具体方案");
  fs.rmSync(directory, { recursive: true, force: true });
});
