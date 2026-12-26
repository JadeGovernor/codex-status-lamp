import { resolveConversationTitle } from "./title-resolver.mjs";

const ADD_EXACT = /(?:请|麻烦)?\s*把这个对话(?:添加|加入)(?:进去|到状态灯(?:里面|里)?)/;
const ADD_GENERAL = /(?:请|麻烦)?\s*把(?:这个|当前)(?:对话|会话)(?:添加|加入)(?:到|进)?状态灯/;
const ADD_WITH_ALIAS = /(?:请|麻烦)?\s*把这个对话以[“"「]([^”"」]{1,30})[”"」](?:的名字)?(?:添加|加入)(?:到|进)?状态灯/;
const REMOVE = /(?:请|麻烦)?\s*把(?:这个|当前)?(?:对话|会话)?(?:从)?状态灯(?:里|中)?(?:移除|删除|取消监控)/;
const RENAME = /(?:请|麻烦)?\s*把(?:这个|当前)?(?:对话|会话)?(?:在状态灯(?:里|中)?)?(?:改名为|重命名为|改名|改成|命名为|叫作|叫做)\s*[“"「]?([^”"」\n]{1,30}?)[”"」]?(?:[。.!！])?$/;

function eventName(event) {
  return String(event.hook_event_name || event.event_name || "").toLowerCase();
}

function describePermission(toolName) {
  const name = String(toolName || "");
  if (/bash|shell|exec|command/i.test(name)) return "需要你批准执行终端操作";
  if (/file|patch|write|edit/i.test(name)) return "需要你批准修改文件";
  if (/network|web/i.test(name)) return "需要你批准访问网络";
  return name ? `需要你批准使用 ${name.slice(0, 48)}` : "Codex 正在等你批准一项操作";
}

function commandFromPrompt(prompt) {
  const text = String(prompt || "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const addAlias = text.match(ADD_WITH_ALIAS);
  if (addAlias) return { type: "add", alias: addAlias[1].trim() };
  if (ADD_EXACT.test(text) || ADD_GENERAL.test(text)) return { type: "add" };
  if (REMOVE.test(text)) return { type: "remove" };
  const rename = text.match(RENAME);
  if (rename) return { type: "rename", alias: rename[1].trim() };
  return null;
}

export class HookController {
  constructor(store, options = {}) {
    this.store = store;
    this.resolveTitle = options.resolveTitle || resolveConversationTitle;
  }

  handle(event) {
    const kind = eventName(event);
    const sessionId = String(event.session_id || "");
    if (!sessionId) return { output: "" };

    if (kind === "userpromptsubmit") {
      const command = commandFromPrompt(event.prompt);
      if (command?.type === "add") {
        const alias = command.alias || this.resolveTitle(sessionId);
        const result = this.store.register(sessionId, alias);
        this.store.suppressControlTurn(sessionId);
        const verb = result.created ? "已加入状态灯" : "已经在状态灯中";
        return {
          output: `[状态灯] ${verb}：${result.project.name}。请在回复中简短确认。`
        };
      }
      if (command?.type === "remove") {
        const removed = this.store.remove(sessionId);
        return {
          output: removed
            ? `[状态灯] 已移除当前对话“${removed.name}”。请在回复中简短确认。`
            : "[状态灯] 当前对话本来就没有被监控。请在回复中简短说明。"
        };
      }
      if (command?.type === "rename") {
        const project = this.store.rename(sessionId, command.alias);
        if (project) this.store.suppressControlTurn(sessionId);
        return {
          output: project
            ? `[状态灯] 已将当前受监控对话改名为“${project.name}”。`
            : "[状态灯] 当前对话尚未加入状态灯，无法改名。"
        };
      }

      const project = this.store.beginTurn(sessionId);
      return {
        output: project ? `[状态灯] “${project.name}”已切换为绿灯：正在推进。` : ""
      };
    }

    const project = this.store.findProject(sessionId);
    if (!project) return { output: "" };

    if (kind === "permissionrequest") {
      const permissionId =
        String(event.tool_use_id || `${event.turn_id || "turn"}:${event.tool_name || "tool"}`);
      this.store.requestPermission(sessionId, permissionId, describePermission(event.tool_name));
    } else if (kind === "posttooluse") {
      const permissionId =
        String(event.tool_use_id || `${event.turn_id || "turn"}:${event.tool_name || "tool"}`);
      this.store.finishPermission(sessionId, permissionId);
    } else if (kind === "stop") {
      this.store.endTurn(sessionId);
    }
    return { output: "" };
  }
}

export { commandFromPrompt, describePermission };
