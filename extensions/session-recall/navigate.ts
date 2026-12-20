import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import {
  DEFAULT_MAX_BYTES,
  formatSize,
  type SessionEntry,
  type SessionHeader,
  SessionManager,
  type SessionMessageEntry,
  truncateHead,
  truncateLine,
} from "@earendil-works/pi-coding-agent";
import { HANDOFF_KICKOFF_CUSTOM_TYPE } from "../session-handoff/kickoff.ts";
import { contentToText, isRecord, truncateBlock, truncateInline } from "../shared/text.ts";

const MAX_SPAN_USER_PREVIEW_CHARS = 200;
const MAX_TOOL_RESULT_PREVIEW_CHARS = 300;
const MAX_TOOL_CALL_ARGUMENT_PREVIEW_CHARS = 300;
const MAX_RECALL_SKIM_RESULT_CHARS = 50 * 1024;
const DEFAULT_RECALL_GREP_LIMIT = 100;
const MAX_RECALL_MAP_RESULT_CHARS = 32 * 1024;
const DEFAULT_RECALL_MAP_LIMIT = 40;
const MAX_RECALL_MAP_LIMIT = 100;
const MAX_AGENTS_MD_CHARS = 20_000;

export interface SessionNavigationData {
  header: SessionHeader;
  sessionName: string;
  entries: SessionEntry[];
  entryById: Map<string, SessionEntry>;
  childrenByParent: Map<string | null, SessionEntry[]>;
  activeLeafId: string | undefined;
  activePathIds: Set<string>;
  branches: SessionBranch[];
  spans: ConversationSpan[];
  hitBranchByLeafId: Map<string, RecallSearchHitBranch>;
  spanBranchesByStartId: Map<string, RecallSearchHitBranch[]>;
  interiorActiveBranch: RecallSearchHitBranch | undefined;
  spanByEntryId: Map<string, EntrySpanLocation>;
  entrySizes: Map<string, number>;
}

export interface SessionBranch {
  leafId: string;
  startsAtEntryId: string;
  label: string;
  lastActivityAt: string;
  entryCount: number;
  isActive: boolean;
}

export interface RecallSpanSummaryRef {
  entryId: string;
  size: number;
}

export interface ConversationSpan {
  startsAtEntryId: string;
  endsAtEntryId: string;
  branchesTo: string[];
  isActive: boolean;
  firstUserPreview?: string | undefined;
  entryCount: number;
  lastActivityAt: string;
  branchSummary?: RecallSpanSummaryRef | undefined;
  compaction?: RecallSpanSummaryRef | undefined;
}

export interface RecallMapSpan extends ConversationSpan {
  index: number;
}

export interface RecallMapResult {
  spans: RecallMapSpan[];
  totalSpans: number;
  offset: number;
  nextOffset?: number | undefined;
  activeOnly: boolean;
}

export interface RecallEntryContent {
  entryId: string;
  type: string;
  timestamp: string;
  size: number;
  content: string;
}

export interface RecallSkimResult {
  entries: RecallEntryContent[];
  nextEntryId?: string | undefined;
  toEntryId: string;
}

export interface RecallSearchHitBranch {
  branchLeafId: string;
  label: string;
  isActive: boolean;
}

export interface RecallSearchHitSpan {
  startsAtEntryId: string;
  endsAtEntryId: string;
  isActive: boolean;
  entriesBefore: number;
  entriesAfter: number;
}

interface EntrySpanLocation {
  span: ConversationSpan;
  startIndex: number;
  endIndex: number;
  entryIndex: number;
}

export interface SpanAnchor {
  startsAtEntryId: string;
  endsAtEntryId: string;
}

export interface SessionMetadataSummary {
  sessionId: string;
  sessionName: string;
  cwd: string;
  startedAt: string;
  modifiedAt: string;
  entryCount: number;
  messageCount: number;
  spanCount: number;
  branchCount: number;
  compactionCount: number;
  activeLeafId: string | undefined;
  activeTailSpan: SpanAnchor | undefined;
  rootSpans: SpanAnchor[];
}

export function loadSessionNavigationData(sessionPath: string): SessionNavigationData {
  return buildSessionNavigationData(SessionManager.open(sessionPath), sessionPath);
}

