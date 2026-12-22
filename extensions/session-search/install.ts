import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installRecallTool } from "../hosts/install.ts";
import type { IndexHandle } from "../shared/composition.ts";
import { renderToolNameCall } from "../shared/rendering/tool-name-call.ts";
import { stripSearchSnippetMarkers } from "../shared/search-snippet.ts";
import {
  type SessionIndexStatus,
  type SessionSearchEvidence,
  searchSessions,
  withSessionIndex,
} from "../shared/session-index/index.ts";
import type { SessionSettings } from "../shared/settings.ts";
import { renderSessionSearchResult } from "./renderer.ts";
import {
  buildSearchParams,
  formatSearchOutput,
  SESSION_SEARCH_OUTPUT_SCHEMA,
  SESSION_SEARCH_PARAMETERS,
  type SessionSearchResult,
  type SessionSearchToolDetails,
  type SessionSearchToolParams,
  validateSearchParams,
} from "./tool-contract.ts";

export interface SearchInstallDeps {
  settings: SessionSettings;
  index: IndexHandle;
  claimsRecall(): boolean;
}

export function installSearch(pi: ExtensionAPI, deps: SearchInstallDeps): { refresh(): void } {
  const indexPath = deps.index.path;

  return installRecallTool(pi, deps.claimsRecall, {
    name: "session_search",
    label: "Session Search",
    description: "Search Pi sessions",
    annotations: { readOnlyHint: true, openWorldHint: false },
    promptSnippet: "Locate Pi sessions for follow-up",
    promptGuidelines: [
      "Omit queries in session_search to list matching sessions chronologically.",
      "After session_search finds a session id, switch to session_recall for questions about it.",
    ],
    parameters: SESSION_SEARCH_PARAMETERS,
    outputSchema: SESSION_SEARCH_OUTPUT_SCHEMA,
    async execute(_toolCallId, params: SessionSearchToolParams, _signal, onUpdate, ctx) {
      const validationError = validateSearchParams(params);
      if (validationError) {
        throw new Error(validationError);
      }

      const progressDetails: SessionSearchToolDetails = {
        params,
        results: [],
      };
      onUpdate?.({
        content: [{ type: "text", text: "Searching sessions..." }],
        details: progressDetails,
      });

      return withSessionIndex(indexPath, { mode: "read", required: true }, ({ db, status }) => {
        const results = searchSessions(
          db,
          buildSearchParams(params, ctx.sessionManager.getSessionId()),
        );
        const details: SessionSearchToolDetails = { params, status, results };
        return {
          content: [
            {
              type: "text" as const,
              text: formatSearchResultsForModel(details),
            },
          ],
          details,
          structuredContent: formatSearchOutput(results),
        };
      });
    },
    renderCall: renderToolNameCall("session_search"),
    renderResult: renderSessionSearchResult,
  });
}

function formatSearchResultsForModel(details: SessionSearchToolDetails): string {
  return JSON.stringify(
    {
      params: details.params,
      status: details.status && formatStatusForModel(details.status),
      results: details.results.map(formatSearchResultForModel),
    },
    null,
    2,
  );
}

function formatStatusForModel(status: SessionIndexStatus) {
  return {
    db_path: status.dbPath,
    exists: status.exists,
    schema_version: status.schemaVersion,
    session_count: status.sessionCount,
    last_full_reindex_at: status.lastFullReindexAt,
    recovery_message: status.recoveryMessage,
  };
}

function formatSearchResultForModel(result: SessionSearchResult) {
  return {
    session_id: result.sessionId,
    session_name: result.sessionName,
    session_path: result.sessionPath,
    cwd: result.cwd,
    repo_roots: result.repoRoots,
    started_at: result.startedAt,
    modified_at: result.modifiedAt,
    message_count: result.messageCount,
    parent_session_path: result.parentSessionPath,
    parent_session_id: result.parentSessionId,
    first_user_prompt: result.firstUserPrompt,
    session_origin: result.sessionOrigin,
    handoff_briefing: result.handoffBriefing,
    relation: result.relation,
    snippet: stripSearchSnippetMarkers(result.snippet) ?? result.snippet,
    evidence: result.evidence.map(formatEvidenceForModel),
    score: result.score,
    hit_count: result.hitCount,
  };
}

function formatEvidenceForModel(evidence: SessionSearchEvidence) {
  switch (evidence.kind) {
    case "text":
      return {
        kind: evidence.kind,
        source_kind: evidence.sourceKind,
        snippet: stripSearchSnippetMarkers(evidence.snippet) ?? evidence.snippet,
        score: evidence.score,
        entry_id: evidence.entryId,
      };
    case "file_touch":
      return {
        kind: evidence.kind,
        op: evidence.op,
        query: evidence.query,
        path: evidence.path,
        entry_id: evidence.entryId,
      };
    case "session_id":
      return evidence;
  }
}
