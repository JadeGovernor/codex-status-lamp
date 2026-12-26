import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function firstMeaningfulLine(value, max = 36) {
  if (typeof value !== "string") return "";
  const line = value
    .replaceAll("\\n", " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function queryThread(dbPath, sql, id) {
  if (!fs.existsSync(dbPath)) return null;
  let database;
  try {
    // node:sqlite is available in the supported Node releases and avoids a
    // native npm dependency. Loading it lazily keeps non-macOS tests portable.
    const { DatabaseSync } = requireSqlite();
    database = new DatabaseSync(dbPath, { readOnly: true });
    return database.prepare(sql).get(id) || null;
  } catch {
    return null;
  } finally {
    try {
      database?.close();
    } catch {
      // Best-effort metadata lookup only.
    }
  }
}

let sqliteModule;
function requireSqlite() {
  if (!sqliteModule) sqliteModule = process.getBuiltinModule("node:sqlite");
  if (!sqliteModule?.DatabaseSync) throw new Error("node:sqlite unavailable");
  return sqliteModule;
}

export function resolveConversationTitle(sessionId, options = {}) {
  const home = options.codexHome || path.join(os.homedir(), ".codex");

  const main = queryThread(
    path.join(home, "state_5.sqlite"),
    "SELECT name, title FROM threads WHERE id = ? LIMIT 1",
    sessionId
  );
  const mainName = firstMeaningfulLine(main?.name) || firstMeaningfulLine(main?.title);
  if (mainName) return mainName;

  const catalog = queryThread(
    path.join(home, "sqlite", "codex.db"),
    "SELECT display_title FROM local_thread_catalog WHERE thread_id = ? LIMIT 1",
    sessionId
  );
  return firstMeaningfulLine(catalog?.display_title) || "未命名对话";
}