export function buildSessionNavigationData(
  session: SessionManager,
  sessionPath: string,
): SessionNavigationData {
  const header = session.getHeader();
  if (!header) {
    throw new Error(`Unable to parse session file: ${sessionPath}`);
  }

  const entries = session.getEntries().filter(hasEntryId);
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const childrenByParent = groupChildrenByParent(entries);
  const activeLeafId = session.getLeafId() ?? undefined;
  const { depthById, postOrder } = indexEntryTree(childrenByParent);
  const activePathIds = new Set(
    activeLeafId ? getPathToEntry(entryById, activeLeafId).map((entry) => entry.id) : [],
  );
  const leafIds = getLeafIds(entries, childrenByParent, activeLeafId);
  const subtreeLeafCount = countSubtreeLeaves(postOrder, childrenByParent, new Set(leafIds));
  const branches = leafIds.map((leafId) =>
    buildBranch(leafId, activeLeafId, entryById, depthById, subtreeLeafCount),
  );
  const { spans, spanByEntryId } = buildConversationSpans(
    childrenByParent,
    activePathIds,
    depthById,
  );
  const hitBranchByLeafId = new Map<string, RecallSearchHitBranch>(
    branches.map((branch) => [
      branch.leafId,
      { branchLeafId: branch.leafId, label: branch.label, isActive: branch.isActive },
    ]),
  );
  const spanBranchesByStartId = buildSpanBranchesByStartId(spans, hitBranchByLeafId);
  const interiorActiveBranch =
    activeLeafId && (childrenByParent.get(activeLeafId)?.length ?? 0) > 0
      ? hitBranchByLeafId.get(activeLeafId)
      : undefined;

  return {
    header,
    sessionName: session.getSessionName() ?? "",
    entries,
    entryById,
    childrenByParent,
    activeLeafId,
    activePathIds,
    branches,
    spans,
    hitBranchByLeafId,
    spanBranchesByStartId,
    interiorActiveBranch,
    spanByEntryId,
    entrySizes: new Map(),
  };
}

export function buildSessionMetadata(data: SessionNavigationData): SessionMetadataSummary {
  const timestamps = data.entries
    .map((entry) => entry.timestamp)
    .filter(Boolean)
    .sort();
  const childSpanStarts = new Set(data.spans.flatMap((span) => span.branchesTo));
  const rootSpans = data.spans
    .filter((span) => !childSpanStarts.has(span.startsAtEntryId))
    .map((span) => ({ startsAtEntryId: span.startsAtEntryId, endsAtEntryId: span.endsAtEntryId }));
  const activeTail = data.spans.findLast((span) => span.isActive);

  return {
    sessionId: data.header.id,
    sessionName: data.sessionName,
    cwd: data.header.cwd,
    startedAt: data.header.timestamp,
    modifiedAt: timestamps[timestamps.length - 1] ?? data.header.timestamp,
    entryCount: data.entries.length,
    messageCount: data.entries.filter((entry) => entry.type === "message").length,
    spanCount: data.spans.length,
    branchCount: data.branches.length,
    compactionCount: data.spans.filter((span) => span.compaction !== undefined).length,
    activeLeafId: data.activeLeafId,
    activeTailSpan: activeTail
      ? { startsAtEntryId: activeTail.startsAtEntryId, endsAtEntryId: activeTail.endsAtEntryId }
      : undefined,
    rootSpans,
  };
}

export function readSessionMap(
  data: SessionNavigationData,
  params: {
    offset?: number | undefined;
    limit?: number | undefined;
    activeOnly?: boolean | undefined;
  } = {},
): RecallMapResult {
  const activeOnly = params.activeOnly ?? false;
  const pool = activeOnly ? data.spans.filter((span) => span.isActive) : data.spans;
  const totalSpans = pool.length;
  if (totalSpans === 0) {
    return { spans: [], totalSpans: 0, offset: 0, activeOnly };
  }

  const limit = normalizeMapLimit(params.limit);
  const offset = normalizeMapOffset(params.offset, totalSpans);
  const end = Math.min(totalSpans, offset + limit);
  const page: RecallMapSpan[] = [];
  let renderedSize = 0;

  for (let index = offset; index < end; index++) {
    const span = pool[index];
    if (!span) continue;
    const item: RecallMapSpan = { index, ...span };
    const nextSize = renderedSize + formatRecallMapSpan(item).length + 1;
    if (page.length > 0 && nextSize > MAX_RECALL_MAP_RESULT_CHARS) {
      break;
    }
    page.push(item);
    renderedSize = nextSize;
  }

  const nextOffset = offset + page.length < totalSpans ? offset + page.length : undefined;
  return {
    spans: page,
    totalSpans,
    offset,
    ...(nextOffset !== undefined ? { nextOffset } : {}),
    activeOnly,
  };
}

export function formatRecallMapResult(result: RecallMapResult): string {
  if (result.totalSpans === 0) {
    return result.activeOnly
      ? "No conversation spans found on the active branch."
      : "No conversation spans found.";
  }

  if (result.spans.length === 0) {
    return `No spans at offset ${result.offset} (total spans: ${result.totalSpans}).`;
  }

  const lastIndex = result.offset + result.spans.length - 1;
  const header = `Showing spans ${result.offset}..${lastIndex} of ${result.totalSpans}${result.activeOnly ? " (active_only)" : ""}:`;
  const lines = [header, ...result.spans.map(formatRecallMapSpan)];

  if (result.nextOffset !== undefined) {
    const activeSuffix = result.activeOnly ? " and active_only true" : "";
    lines.push("", `Next page: call recall_map with offset ${result.nextOffset}${activeSuffix}.`);
  }

  return lines.join("\n");
}

