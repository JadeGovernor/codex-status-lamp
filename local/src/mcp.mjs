#!/usr/bin/env node
import readline from "node:readline";
import { appendHookError, localRequest } from "./client.mjs";

const SERVER_INFO = {
  name: "codex-status-lamp",
  version: "0.1.0"
};

const INSTRUCTIONS = [
  "Codex 状态灯只监控用户明确加入的对话。",
  "当用户明确要求把某个已监控项目标为完成、阻塞或等待时，调用 status_lamp_report。",
  "红灯必须来自实际验证过的完成条件和具体证据；普通回答结束、仅写完一段文字或还在等待用户验收时，不能报告 complete。"
].join(" ");

const TOOLS = [
  {
    name: "status_lamp_list_projects",
    description: "列出当前被用户明确加入 Codex 状态灯的对话及其四态状态。",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: "status_lamp_report",
    description:
      "更新一个已监控 Codex 项目的状态。只有满足约定完成条件时才可用 complete，并用 evidence 写明实际验证依据；需要用户处理时用 waiting 并说明 reason。",
    inputSchema: {
      type: "object",
      properties: {
        project_name: {
          type: "string",
          description: "手机状态灯里显示的准确项目名；不确定时先调用 status_lamp_list_projects。"
        },
        status: {
          type: "string",
          enum: ["working", "waiting", "complete"],
          description: "working=绿灯，waiting=黄灯，complete=红灯。"
        },
        reason: {
          type: "string",
          description: "给用户看的一句简短状态或等待原因；waiting 时必填。"
        },
        evidence: {
          type: "string",
          description: "完成依据，例如“12 项测试通过，最终文件已保存”；complete 时必填。"
        }
      },
      required: ["project_name", "status"],
      additionalProperties: false
    }
  }
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function response(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function textResult(text, isError = false) {
  return { content: [{ type: "text", text }], isError };
}

async function callTool(name, args) {
  if (name === "status_lamp_list_projects") {
    const snapshot = await localRequest("/api/projects");
    if (!snapshot.projects.length) return textResult("状态灯目前没有监控任何对话。");
    const lines = snapshot.projects.map((project) => {
      const label = {
        idle: "灰灯（等待开始）",
        working: "绿灯（进行中）",
        waiting: "黄灯（需要用户）",
        complete: "红灯（已完成）"
      }[project.status];
      return `- ${project.name}：${label}。${project.reason || ""}`;
    });
    return textResult(lines.join("\n"));
  }
  if (name === "status_lamp_report") {
    const result = await localRequest("/api/report", { method: "POST", body: args });
    const labels = {
      working: "绿灯",
      waiting: "黄灯",
      complete: "红灯"
    };
    return textResult(`已把“${result.project.name}”更新为${labels[result.project.status]}。`);
  }
  return textResult(`未知工具：${name}`, true);
}

async function handle(message) {
  const { id, method, params = {} } = message;
  if (method === "initialize") {
    response(id, {
      protocolVersion: params.protocolVersion || "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
      instructions: INSTRUCTIONS
    });
    return;
  }
  if (method === "notifications/initialized") return;
  if (method === "ping") {
    response(id, {});
    return;
  }
  if (method === "tools/list") {
    response(id, { tools: TOOLS });
    return;
  }
  if (method === "tools/call") {
    try {
      response(id, await callTool(params.name, params.arguments || {}));
    } catch (error) {
      response(id, textResult(error?.message || String(error), true));
    }
    return;
  }
  if (id !== undefined) {
    send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  }
}

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", async (line) => {
  if (!line.trim()) return;
  try {
    await handle(JSON.parse(line));
  } catch (error) {
    appendHookError(error?.message || String(error));
  }
});
