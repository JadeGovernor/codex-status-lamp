import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BarkNotifier } from "../src/bark-notifier.mjs";

test("Bark sends each yellow or red transition once", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "status-lamp-bark-"));
  const requests = [];
  const notifier = new BarkNotifier({
    key: "test-device-key",
    deliveryPath: path.join(directory, "deliveries.json"),
    fetch: async (url, options) => {
      requests.push({ url, body: JSON.parse(options.body) });
      return { ok: true };
    }
  });
  const waiting = {
    id: "thread-1",
    name: "方法论述",
    status: "waiting",
    reason: "需要你确认这一节",
    noticeId: "notice-1"
  };
  notifier.schedule([waiting], 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await notifier.flush();
  assert.equal(requests.length, 1);
  assert.match(requests[0].body.title, /需要你处理｜方法论述/);
  assert.equal(requests[0].body.level, "timeSensitive");
  assert.equal(requests[0].body.device_key, "test-device-key");

  notifier.schedule([waiting], 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await notifier.flush();
  assert.equal(requests.length, 1);
  fs.rmSync(directory, { recursive: true, force: true });
});