function formatRecallMapSpan(span: RecallMapSpan): string {
  const markers: string[] = [];
  if (span.isActive) markers.push("on_active_branch");
  if (span.compaction) {
    markers.push(`compaction=${span.compaction.entryId} (${span.compaction.size} chars)`);
  }
  if (span.branchSummary) {
    markers.push(`branch_summary=${span.branchSummary.entryId} (${span.branchSummary.size} chars)`);
  }
  const markerText = markers.length > 0 ? ` [${markers.join("; ")}]` : "";
  const branchesText =
    span.branchesTo.length > 0 ? `; branches_to=${span.branchesTo.join(" | ")}` : "";
  const line = `- [${span.index}] (${span.startsAtEntryId}, ${span.endsAtEntryId})${markerText}; entries=${span.entryCount}; last=${span.lastActivityAt}${branchesText}`;
  return span.firstUserPreview ? `${line}\n  first_user: ${span.firstUserPreview}` : line;
}

function normalizeMapLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_RECALL_MAP_LIMIT;
  }
  return Math.max(1, Math.min(MAX_RECALL_MAP_LIMIT, Math.trunc(value)));
}

function normalizeMapOffset(value: number | undefined, totalSpans: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  const truncated = Math.trunc(value);
  if (truncated < 0) {
    return Math.max(0, totalSpans + truncated);
  }
  return Math.min(totalSpans, truncated);
}

export function readProjectAgentsMd(cwd: string): string | undefined {
  const agentsPath = path.join(cwd, "AGENTS.md");
  if (!existsSync(agentsPath)) {
    return undefined;
  }

  return truncateBlock(readFileSync(agentsPath, "utf8"), MAX_AGENTS_MD_CHARS).text;
}

export function skimEntries(
  data: SessionNavigationData,
  params: {
    entryId: string;
    before?: number | undefined;
    after?: number | undefined;
    toEntryId?: string | undefined;
  },
): RecallSkimResult {
  const anchor = data.entryById.get(params.entryId);
  if (!anchor) {
    throw new Error(`Entry not found: ${params.entryId}`);
  }

  if (params.toEntryId && (params.before !== undefined || params.after !== undefined)) {
    throw new Error("recall_skim accepts either to or before/after, not both.");
  }

  const toEntryId = resolveToEntryId(data, anchor, params.toEntryId);
  const pathEntries = getPathToEntry(data.entryById, toEntryId);
  const anchorIndex = pathEntries.findIndex((entry) => entry.id === anchor.id);
  if (anchorIndex < 0) {
    throw new Error(`Entry ${anchor.id} is not on path to ${toEntryId}.`);
  }

  const toIndex = pathEntries.findIndex((entry) => entry.id === toEntryId);
  const readRange = resolveReadRange({
    anchorIndex,
    toIndex,
    before: params.before,
    after: params.after,
  });
  assertReadStaysWithinSpan(data, anchor, readRange, params.toEntryId);
  const requestedEntries = pathEntries.slice(readRange.startIndex, readRange.endIndex + 1);
  const entries = renderSkimPage(data, requestedEntries);
  const nextEntry =
    entries.length < requestedEntries.length ? requestedEntries[entries.length] : undefined;

  return {
    toEntryId: requestedEntries.at(-1)?.id ?? toEntryId,
    nextEntryId: nextEntry?.id,
    entries,
  };
}

export function readEntry(
  data: SessionNavigationData,
  params: { entryId: string; offset?: number | undefined; limit?: number | undefined },
): RecallEntryContent {
  const entry = requireEntry(data, params.entryId);
  const rendered = renderEntryContent(entry, "full");
  data.entrySizes.set(entry.id, rendered.length);
  const offset = params.offset ?? 1;
  const lines = selectLines(rendered, offset, params.limit);
  if (lines.startLine >= lines.totalLines) {
    throw new Error(
      `Offset ${offset} is beyond end of entry ${entry.id} (${lines.totalLines} lines total)`,
    );
  }

  const { truncation } = lines;
  let content = truncation.content;
  if (truncation.truncated) {
    const endLineDisplay = offset + truncation.outputLines - 1;
    const byteLimit =
      truncation.truncatedBy === "bytes" ? ` (${formatSize(DEFAULT_MAX_BYTES)} limit)` : "";
    content += `\n\n[Showing lines ${offset}-${endLineDisplay} of ${lines.totalLines}${byteLimit}. Use offset=${endLineDisplay + 1} to continue.]`;
  } else if (lines.endLine < lines.totalLines) {
    content += `\n\n[${lines.totalLines - lines.endLine} more lines in entry. Use offset=${lines.endLine + 1} to continue.]`;
  }

  return {
    entryId: entry.id,
    type: entry.type,
    timestamp: entry.timestamp,
    size: rendered.length,
    content,
  };
}

