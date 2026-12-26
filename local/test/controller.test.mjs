import assert from "node:assert/strict";
import test from "node:test";
import { HookController, commandFromPrompt } from "../src/controller.mjs";

function controllerFixture() {
  const projects = new Map();
  const store = {
    register(id, name) {
      const existing = projects.get(id);
      if (existing) return { project: existing, created: false };
      const project = { id, name, status: "idle", reason: "", noticeId: null };
      projects.set(id, project);
      return { project, created: true };
    },
    suppressControlTurn() {},
    remove(id) {
      const project = projects.get(id);
      projects.delete(id);
      return project || null;
    },
    rename(id, name) {
      const project = projects.get(id);
      if (project) project.name = name;
      return project || null;
    },
    beginTurn(id) {
      const project = projects.get(id);
      if (project) project.status = "working";
      return project || null;
    },
    findProject(id) {
      return projects.get(id) || null;
    },
    requestPermission(id, permissionId) {
      const project = projects.get(id);
      project.status = "waiting";
      project.permissionId = permissionId;
    },
    finishPermission(id, permissionId) {
      const project = projects.get(id);
      if (project.permissionId === permissionId) project.status = "working";
    },
    endTurn(id) {
      const project = projects.get(id);
      project.status = "waiting";
    }
  };
  return { store, projects };
}

test("recognizes the agreed Chinese conversation commands", () => {
  assert.deepEqual(commandFromPrompt("把这个对话添加进去"), { type: "add" });
  assert.deepEqual(commandFromPrompt("把这个对话添加到状态灯。"), { type: "add" });
  assert.deepEqual(commandFromPrompt("把当前对话从状态灯移除"), { type: "remove" });
  assert.deepEqual(commandFromPrompt("把这个对话在状态灯里改名为最终报告"), {
    type: "rename",
    alias: "最终报告"
  });
  assert.equal(commandFromPrompt("这个方法是什么"), null);
});

test("adding uses the current conversation metadata and does not start a task", () => {
  const { store, projects } = controllerFixture();
  const controller = new HookController(store, {
    resolveTitle: () => "方法论述"
  });
  const result = controller.handle({
    hook_event_name: "UserPromptSubmit",
    session_id: "thread-1",
    prompt: "把这个对话添加进去"
  });
  assert.match(result.output, /已加入状态灯：方法论述/);
  assert.equal(projects.get("thread-1").status, "idle");
});

test("only monitored conversations react to permission and stop events", () => {
  const { store, projects } = controllerFixture();
  const controller = new HookController(store);
  assert.equal(controller.handle({
    hook_event_name: "PermissionRequest",
    session_id: "other",
    tool_name: "Bash"
  }).output, "");
  assert.equal(projects.size, 0);

  store.register("thread-1", "方法论述");
  controller.handle({
    hook_event_name: "PermissionRequest",
    session_id: "thread-1",
    tool_name: "Bash",
    tool_use_id: "permission-1"
  });
  assert.equal(projects.get("thread-1").status, "waiting");
  controller.handle({
    hook_event_name: "PostToolUse",
    session_id: "thread-1",
    tool_name: "Bash",
    tool_use_id: "permission-1"
  });
  assert.equal(projects.get("thread-1").status, "working");
  controller.handle({
    hook_event_name: "Stop",
    session_id: "thread-1"
  });
  assert.equal(projects.get("thread-1").status, "waiting");
});
