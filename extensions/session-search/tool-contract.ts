import { type Static, Type } from "typebox";
import { stripSearchSnippetMarkers } from "../shared/search-snippet.ts";
import {
  SESSION_LINEAGE_RELATION_SCHEMA,
  SESSION_ORIGIN_SCHEMA,
  type SearchSessionResult,
  type SearchSessionsParams,
  type SessionIndexStatus,
} from "../shared/session-index/common.ts";

const closed = { additionalProperties: false } as const;
export const SESSION_SEARCH_PARAMETERS = Type.Object(
  {
    query: Type.Optional(
      Type.String({
        description:
          "Use plain adjacent terms for normal search. Supports quoted phrases, AND/OR/NOT, parentheses, and -term negation when matching needs to be stricter.",
      }),
    ),
    files: Type.Optional(
      Type.Object(
        {
          touched: Type.Optional(
            Type.Array(Type.String({ description: "File path read or changed in the session" })),
          ),
          changed: Type.Optional(
            Type.Array(Type.String({ description: "File path changed in the session" })),
          ),
        },
        closed,
      ),
    ),
    repo: Type.Optional(Type.String({ description: "Git repository touched in the session" })),
    cwd: Type.Optional(Type.String({ description: "Directory of the session" })),
    time: Type.Optional(
      Type.Object(
        {
          after: Type.Optional(
            Type.String({
              description: "Inclusive lower bound for the session activity interval, in ISO format",
            }),
          ),
          before: Type.Optional(
            Type.String({
              description: "Inclusive upper bound for the session activity interval, in ISO format",
            }),
          ),
        },
        closed,
      ),
    ),
    sort: Type.Optional(
      Type.Union(
        [Type.Literal("relevance"), Type.Literal("modified_desc"), Type.Literal("modified_asc")],
        {
          description:
            "Display order for returned matches: `relevance`, `modified_desc`, or `modified_asc`. Defaults to `relevance` when a query is present and `modified_desc` otherwise.",
        },
      ),
    ),
    kind: Type.Optional(
      Type.Union([Type.Literal("user"), Type.Literal("subagent")], {
        description: "Filter by session kind",
      }),
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, description: "Number of matches to return" })),
  },
  closed,
);
export type SessionSearchToolParams = Static<typeof SESSION_SEARCH_PARAMETERS>;

export type SessionSearchResult = SearchSessionResult;

export interface SessionSearchToolDetails {
  params?: SessionSearchToolParams | undefined;
  results: SessionSearchResult[];
  status?: SessionIndexStatus | undefined;
}

export const SESSION_SEARCH_OUTPUT_SCHEMA = Type.Object({
  results: Type.Array(
    Type.Object({
      session_id: Type.String(),
      session_name: Type.String(),
      cwd: Type.String(),
      started_at: Type.String(),
      modified_at: Type.String(),
      message_count: Type.Number(),
      snippet: Type.String(),
      hit_count: Type.Number(),
      session_origin: Type.Optional(SESSION_ORIGIN_SCHEMA),
      relation: Type.Optional(SESSION_LINEAGE_RELATION_SCHEMA),
      parent_session_id: Type.Optional(Type.String()),
    }),
  ),
});

export type SessionSearchOutput = Static<typeof SESSION_SEARCH_OUTPUT_SCHEMA>;

export function buildSearchParams(
  params: SessionSearchToolParams,
  currentSessionId: string,
): SearchSessionsParams {
  return {
    query: params.query,
    touched: params.files?.touched,
    changed: params.files?.changed,
    repo: params.repo,
    cwd: params.cwd,
    after: params.time?.after,
    before: params.time?.before,
    kind: params.kind,
    sort: params.sort,
    limit: params.limit ?? 6,
    relativeToSessionId: currentSessionId,
  };
}

export function formatSearchOutput(results: SessionSearchResult[]): SessionSearchOutput {
  return {
    results: results.map((result) => ({
      session_id: result.sessionId,
      session_name: result.sessionName,
      cwd: result.cwd,
      started_at: result.startedAt,
      modified_at: result.modifiedAt,
      message_count: result.messageCount,
      snippet: stripSearchSnippetMarkers(result.snippet) ?? result.snippet,
      hit_count: result.hitCount,
      ...(result.sessionOrigin ? { session_origin: result.sessionOrigin } : {}),
      ...(result.relation ? { relation: result.relation } : {}),
      ...(result.parentSessionId ? { parent_session_id: result.parentSessionId } : {}),
    })),
  };
}

export function validateSearchParams(params: SessionSearchToolParams): string | undefined {
  const { after, before } = params.time ?? {};
  if (after && Number.isNaN(Date.parse(after))) return `Invalid time.after value: ${after}`;
  if (before && Number.isNaN(Date.parse(before))) return `Invalid time.before value: ${before}`;
  if (after && before && Date.parse(after) > Date.parse(before)) {
    return "time.after must be less than or equal to time.before";
  }
  if (params.limit !== undefined && params.limit <= 0) return "limit must be greater than 0";
  return undefined;
}