export function grepEntries(
  data: SessionNavigationData,
  params: {
    pattern: string;
    entryId?: string | undefined;
    ignoreCase?: boolean | undefined;
    literal?: boolean | undefined;
    context?: number | undefined;
    limit?: number | undefined;
  },
): { output: string; matchCount: number } {
  const source = params.literal ? escapeRegExp(params.pattern) : params.pattern;
  const regex = new RegExp(source, params.ignoreCase ? "i" : "");
  const limit = params.limit ?? DEFAULT_RECALL_GREP_LIMIT;
  const context = params.context ?? 0;
  const entries = params.entryId
    ? [requireEntry(data, params.entryId)]
    : Array.from(data.entryById.values());

  const outputLines: string[] = [];
  let matchCount = 0;
  let limitReached = false;
  let linesTruncated = false;
  for (const entry of entries) {
    const lines = splitEntryLines(renderEntryContent(entry, "full"));
    const matches: number[] = [];
    for (const [index, line] of lines.entries()) {
      if (!regex.test(line)) continue;
      if (matchCount === limit) {
        limitReached = true;
        break;
      }
      matches.push(index);
      matchCount += 1;
    }

    const matched = new Set(matches);
    let nextUnshown = 0;
    for (const match of matches) {
      const end = Math.min(lines.length - 1, match + context);
      for (let index = Math.max(nextUnshown, match - context); index <= end; index += 1) {
        const { text, wasTruncated } = truncateLine(lines[index] ?? "");
        linesTruncated ||= wasTruncated;
        const separator = matched.has(index) ? ":" : "-";
        outputLines.push(`${entry.id}${separator}${index + 1}${separator} ${text}`);
      }
      nextUnshown = end + 1;
    }
    if (limitReached) break;
  }

  if (matchCount === 0) {
    return { output: "No matches found", matchCount };
  }

  const truncation = truncateHead(outputLines.join("\n"), { maxLines: Number.MAX_SAFE_INTEGER });
  const notices: string[] = [];
  if (limitReached) {
    notices.push(
      `${limit} matches limit reached. Use limit=${limit * 2} for more, or refine pattern`,
    );
  }
  if (truncation.truncated) {
    notices.push(`${formatSize(DEFAULT_MAX_BYTES)} limit reached`);
  }
  if (linesTruncated) {
    notices.push("Some lines truncated. Use recall_read to see full lines");
  }
  const output =
    notices.length > 0 ? `${truncation.content}\n\n[${notices.join(". ")}]` : truncation.content;
  return { output, matchCount };
}

function requireEntry(data: SessionNavigationData, entryId: string): SessionEntry {
  const entry = data.entryById.get(entryId);
  if (!entry) {
    throw new Error(`Entry not found: ${entryId}`);
  }
  return entry;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function getEntrySize(data: SessionNavigationData, entryId: string): number {
  const cached = data.entrySizes.get(entryId);
  if (cached !== undefined) {
    return cached;
  }

  const entry = data.entryById.get(entryId);
  if (!entry) {
    return 0;
  }

  const size = measureEntrySize(entry);
  data.entrySizes.set(entryId, size);
  return size;
}

export function findBranchesForEntry(
  data: SessionNavigationData,
  entryId: string,
): RecallSearchHitBranch[] {
  const location = data.spanByEntryId.get(entryId);
  if (location) {
    const base = data.spanBranchesByStartId.get(location.span.startsAtEntryId) ?? [];
    return data.interiorActiveBranch && data.activePathIds.has(entryId)
      ? [...base, data.interiorActiveBranch]
      : base;
  }

  const startEntry = data.entryById.get(entryId);
  if (!startEntry) {
    return [];
  }

  const result: RecallSearchHitBranch[] = [];
  const stack: SessionEntry[] = [startEntry];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    const currentSpan = data.spanByEntryId.get(current.id);
    if (currentSpan) {
      const spanBranches = data.spanBranchesByStartId.get(currentSpan.span.startsAtEntryId);
      if (spanBranches) result.push(...spanBranches);
      continue;
    }

    const children = data.childrenByParent.get(current.id) ?? [];
    if (children.length === 0) {
      const leafBranch = data.hitBranchByLeafId.get(current.id);
      if (leafBranch) result.push(leafBranch);
      continue;
    }

    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }

  if (data.interiorActiveBranch && data.activePathIds.has(entryId)) {
    result.push(data.interiorActiveBranch);
  }

  return result;
}

export function findSpanForEntry(
  data: SessionNavigationData,
  entryId: string,
): RecallSearchHitSpan | undefined {
  const location = data.spanByEntryId.get(entryId);
  if (!location) {
    return undefined;
  }

  const entryIndexInSpan = location.entryIndex - location.startIndex;
  const entryCount = location.endIndex - location.startIndex + 1;
  return {
    startsAtEntryId: location.span.startsAtEntryId,
    endsAtEntryId: location.span.endsAtEntryId,
    isActive: location.span.isActive,
    entriesBefore: entryIndexInSpan,
    entriesAfter: entryCount - entryIndexInSpan - 1,
  };
}

function hasEntryId(entry: SessionEntry): boolean {
  return typeof entry.id === "string" && entry.id.length > 0;
}

