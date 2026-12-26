import assert from "node:assert/strict";
import test from "node:test";
import { parseBarkDeviceKey } from "../src/bark.mjs";

test("Bark setup accepts the test URL shown by the iPhone app", () => {
  assert.equal(
    parseBarkDeviceKey("https://api.day.app/AbCdEf123456/测试推送?group=test"),
    "AbCdEf123456"
  );
  assert.equal(parseBarkDeviceKey("AbCdEf123456"), "AbCdEf123456");
  assert.throws(
    () => parseBarkDeviceKey("https://api.day.app/push"),
    /完整的测试 URL/
  );
  assert.throws(() => parseBarkDeviceKey("https://api.day.app/"), /device key/);
});
