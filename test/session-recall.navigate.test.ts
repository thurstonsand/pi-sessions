import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { buildNavigationPrompt } from "../extensions/session-recall/agent.ts";
import {
  buildSessionMetadata,
  buildSessionNavigationData,
  findBranchesForEntry,
  findSpanForEntry,
  formatRecallMapResult,
  getEntrySize,
  grepEntries,
  loadSessionNavigationData,
  readEntry,
  readSessionMap,
  skimEntries,
} from "../extensions/session-recall/navigate.ts";
import { createTestFilesystem } from "./test-helpers.ts";

const testFs = createTestFilesystem("pi-sessions-recall-navigation-");

afterEach(() => {
  testFs.cleanup();
});

describe("session recall navigation", () => {
  it("reads forward on a selected branch from a shared trunk entry", () => {
    const root = testFs.createTempDir();
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      {
        type: "message",
        id: "user-1",
        parentId: null,
        timestamp: "2026-03-22T00:00:01.000Z",
        message: { role: "user", content: [{ type: "text", text: "Start" }] },
      },
      {
        type: "message",
        id: "assistant-a",
        parentId: "user-1",
        timestamp: "2026-03-22T00:00:02.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Branch A" }],
        },
      },
      {
        type: "message",
        id: "assistant-b",
        parentId: "user-1",
        timestamp: "2026-03-22T00:00:03.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Branch B" }],
        },
      },
    ]);

    const data = loadSessionNavigationData(sessionPath);
    const branches = findBranchesForEntry(data, "user-1");
    const readResult = skimEntries(data, {
      entryId: "user-1",
      toEntryId: "assistant-a",
    });

    expect(branches.map((branch) => branch.branchLeafId).sort()).toEqual([
      "assistant-a",
      "assistant-b",
    ]);
    expect(readResult.entries.map((entry) => entry.entryId)).toEqual(["user-1", "assistant-a"]);
  });

  it("skims conversation text in full and points shortened tool output at recall_read", () => {
    const root = testFs.createTempDir();
    const longText = "target body ".repeat(300);
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      {
        type: "message",
        id: "long-user",
        parentId: null,
        timestamp: "2026-03-22T00:00:01.000Z",
        message: { role: "user", content: [{ type: "text", text: longText }] },
      },
      {
        type: "message",
        id: "long-tool-result",
        parentId: "long-user",
        timestamp: "2026-03-22T00:00:02.000Z",
        message: {
          role: "toolResult",
          content: [{ type: "text", text: longText }],
          toolCallId: "call-1",
          toolName: "read",
        },
      },
      {
        type: "message",
        id: "leaf",
        parentId: "long-tool-result",
        timestamp: "2026-03-22T00:00:03.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "text", text: "Done" },
            { type: "toolCall", id: "call-2", name: "bash", arguments: { command: "ls" } },
          ],
        },
      },
    ]);

    const data = loadSessionNavigationData(sessionPath);
    const [user, tool, leaf] = skimEntries(data, { entryId: "long-user", after: 2 }).entries;
    const fullTool = readEntry(data, { entryId: "long-tool-result" });

    expect(user?.content).toBe(readEntry(data, { entryId: "long-user" }).content);
    expect(user?.content).toContain(longText.trim());
    expect(leaf?.content).toBe(
      '[Assistant]: Done\n\n[Assistant tool calls]:\n- bash({"command":"ls"})',
    );
    expect(user?.content).not.toContain("Shortened preview");
    expect(tool?.content).toContain("preview:");
    expect(tool?.content).not.toContain(longText);
    expect(tool?.content).toMatch(
      /\[Shortened preview\. Use recall_read entry_id=long-tool-result for full content\.\]$/,
    );
    expect(fullTool.content).toContain(`content:\n${longText.trim()}`);
  });

  it("reads one entry in full past Pi's read limit, at lines recall_grep finds", () => {
    const root = testFs.createTempDir();
    const singleLine = `${"a".repeat(20_000)}TAILMARK`;
    const manyLines = Array.from({ length: 3000 }, (_, index) => `line-${index + 1}`).join("\n");
    const overlongLine = `${"b".repeat(120_000)}TAILMARK`;
    const toolResult = (id: string, parentId: string | null, text: string) => ({
      type: "message",
      id,
      parentId,
      timestamp: "2026-03-22T00:00:01.000Z",
      message: {
        role: "toolResult",
        toolName: "read",
        toolCallId: id,
        isError: false,
        content: [{ type: "text", text }],
      },
    });
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      toolResult("aa", null, singleLine),
      toolResult("many", "aa", manyLines),
      toolResult("overlong", "many", overlongLine),
    ]);
    const data = loadSessionNavigationData(sessionPath);

    function readWholeEntry(entryId: string): string[] {
      const pages: string[] = [];
      let offset: number | undefined;
      do {
        const content = readEntry(data, { entryId, offset }).content;
        const next = /Use offset=(\d+) to continue\.\]$/.exec(content);
        pages.push(next ? content.slice(0, content.lastIndexOf("\n\n[")) : content);
        offset = next ? Number(next[1]) : undefined;
      } while (offset !== undefined && pages.length < 10);
      return pages;
    }

    expect(readWholeEntry("aa")).toEqual([expect.stringContaining(singleLine)]);

    const manyPages = readWholeEntry("many");
    expect(manyPages).toHaveLength(2);
    expect(manyPages.join("\n").endsWith(`content:\n${manyLines}`)).toBe(true);

    const overlongPages = readWholeEntry("overlong");
    expect(overlongPages.length).toBeGreaterThan(1);
    expect(overlongPages.join("\n").replaceAll("\n", "")).toContain(overlongLine);

    expect(readEntry(data, { entryId: "many", offset: 5, limit: 2 }).content).toBe(
      "line-1\nline-2\n\n[2998 more lines in entry. Use offset=7 to continue.]",
    );

    function readLineAt(match: string): string {
      const [, entryId, line] = /^(\w+):(\d+): /.exec(match) ?? [];
      return readEntry(data, { entryId: entryId ?? "", offset: Number(line), limit: 1 }).content;
    }
    const lineMatch = grepEntries(data, { pattern: "line-2500", literal: true }).output;
    expect(lineMatch).toBe("many:2504: line-2500");
    expect(readLineAt(lineMatch)).toBe(
      "line-2500\n\n[500 more lines in entry. Use offset=2505 to continue.]",
    );

    const [tailOutput, tailNotice] = grepEntries(data, { pattern: "TAILMARK" }).output.split(
      "\n\n",
    );
    expect(tailNotice).toBe("[Some lines truncated. Use recall_read to see full lines]");
    const tailMatches = (tailOutput ?? "").split("\n");
    expect(tailMatches.map((match) => match.split(":")[0])).toEqual(["aa", "overlong"]);
    expect(readLineAt(tailMatches[1] ?? "")).toContain("TAILMARK");

    expect(grepEntries(data, { pattern: "line-10$", entryId: "many", context: 1 }).output).toBe(
      "many-13- line-9\nmany:14: line-10\nmany-15- line-11",
    );
    expect(grepEntries(data, { pattern: "^line-", limit: 2 }).output).toBe(
      "many:5: line-1\nmany:6: line-2\n\n[2 matches limit reached. Use limit=4 for more, or refine pattern]",
    );
    expect(grepEntries(data, { pattern: "line-2999", limit: 1 }).output).toBe(
      "many:3003: line-2999",
    );
    expect(grepEntries(data, { pattern: "line-1.", literal: true }).output).toBe(
      "No matches found",
    );
  });

  it("builds a session map from conversation spans", () => {
    const root = testFs.createTempDir();
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      {
        type: "message",
        id: "root-user",
        parentId: null,
        timestamp: "2026-03-22T00:00:01.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "Root prompt" }],
        },
      },
      {
        type: "message",
        id: "shared-assistant",
        parentId: "root-user",
        timestamp: "2026-03-22T00:00:02.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Shared answer" }],
        },
      },
      {
        type: "message",
        id: "branch-a-user",
        parentId: "shared-assistant",
        timestamp: "2026-03-22T00:00:03.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "Branch A starts here" }],
        },
      },
      {
        type: "message",
        id: "branch-a-leaf",
        parentId: "branch-a-user",
        timestamp: "2026-03-22T00:00:04.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Branch A leaf" }],
        },
      },
      {
        type: "branch_summary",
        id: "branch-summary",
        parentId: "shared-assistant",
        timestamp: "2026-03-22T00:00:05.000Z",
        fromId: "shared-assistant",
        summary: "Abandoned branch A and started branch B.",
      },
      {
        type: "message",
        id: "branch-b-user",
        parentId: "branch-summary",
        timestamp: "2026-03-22T00:00:06.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "Branch B starts here" }],
        },
      },
      {
        type: "compaction",
        id: "branch-b-compaction",
        parentId: "branch-b-user",
        timestamp: "2026-03-22T00:00:07.000Z",
        firstKeptEntryId: "branch-b-user",
        tokensBefore: 1000,
        summary: "Compacted branch B context.",
      },
      {
        type: "message",
        id: "branch-b-leaf",
        parentId: "branch-b-compaction",
        timestamp: "2026-03-22T00:00:08.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Branch B leaf" }],
        },
      },
    ]);

    const data = loadSessionNavigationData(sessionPath);
    const metadata = buildSessionMetadata(data);
    const fullMap = readSessionMap(data);
    const formattedMap = formatRecallMapResult(fullMap);

    expect(data.branches.find((branch) => branch.leafId === "branch-a-leaf")?.label).toBe(
      "Branch A starts here",
    );
    expect(data.branches.find((branch) => branch.leafId === "branch-b-leaf")?.label).toBe(
      "Branch B starts here",
    );
    expect(metadata).toMatchObject({
      spanCount: 4,
      branchCount: 2,
      compactionCount: 1,
      activeLeafId: "branch-b-leaf",
      activeTailSpan: { startsAtEntryId: "branch-b-compaction", endsAtEntryId: "branch-b-leaf" },
      rootSpans: [{ startsAtEntryId: "root-user", endsAtEntryId: "shared-assistant" }],
    });
    expect(formattedMap).toContain("Showing spans 0..3 of 4:");
    expect(formattedMap).toContain(
      "- [0] (root-user, shared-assistant) [on_active_branch]; entries=2; last=2026-03-22T00:00:02.000Z; branches_to=branch-a-user | branch-summary",
    );
    expect(formattedMap).toContain("  first_user: Root prompt");
    expect(formattedMap).toContain(
      "- [1] (branch-a-user, branch-a-leaf); entries=2; last=2026-03-22T00:00:04.000Z",
    );
    expect(formattedMap).toContain(
      "- [2] (branch-summary, branch-b-user) [on_active_branch; branch_summary=branch-summary (40 chars)]; entries=2; last=2026-03-22T00:00:06.000Z; branches_to=branch-b-compaction",
    );
    expect(formattedMap).toContain(
      "- [3] (branch-b-compaction, branch-b-leaf) [on_active_branch; compaction=branch-b-compaction (27 chars)]; entries=2; last=2026-03-22T00:00:08.000Z",
    );
    expect(formattedMap).not.toContain("Abandoned branch A and started branch B.");
    expect(formattedMap).not.toContain("Compacted branch B context.");

    const activeOnly = readSessionMap(data, { activeOnly: true });
    expect(activeOnly.spans.map((span) => span.startsAtEntryId)).toEqual([
      "root-user",
      "branch-summary",
      "branch-b-compaction",
    ]);

    const paged = readSessionMap(data, { offset: 0, limit: 2 });
    expect(paged.spans.map((span) => span.startsAtEntryId)).toEqual(["root-user", "branch-a-user"]);
    expect(paged.nextOffset).toBe(2);
    expect(formatRecallMapResult(paged)).toContain("Next page: call recall_map with offset 2.");

    const tail = readSessionMap(data, { offset: -2 });
    expect(tail.spans.map((span) => span.startsAtEntryId)).toEqual([
      "branch-summary",
      "branch-b-compaction",
    ]);

    expect(
      skimEntries(data, {
        entryId: "branch-summary",
        toEntryId: "branch-b-user",
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-summary", "branch-b-user"]);
    expect(
      skimEntries(data, {
        entryId: "branch-summary",
        after: 1,
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-summary", "branch-b-user"]);
    expect(
      skimEntries(data, {
        entryId: "branch-a-user",
        after: 1,
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-a-user", "branch-a-leaf"]);
    expect(
      skimEntries(data, { entryId: "branch-summary" }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-summary", "branch-b-user"]);
    expect(() => skimEntries(data, { entryId: "branch-summary", after: 2 })).toThrow(
      "crosses span boundary",
    );
  });

  it("keeps the initial prompt bounded on a heavily compacted session while preserving map and entry access", () => {
    const root = testFs.createTempDir();
    const timestamp = "2026-03-22T00:00:00.000Z";
    const summary = "Synthetic historical compaction details. ".repeat(1500);
    const hugeUserPrompt = `Original evidence. ${"Repeated context line. ".repeat(2000)}`;
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        timestamp,
        cwd: root,
      },
      {
        type: "message",
        id: "root-user",
        parentId: null,
        timestamp,
        message: { role: "user", content: [{ type: "text", text: hugeUserPrompt }] },
      },
      ...Array.from({ length: 60 }, (_, index) => ({
        type: "compaction",
        id: `compact-${index}`,
        parentId: index === 0 ? "root-user" : `compact-${index - 1}`,
        timestamp,
        firstKeptEntryId: "root-user",
        tokensBefore: 100_000,
        summary,
      })),
    ]);

    const data = loadSessionNavigationData(sessionPath);
    const prompt = buildNavigationPrompt(data, "What was the original evidence?");

    expect(prompt.length).toBeLessThan(2_000);
    expect(prompt).toContain("span_count: 61");
    expect(prompt).toContain("compaction_count: 60");
    expect(prompt).toContain("active_tail_span: (compact-59, compact-59)");
    expect(prompt).toContain("root_spans: (root-user, root-user)");
    expect(prompt).not.toContain("Synthetic historical compaction details.");

    const page1 = readSessionMap(data, { offset: 0, limit: 40 });
    expect(page1.spans).toHaveLength(40);
    expect(page1.nextOffset).toBe(40);
    expect(page1.spans[0]?.firstUserPreview?.length).toBeLessThanOrEqual(201);
    const page2 = readSessionMap(data, { offset: 40, limit: 40 });
    expect(page2.spans).toHaveLength(21);
    expect(page2.nextOffset).toBeUndefined();
    expect(page2.spans[20]?.compaction).toEqual({
      entryId: "compact-59",
      size: summary.length,
    });

    expect(readEntry(data, { entryId: "root-user" }).content).toContain("Original evidence.");
    expect(readEntry(data, { entryId: "compact-59" }).content).toContain(
      "Synthetic historical compaction details.",
    );
  });

  it("handles pre-span metadata entries and enforces span start boundaries", () => {
    const root = testFs.createTempDir();
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      {
        type: "session_info",
        id: "info-1",
        parentId: null,
        timestamp: "2026-03-22T00:00:01.000Z",
        name: "Pre-span test",
      },
      {
        type: "message",
        id: "user-1",
        parentId: "info-1",
        timestamp: "2026-03-22T00:00:02.000Z",
        message: { role: "user", content: [{ type: "text", text: "Hello" }] },
      },
      {
        type: "message",
        id: "assistant-a",
        parentId: "user-1",
        timestamp: "2026-03-22T00:00:03.000Z",
        message: { role: "assistant", content: [{ type: "text", text: "A" }] },
      },
      {
        type: "message",
        id: "assistant-b",
        parentId: "user-1",
        timestamp: "2026-03-22T00:00:04.000Z",
        message: { role: "assistant", content: [{ type: "text", text: "B" }] },
      },
    ]);

    const data = loadSessionNavigationData(sessionPath);

    expect(
      findBranchesForEntry(data, "info-1")
        .map((branch) => branch.branchLeafId)
        .sort(),
    ).toEqual(["assistant-a", "assistant-b"]);
    expect(findSpanForEntry(data, "user-1")).toEqual({
      startsAtEntryId: "user-1",
      endsAtEntryId: "user-1",
      isActive: true,
      entriesBefore: 0,
      entriesAfter: 0,
    });
    expect(() => skimEntries(data, { entryId: "user-1", before: 1 })).toThrow(
      "crosses span boundary",
    );
    expect(getEntrySize(data, "user-1")).toBe("[User]: Hello".length);
    expect(getEntrySize(data, "missing")).toBe(0);
  });

  it("scopes an interior active leaf to entries on its root-to-active path", () => {
    const root = testFs.createTempDir();
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
        timestamp: "2026-03-22T00:00:00.000Z",
        cwd: root,
      },
      {
        type: "message",
        id: "root-user",
        parentId: null,
        timestamp: "2026-03-22T00:00:01.000Z",
        message: { role: "user", content: [{ type: "text", text: "Root prompt" }] },
      },
      {
        type: "message",
        id: "shared-assistant",
        parentId: "root-user",
        timestamp: "2026-03-22T00:00:02.000Z",
        message: { role: "assistant", content: [{ type: "text", text: "Shared" }] },
      },
      {
        type: "message",
        id: "branch-a",
        parentId: "shared-assistant",
        timestamp: "2026-03-22T00:00:03.000Z",
        message: { role: "user", content: [{ type: "text", text: "Branch A" }] },
      },
      {
        type: "message",
        id: "branch-b",
        parentId: "shared-assistant",
        timestamp: "2026-03-22T00:00:04.000Z",
        message: { role: "user", content: [{ type: "text", text: "Branch B" }] },
      },
    ]);

    const session = SessionManager.open(sessionPath);
    session.branch("shared-assistant");
    const data = buildSessionNavigationData(session, sessionPath);

    expect(
      findBranchesForEntry(data, "root-user")
        .map((branch) => branch.branchLeafId)
        .sort(),
    ).toEqual(["branch-a", "branch-b", "shared-assistant"]);
    expect(
      findBranchesForEntry(data, "shared-assistant")
        .map((branch) => branch.branchLeafId)
        .sort(),
    ).toEqual(["branch-a", "branch-b", "shared-assistant"]);
    expect(findBranchesForEntry(data, "branch-a").map((branch) => branch.branchLeafId)).toEqual([
      "branch-a",
    ]);
    expect(data.branches.find((branch) => branch.leafId === "shared-assistant")).toEqual({
      leafId: "shared-assistant",
      startsAtEntryId: "root-user",
      label: "Root prompt",
      lastActivityAt: "2026-03-22T00:00:02.000Z",
      entryCount: 2,
      isActive: true,
    });
  });

  it("navigates deeply chained spans without stack overflow", () => {
    const root = testFs.createTempDir();
    const timestamp = "2026-03-22T00:00:00.000Z";
    const spanCount = 2500;
    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", [
      {
        type: "session",
        version: 3,
        id: "ffffffff-ffff-ffff-ffff-ffffffffffff",
        timestamp,
        cwd: root,
      },
      {
        type: "message",
        id: "root-user",
        parentId: null,
        timestamp,
        message: { role: "user", content: [{ type: "text", text: "Deep root" }] },
      },
      ...Array.from({ length: spanCount }, (_, index) => ({
        type: "compaction",
        id: `compact-${index}`,
        parentId: index === 0 ? "root-user" : `compact-${index - 1}`,
        timestamp,
        firstKeptEntryId: "root-user",
        tokensBefore: 100_000,
        summary: `Summary ${index}`,
      })),
    ]);

    const data = loadSessionNavigationData(sessionPath);

    expect(data.spans).toHaveLength(spanCount + 1);
    expect(findBranchesForEntry(data, "root-user").map((branch) => branch.branchLeafId)).toEqual([
      `compact-${spanCount - 1}`,
    ]);
    expect(findSpanForEntry(data, `compact-${spanCount - 1}`)).toEqual({
      startsAtEntryId: `compact-${spanCount - 1}`,
      endsAtEntryId: `compact-${spanCount - 1}`,
      isActive: true,
      entriesBefore: 0,
      entriesAfter: 0,
    });
    expect(skimEntries(data, { entryId: "root-user", after: 0 }).entries[0]?.content).toBe(
      "[User]: Deep root",
    );
  });

  it("caps root_spans in the initial prompt and splits map pages by character budget", () => {
    const root = testFs.createTempDir();
    const timestamp = "2026-03-22T00:00:00.000Z";
    const rootCount = 12;
    const widePreview = "Long user prompt preview text ".repeat(15);
    const entries: Array<Record<string, unknown>> = [
      {
        type: "session",
        version: 3,
        id: "11111111-1111-1111-1111-111111111111",
        timestamp,
        cwd: root,
      },
    ];
    for (let i = 0; i < rootCount; i++) {
      entries.push({
        type: "message",
        id: `root-${i}`,
        parentId: null,
        timestamp,
        message: { role: "user", content: [{ type: "text", text: `${widePreview} ${i}` }] },
      });
    }
    // Add 90 spans under root-0 with full 200-char previews so 100 spans exceed the 32 KB page budget.
    let parentId = "root-0";
    for (let i = 0; i < 90; i++) {
      const compId = `comp-${i}`;
      const userId = `user-${i}`;
      entries.push({
        type: "compaction",
        id: compId,
        parentId,
        timestamp,
        firstKeptEntryId: "root-0",
        tokensBefore: 100_000,
        summary: "summary",
      });
      entries.push({
        type: "message",
        id: userId,
        parentId: compId,
        timestamp,
        message: { role: "user", content: [{ type: "text", text: `${widePreview} ${i}` }] },
      });
      parentId = userId;
    }

    const sessionPath = testFs.writeJsonlFile(root, "session.jsonl", entries);
    const data = loadSessionNavigationData(sessionPath);
    const prompt = buildNavigationPrompt(data, "Check caps");

    expect(prompt).toContain("(+2 more; use recall_map)");
    expect(prompt).not.toContain("root-10");

    const page = readSessionMap(data, { offset: 0, limit: 100 });
    expect(page.spans.length).toBeLessThan(100);
    expect(page.spans.length).toBeGreaterThan(50);
    expect(page.nextOffset).toBe(page.spans.length);
    expect(formatRecallMapResult(page).length).toBeLessThan(33 * 1024);
  });
});