function groupChildrenByParent(entries: SessionEntry[]): Map<string | null, SessionEntry[]> {
  const groups = new Map<string | null, SessionEntry[]>();
  for (const entry of entries) {
    const parentId = entry.parentId ?? null;
    const group = groups.get(parentId) ?? [];
    group.push(entry);
    groups.set(parentId, group);
  }

  for (const group of groups.values()) {
    group.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  return groups;
}

function getLeafIds(
  entries: SessionEntry[],
  childrenByParent: Map<string | null, SessionEntry[]>,
  activeLeafId: string | undefined,
): string[] {
  const childParentIds = new Set(
    [...childrenByParent.keys()].filter((id): id is string => id !== null),
  );
  const leafIds = entries.filter((entry) => !childParentIds.has(entry.id)).map((entry) => entry.id);

  if (activeLeafId && !leafIds.includes(activeLeafId)) {
    leafIds.push(activeLeafId);
  }

  return leafIds;
}

function indexEntryTree(childrenByParent: Map<string | null, SessionEntry[]>): {
  depthById: Map<string, number>;
  postOrder: SessionEntry[];
} {
  const depthById = new Map<string, number>();
  const postOrder: SessionEntry[] = [];
  const stack: Array<{ entry: SessionEntry; depth: number; expanded: boolean }> = [];
  const roots = childrenByParent.get(null) ?? [];

  for (let i = roots.length - 1; i >= 0; i--) {
    const root = roots[i];
    if (root) stack.push({ entry: root, depth: 0, expanded: false });
  }

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) continue;

    if (frame.expanded) {
      postOrder.push(frame.entry);
      continue;
    }

    depthById.set(frame.entry.id, frame.depth);
    stack.push({ entry: frame.entry, depth: frame.depth, expanded: true });

    const children = childrenByParent.get(frame.entry.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child) stack.push({ entry: child, depth: frame.depth + 1, expanded: false });
    }
  }

  return { depthById, postOrder };
}

function countSubtreeLeaves(
  postOrder: SessionEntry[],
  childrenByParent: Map<string | null, SessionEntry[]>,
  leafIdSet: Set<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of postOrder) {
    let count = leafIdSet.has(entry.id) ? 1 : 0;
    for (const child of childrenByParent.get(entry.id) ?? []) {
      count += counts.get(child.id) ?? 0;
    }
    counts.set(entry.id, count);
  }
  return counts;
}

function buildBranch(
  leafId: string,
  activeLeafId: string | undefined,
  entryById: Map<string, SessionEntry>,
  depthById: Map<string, number>,
  subtreeLeafCount: Map<string, number>,
): SessionBranch {
  const leaf = entryById.get(leafId);
  if (!leaf) {
    return {
      leafId,
      startsAtEntryId: leafId,
      label: "empty branch",
      lastActivityAt: "",
      entryCount: 0,
      isActive: leafId === activeLeafId,
    };
  }

  const depth = depthById.get(leafId);
  const onlyThisLeaf = subtreeLeafCount.get(leafId) === 1;
  let current: SessionEntry | undefined = leaf;
  let startsAt: SessionEntry = leaf;
  let firstUserMessage: SessionMessageEntry | undefined;
  let walked = 0;

  while (current) {
    walked += 1;
    startsAt = current;
    if (isNonEmptyUserMessage(current)) {
      firstUserMessage = current;
    }

    const parent: SessionEntry | undefined = current.parentId
      ? entryById.get(current.parentId)
      : undefined;
    if (!parent || (onlyThisLeaf && subtreeLeafCount.get(parent.id) !== 1)) {
      break;
    }
    current = parent;
  }

  const entryCount = depth !== undefined ? depth + 1 : walked;
  const label =
    firstUserMessage && "content" in firstUserMessage.message
      ? truncateInline(contentToText(firstUserMessage.message.content), 80)
      : `${leaf.type} ${leaf.id}`;

  return {
    leafId,
    startsAtEntryId: startsAt.id,
    label,
    lastActivityAt: leaf.timestamp,
    entryCount,
    isActive: leafId === activeLeafId,
  };
}

function buildSpanBranchesByStartId(
  spans: ConversationSpan[],
  hitBranchByLeafId: Map<string, RecallSearchHitBranch>,
): Map<string, RecallSearchHitBranch[]> {
  // Spans are in DFS pre-order, so reverse iteration visits child spans before parents.
  const result = new Map<string, RecallSearchHitBranch[]>();
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i];
    if (!span) continue;

    const spanBranches: RecallSearchHitBranch[] = [];
    if (span.branchesTo.length === 0) {
      const leafBranch = hitBranchByLeafId.get(span.endsAtEntryId);
      if (leafBranch) spanBranches.push(leafBranch);
    } else {
      for (const childStartId of span.branchesTo) {
        const childBranches = result.get(childStartId);
        if (childBranches) spanBranches.push(...childBranches);
      }
    }
    result.set(span.startsAtEntryId, spanBranches);
  }
  return result;
}

