import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptFeedSnapshot,
  encryptFeedSnapshot,
  feedTopic,
  generateFeedCode,
  normalizeFeedCode
} from "../src/feed-crypto.mjs";
import { feedDocument } from "../src/github-feed-sync.mjs";

test("the phone access code encrypts and decrypts the private project snapshot", () => {
  const code = generateFeedCode();
  assert.equal(normalizeFeedCode(code).length, 20);
  assert.match(feedTopic(code), /^csl-[a-f0-9]{24}$/);
  assert.equal(feedTopic(code), feedTopic(code.replaceAll("-", "")));
  const snapshot = {
    schemaVersion: 1,
    projects: [{ name: "方法论述", status: "waiting", reason: "需要你确认" }]
  };
  const payload = encryptFeedSnapshot(snapshot, code);
  assert.equal(payload.includes("方法论述"), false);
  assert.deepEqual(decryptFeedSnapshot(payload, code), snapshot);
  assert.throws(() => decryptFeedSnapshot(payload, generateFeedCode()));
});

test("the public GitHub issue body contains only encrypted project data", () => {
  const code = generateFeedCode();
  const snapshot = {
    generatedAt: new Date(1000).toISOString(),
    standby: false,
    projects: [{ name: "方法论述", status: "waiting", reason: "需要确认" }]
  };
  const body = feedDocument(snapshot, code);
  assert.match(body, /generated_at=1000/);
  assert.match(body, /active=1/);
  assert.equal(body.includes("方法论述"), false);
  assert.match(body, /payload=[A-Za-z0-9_-]+/);
});
