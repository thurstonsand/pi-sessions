import { normalizePathRecord } from "../extensions/session-search/normalize.ts";
import {
  buildSearchParams,
  formatSearchOutput,
  type SessionSearchToolParams,
  validateSearchParams,
} from "../extensions/session-search/tool-contract.ts";
import { stripSearchSnippetMarkers } from "../extensions/shared/search-snippet.ts";
import {
  type SessionIndexDatabase,
  tokenizeSearchText,
} from "../extensions/shared/session-index/common.ts";
import { initializeSchema } from "../extensions/shared/session-index/schema.ts";
import { searchSessionChunks, searchSessions } from "../extensions/shared/session-index/search.ts";
import { openSqlite } from "../extensions/shared/session-index/sqlite.ts";
import {
  getSessionRowByPath,
  insertSessionFileTouch,
  insertTextChunk,
  upsertSession,
} from "../extensions/shared/session-index/store.ts";
import type { Batch } from "./contract.ts";

export function openMemory(path: string) {
  const db = openSqlite(path, { create: true });
  initializeSchema(db);
  return db;
}

export function remove(db: SessionIndexDatabase, session: string) {
  db.prepare(
    "DELETE FROM sessions WHERE session_id=? OR (session_origin='subagent' AND parent_session_id=?)",
  ).run(session, session);
}

export function recordId(session: string, conversation: string, subagent: boolean) {
  return subagent ? `${session}:${conversation}` : session;
}

export function cursor(
  db: SessionIndexDatabase,
  session: string,
  conversation: string,
  upper: number,
) {
  const row = getSessionRowByPath(db, session);
  if (!row) return 0;
  if (row.indexedFileAnchor === conversation && row.entryCount <= upper) return row.entryCount;
  db.prepare("DELETE FROM sessions WHERE session_id=?").run(session);
  return 0;
}

export function append(
  db: SessionIndexDatabase,
  session: string,
  sessionName: string,
  batch: Batch,
) {
  return db.transaction(() => {
    const sessionId = recordId(session, batch.conversation, !!batch.subagent);
    const row = getSessionRowByPath(db, sessionId);
    if (
      (row?.entryCount ?? 0) !== batch.after ||
      (row && row.indexedFileAnchor !== batch.conversation)
    )
      throw new Error("Stale transcript cursor");
    const { cwd, repo, entries, subagent } = batch;
    const parentSessionId = subagent
      ? session
      : (row?.parentSessionId ?? entries.find((entry) => entry.parent)?.parent);
    const modifiedAt = entries.at(-1)?.timestamp;
    upsertSession(
      db,
      {
        parentSessionId,
        parentSessionPath: subagent ? `${session}:${subagent.main}` : undefined,
        sessionOrigin: subagent ? "subagent" : parentSessionId ? "handoff" : undefined,
        sessionId,
        sessionPath: sessionId,
        sessionName: subagent?.name ?? sessionName,
        cwd,
        repoRoots: [...new Set([...(row?.repoRoots ?? []), ...(repo ? [repo] : [])])],
        startedAt: row?.startedAt ?? new Date(entries[0]?.timestamp ?? Date.now()).toISOString(),
        modifiedAt:
          modifiedAt === undefined
            ? (row?.modifiedAt ?? new Date().toISOString())
            : new Date(modifiedAt).toISOString(),
        messageCount: (row?.messageCount ?? 0) + entries.length,
        entryCount: batch.through,
        indexedFileAnchor: batch.conversation,
      },
      "durable",
    );
    for (const entry of entries) {
      const key = {
        sessionId,
        entryId: String(entry.id),
        ts: new Date(entry.timestamp).toISOString(),
      };
      if (entry.text)
        insertTextChunk(db, {
          ...key,
          entryType: "message",
          role: entry.role,
          sourceKind: `${entry.role}_text`,
          text: entry.text,
        });
      for (const file of entry.files)
        insertSessionFileTouch(db, {
          ...key,
          ...normalizePathRecord(file.path, cwd, { root: repo }),
          op: file.op,
          source: "tool_call",
        });
    }
    return batch.through;
  });
}

export function search(db: SessionIndexDatabase, from: string, params: SessionSearchToolParams) {
  const error = validateSearchParams(params);
  if (error) throw new Error(error);
  return formatSearchOutput(searchSessions(db, buildSearchParams(params, from)));
}

export function transcript(db: SessionIndexDatabase, session: string, question: string) {
  const row = getSessionRowByPath(db, session);
  if (!row) throw new Error("Session unavailable");
  const terms = [...new Set(tokenizeSearchText(question))].slice(0, 32);
  const matches = searchSessionChunks(db, {
    sessionIds: [session],
    query: terms.map((term) => `"${term}"`).join(" OR "),
    limit: 24,
  });
  const excerpts = matches.map(
    (hit) => `#${hit.entryId}: ${stripSearchSnippetMarkers(hit.snippet)}`,
  );
  const messages = db
    .prepare(
      "SELECT entry_id,role,substr(text,1,4000) AS text FROM session_text_chunks WHERE session_id=? ORDER BY id DESC LIMIT 80",
    )
    .all(session) as { entry_id: string; role: string; text: string }[];
  const files = db
    .prepare("SELECT DISTINCT raw_path FROM session_file_touches WHERE session_id=?")
    .all(session) as { raw_path: string }[];
  const recent = messages
    .reverse()
    .map((m) => `#${m.entry_id} ${m.role}: ${m.text}`)
    .join("\n")
    .slice(-48000);
  return {
    name: row.sessionName,
    text: `Question matches:\n${excerpts.join("\n")}\nRecent entries:\n${recent}`,
    files: files.map((f) => f.raw_path),
  };
}