function buildConversationSpans(
  childrenByParent: Map<string | null, SessionEntry[]>,
  activePathIds: Set<string>,
  depthById: Map<string, number>,
): {
  spans: ConversationSpan[];
  spanByEntryId: Map<string, EntrySpanLocation>;
} {
  const spans: ConversationSpan[] = [];
  const spanByEntryId = new Map<string, EntrySpanLocation>();
  const stack: SessionEntry[] = [];
  const rootStarts = getConversationRootStarts(childrenByParent.get(null) ?? [], childrenByParent);

  for (let i = rootStarts.length - 1; i >= 0; i--) {
    const start = rootStarts[i];
    if (start) stack.push(start);
  }

  while (stack.length > 0) {
    const startEntry = stack.pop();
    if (!startEntry) continue;

    const entries = collectSpanEntries(startEntry, childrenByParent);
    const endEntry = entries[entries.length - 1] ?? startEntry;
    const branchesTo = getSpanBranchesTo(endEntry, childrenByParent);
    const firstUser = findFirstUserMessage(entries);
    const span: ConversationSpan = {
      startsAtEntryId: startEntry.id,
      endsAtEntryId: endEntry.id,
      branchesTo: branchesTo.map((entry) => entry.id),
      isActive: entries.some((entry) => activePathIds.has(entry.id)),
      firstUserPreview:
        firstUser && "content" in firstUser.message
          ? truncateInline(contentToText(firstUser.message.content), MAX_SPAN_USER_PREVIEW_CHARS)
          : undefined,
      entryCount: entries.length,
      lastActivityAt: endEntry.timestamp,
      branchSummary:
        startEntry.type === "branch_summary"
          ? { entryId: startEntry.id, size: String(startEntry.summary ?? "").length }
          : undefined,
      compaction:
        startEntry.type === "compaction"
          ? { entryId: startEntry.id, size: String(startEntry.summary ?? "").length }
          : undefined,
    };
    spans.push(span);

    const startIndex = depthById.get(startEntry.id) ?? 0;
    const endIndex = startIndex + entries.length - 1;
    for (let offset = 0; offset < entries.length; offset++) {
      const entry = entries[offset];
      if (!entry) continue;
      spanByEntryId.set(entry.id, {
        span,
        startIndex,
        endIndex,
        entryIndex: startIndex + offset,
      });
    }

    for (let i = branchesTo.length - 1; i >= 0; i--) {
      const nextStart = branchesTo[i];
      if (nextStart) stack.push(nextStart);
    }
  }

  return { spans, spanByEntryId };
}

function getConversationRootStarts(
  roots: SessionEntry[],
  childrenByParent: Map<string | null, SessionEntry[]>,
): SessionEntry[] {
  const starts: SessionEntry[] = [];
  const stack: SessionEntry[] = [];

  for (let i = roots.length - 1; i >= 0; i--) {
    const root = roots[i];
    if (root) stack.push(root);
  }

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    if (isConversationEntry(current)) {
      starts.push(current);
      continue;
    }

    const children = childrenByParent.get(current.id) ?? [];
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (child) stack.push(child);
    }
  }

  return starts;
}

function isConversationEntry(entry: SessionEntry): boolean {
  return (
    entry.type === "message" ||
    entry.type === "custom_message" ||
    entry.type === "branch_summary" ||
    entry.type === "compaction"
  );
}

function collectSpanEntries(
  startEntry: SessionEntry,
  childrenByParent: Map<string | null, SessionEntry[]>,
): SessionEntry[] {
  const entries = [startEntry];
  let current = startEntry;

  while (true) {
    const children = childrenByParent.get(current.id) ?? [];
    if (children.length !== 1) {
      return entries;
    }

    const child = children[0];
    if (!child || isSpanStart(child)) {
      return entries;
    }

    entries.push(child);
    current = child;
  }
}

function getSpanBranchesTo(
  endEntry: SessionEntry,
  childrenByParent: Map<string | null, SessionEntry[]>,
): SessionEntry[] {
  const children = childrenByParent.get(endEntry.id) ?? [];
  if (children.length !== 1) {
    return children;
  }

  const onlyChild = children[0];
  return onlyChild && isSpanStart(onlyChild) ? [onlyChild] : [];
}

function isSpanStart(entry: SessionEntry): boolean {
  return entry.type === "branch_summary" || entry.type === "compaction";
}

function resolveToEntryId(
  data: SessionNavigationData,
  anchor: SessionEntry,
  toEntryId: string | undefined,
): string {
  if (toEntryId) {
    if (!data.entryById.has(toEntryId)) {
      throw new Error(`Entry not found for to: ${toEntryId}`);
    }
    return toEntryId;
  }

  const containingSpan = data.spanByEntryId.get(anchor.id)?.span;
  if (containingSpan) {
    return containingSpan.endsAtEntryId;
  }

  const containingBranches = findBranchesForEntry(data, anchor.id);
  const activeBranch = containingBranches.find((branch) => branch.isActive);
  return activeBranch?.branchLeafId ?? containingBranches[0]?.branchLeafId ?? anchor.id;
}

interface ReadRange {
  startIndex: number;
  endIndex: number;
}

