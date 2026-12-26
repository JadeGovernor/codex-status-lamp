#!/usr/bin/env node
import { appendHookError, localRequest } from "./client.mjs";

async function main() {
  let event;
  try {
    const input = await new Promise((resolve, reject) => {
      const chunks = [];
      process.stdin.on("data", (chunk) => chunks.push(chunk));
      process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      process.stdin.on("error", reject);
    });
    event = JSON.parse(input || "{}");
    const result = await localRequest("/internal/hook", {
      method: "POST",
      body: event,
      timeout: 2500
    });
    if (result.output) process.stdout.write(`${result.output}\n`);
  } catch (error) {
    appendHookError(error?.message || String(error));
  }
  process.exit(0);
}

main();