function resolveReadRange(params: {
  anchorIndex: number;
  toIndex: number;
  before?: number | undefined;
  after?: number | undefined;
}): ReadRange {
  if (params.before === undefined && params.after === undefined) {
    return {
      startIndex: params.anchorIndex,
      endIndex: params.toIndex,
    };
  }

  const before = normalizeContextCount(params.before);
  const after = normalizeContextCount(params.after);
  return {
    startIndex: Math.max(0, params.anchorIndex - before),
    endIndex: Math.max(params.anchorIndex, params.anchorIndex + after),
  };
}

function assertReadStaysWithinSpan(
  data: SessionNavigationData,
  anchor: SessionEntry,
  readRange: ReadRange,
  explicitToEntryId: string | undefined,
): void {
  if (explicitToEntryId) {
    return;
  }

  const location = data.spanByEntryId.get(anchor.id);
  if (!location) {
    return;
  }

  if (readRange.startIndex < location.startIndex || readRange.endIndex > location.endIndex) {
    throw new Error(
      `recall_skim context crosses span boundary from ${anchor.id}. Pass ${location.span.endsAtEntryId} or another descendant entry id as to to read across spans.`,
    );
  }
}

function getPathToEntry(entryById: Map<string, SessionEntry>, entryId: string): SessionEntry[] {
  const pathEntries: SessionEntry[] = [];
  let current = entryById.get(entryId);
  while (current) {
    pathEntries.push(current);
    current = current.parentId ? entryById.get(current.parentId) : undefined;
  }
  return pathEntries.reverse();
}

function normalizeContextCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.trunc(value)));
}

function renderSkimPage(
  data: SessionNavigationData,
  entries: SessionEntry[],
): RecallEntryContent[] {
  const renderedEntries: RecallEntryContent[] = [];
  let renderedSize = 0;

  for (const entry of entries) {
    const renderedEntry = renderSkimEntry(data, entry);
    const nextSize = renderedSize + renderedEntry.content.length;
    if (renderedEntries.length > 0 && nextSize > MAX_RECALL_SKIM_RESULT_CHARS) {
      break;
    }

    renderedEntries.push(renderedEntry);
    renderedSize = nextSize;
  }

  return renderedEntries;
}

function renderSkimEntry(data: SessionNavigationData, entry: SessionEntry): RecallEntryContent {
  const preview = renderEntryContent(entry, "preview");
  const full = renderEntryContent(entry, "full");
  data.entrySizes.set(entry.id, full.length);
  const { truncation, totalLines } = selectLines(preview, 1, undefined);
  const readHint = `Use recall_read entry_id=${entry.id} for full content.`;
  let content = truncation.content;
  if (truncation.truncated) {
    content += `\n\n[Showing lines 1-${truncation.outputLines} of ${totalLines}. ${readHint}]`;
  } else if (preview !== full) {
    content += `\n\n[Shortened preview. ${readHint}]`;
  }

  return {
    entryId: entry.id,
    type: entry.type,
    timestamp: entry.timestamp,
    size: full.length,
    content,
  };
}

function selectLines(rendered: string, offset: number, limit: number | undefined) {
  const allLines = splitEntryLines(rendered);
  const startLine = offset - 1;
  const endLine =
    limit === undefined ? allLines.length : Math.min(startLine + limit, allLines.length);
  return {
    startLine,
    endLine,
    totalLines: allLines.length,
    truncation: truncateHead(allLines.slice(startLine, endLine).join("\n")),
  };
}

// Lines are numbered the same way for recall_read and recall_grep. Pi points an over-long line
// at bash, which the reader lacks, so such lines are split into segments that each fit Pi's byte
// limit and count as lines.
function splitEntryLines(rendered: string): string[] {
  return rendered.split("\n").flatMap(splitOverlongLine);
}

// A UTF-16 code unit encodes to at most 3 UTF-8 bytes.
const MAX_LINE_SEGMENT_CHARS = Math.floor(DEFAULT_MAX_BYTES / 3);

function splitOverlongLine(line: string): string[] {
  if (Buffer.byteLength(line, "utf-8") <= DEFAULT_MAX_BYTES) {
    return [line];
  }

  const segments: string[] = [];
  let start = 0;
  while (start < line.length) {
    let end = Math.min(start + MAX_LINE_SEGMENT_CHARS, line.length);
    if (end < line.length && isHighSurrogate(line.charCodeAt(end - 1))) {
      end -= 1;
    }
    segments.push(line.slice(start, end));
    start = end;
  }
  return segments;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function findFirstUserMessage(entries: SessionEntry[]): SessionMessageEntry | undefined {
  return entries.find(isNonEmptyUserMessage);
}

function isNonEmptyUserMessage(entry: SessionEntry): entry is SessionMessageEntry {
  return (
    entry.type === "message" &&
    entry.message.role === "user" &&
    "content" in entry.message &&
    contentToText(entry.message.content).length > 0
  );
}

type EntryDetail = "preview" | "full";

function renderEntryContent(entry: SessionEntry, detail: EntryDetail): string {
  if (entry.type === "message") {
    return renderMessageEntry(entry, detail);
  }
  if (entry.type === "custom_message") {
    const label = entry.customType === HANDOFF_KICKOFF_CUSTOM_TYPE ? "Handoff kickoff" : "Custom";
    return `[${label}]: ${String(entry.content ?? "")}`;
  }
  if (entry.type === "compaction" || entry.type === "branch_summary") {
    return String(entry.summary ?? "");
  }
  if (entry.type === "session_info") {
    return String(entry.name ?? "");
  }
  return JSON.stringify(entry, null, 2);
}

function renderMessageEntry(entry: SessionMessageEntry, detail: EntryDetail): string {
  const { message } = entry;
  switch (message.role) {
    case "user": {
      const text = contentToText(message.content);
      return text ? `[User]: ${text}` : "[User]";
    }
    case "assistant":
      return renderAssistantMessage(message, detail);
    case "toolResult":
      return renderToolResultMessage(message, detail);
    case "custom":
      return `[Custom]: ${contentToText(message.content)}`;
    case "bashExecution":
      return `[Bash]: ${message.command}\n${message.output ?? ""}`;
    default:
      return `[${message.role}]`;
  }
}

function renderAssistantMessage(message: AssistantMessage, detail: EntryDetail): string {
  const content = Array.isArray(message.content) ? message.content : [];
  const textParts: string[] = [];
  let hasThinkingBlock = false;
  const thinkingParts: string[] = [];
  const toolCalls: string[] = [];

  for (const block of content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      textParts.push(block.text);
    } else if (isRecord(block) && block.type === "thinking") {
      hasThinkingBlock = true;
      if (typeof block.thinking === "string" && block.thinking.trim().length > 0) {
        thinkingParts.push(block.thinking);
      }
    } else if (isRecord(block) && block.type === "toolCall") {
      toolCalls.push(renderToolCall(block, detail));
    }
  }

  const parts: string[] = [];
  if (hasThinkingBlock) {
    parts.push(
      detail === "preview" || thinkingParts.length === 0
        ? "[Assistant thinking]: thinking…"
        : `[Assistant thinking]: ${thinkingParts.join("\n")}`,
    );
  }
  if (textParts.length > 0) {
    parts.push(`[Assistant]: ${textParts.join("\n")}`);
  }
  if (toolCalls.length > 0) {
    parts.push(`[Assistant tool calls]:\n${toolCalls.map((call) => `- ${call}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

function renderToolResultMessage(message: ToolResultMessage, detail: EntryDetail): string {
  const toolName = message.toolName ?? "unknown";
  const content = contentToText(message.content);
  if (detail === "preview" && content.length > MAX_TOOL_RESULT_PREVIEW_CHARS) {
    return [
      `[Tool result]`,
      `tool: ${toolName}`,
      `size: ${content.length}`,
      "preview:",
      truncateInline(content, MAX_TOOL_RESULT_PREVIEW_CHARS),
    ].join("\n");
  }

  return [
    `[Tool result]`,
    `tool: ${toolName}`,
    `size: ${content.length}`,
    "content:",
    content,
  ].join("\n");
}

function renderToolCall(block: Record<string, unknown>, detail: EntryDetail): string {
  const name = typeof block.name === "string" ? block.name : "unknown";
  const args = isRecord(block.arguments) ? block.arguments : {};
  const full = `${name}(${safeJsonStringify(args)})`;
  if (detail === "full" || full.length <= MAX_TOOL_CALL_ARGUMENT_PREVIEW_CHARS) {
    return full;
  }

  if (name === "edit") {
    return formatEditToolCall(args);
  }
  if (name === "write") {
    return formatWriteToolCall(args);
  }
  if (name === "bash") {
    return formatBashToolCall(args);
  }

  return `${name}(${truncateInline(safeJsonStringify(args), MAX_TOOL_CALL_ARGUMENT_PREVIEW_CHARS)})`;
}

function formatEditToolCall(args: Record<string, unknown>): string {
  const edits = Array.isArray(args.edits) ? args.edits.filter(isRecord) : [];
  const oldChars = edits.reduce((total, edit) => total + stringLength(edit.oldText), 0);
  const newChars = edits.reduce((total, edit) => total + stringLength(edit.newText), 0);
  return `edit(path=${safeJsonStringify(args.path)}, edits=${edits.length}, oldChars=${oldChars}, newChars=${newChars})`;
}

function formatWriteToolCall(args: Record<string, unknown>): string {
  return `write(path=${safeJsonStringify(args.path)}, contentChars=${stringLength(args.content)})`;
}

function formatBashToolCall(args: Record<string, unknown>): string {
  const command =
    typeof args.command === "string"
      ? truncateInline(args.command, MAX_TOOL_CALL_ARGUMENT_PREVIEW_CHARS)
      : "";
  const timeout = typeof args.timeout === "number" ? `, timeout=${args.timeout}` : "";
  return `bash(command=${safeJsonStringify(command)}${timeout})`;
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function stringLength(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

function measureEntrySize(entry: SessionEntry): number {
  return renderEntryContent(entry, "full").length;
}
