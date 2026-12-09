import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSessionMap,
  buildSessionNavigationData,
  findBranchesForEntry,
  findSpanForEntry,
  getEntrySize,
  loadSessionNavigationData,
  readEntriesFromEntry,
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
    const readResult = readEntriesFromEntry(data, {
      entryId: "user-1",
      toEntryId: "assistant-a",
    });

    expect(branches.map((branch) => branch.branchLeafId).sort()).toEqual([
      "assistant-a",
      "assistant-b",
    ]);
    expect(readResult.entries.map((entry) => entry.entryId)).toEqual(["user-1", "assistant-a"]);
  });

  it("preserves conversational entries in previews and truncates tool-heavy entries", () => {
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
        message: { role: "assistant", content: [{ type: "text", text: "Done" }] },
      },
    ]);

    const data = loadSessionNavigationData(sessionPath);
    const preview = readEntriesFromEntry(data, { entryId: "long-user", after: 1 });
    const full = readEntriesFromEntry(data, {
      entryId: "long-tool-result",
      after: 0,
      toolOutput: "whole",
    });
    const userPreview = preview.entries.find((entry) => entry.entryId === "long-user");
    const toolPreview = preview.entries.find((entry) => entry.entryId === "long-tool-result");

    expect(userPreview?.toolOutput).toBe("trimmed");
    expect(userPreview?.truncated).toBe(false);
    expect(toolPreview?.toolOutput).toBe("trimmed");
    expect(toolPreview?.truncated).toBe(false);
    expect(toolPreview?.content).toContain("preview:");
    expect(toolPreview?.content.length).toBeLessThan(userPreview?.content.length ?? 0);
    expect(full.entries[0]?.toolOutput).toBe("whole");
    expect(full.entries[0]?.truncated).toBe(false);
    expect(full.entries[0]?.content.length).toBeGreaterThan(toolPreview?.content.length ?? 0);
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
    const map = buildSessionMap(data);

    expect(data.branches.find((branch) => branch.leafId === "branch-a-leaf")?.label).toBe(
      "Branch A starts here",
    );
    expect(data.branches.find((branch) => branch.leafId === "branch-b-leaf")?.label).toBe(
      "Branch B starts here",
    );
    expect(map).toContain("### Conversation Spans");
    expect(map).toContain("#### Span (root-user, shared-assistant) (on_active_branch)");
    expect(map).toContain("- branches_to: branch-a-user | branch-summary");
    expect(map).toContain("#### Span (branch-a-user, branch-a-leaf)");
    expect(map).toContain("#### Span (branch-summary, branch-b-user) (on_active_branch)");
    expect(map).toContain("- branches_to: branch-b-compaction");
    expect(map).toContain("- branch_summary:");
    expect(map).toContain("  entry: branch-summary");
    expect(map).toContain("    Abandoned branch A and started branch B.");
    expect(map).toContain("#### Span (branch-b-compaction, branch-b-leaf) (on_active_branch)");
    expect(map).toContain("- compaction:");
    expect(map).toContain("  entry: branch-b-compaction");
    expect(map).toContain("    Compacted branch B context.");
    expect(map).not.toContain("entryId | type | timestamp | size | branch");

    expect(
      readEntriesFromEntry(data, {
        entryId: "branch-summary",
        toEntryId: "branch-b-user",
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-summary", "branch-b-user"]);
    expect(
      readEntriesFromEntry(data, {
        entryId: "branch-summary",
        after: 1,
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-summary", "branch-b-user"]);
    expect(
      readEntriesFromEntry(data, {
        entryId: "branch-a-user",
        after: 1,
      }).entries.map((entry) => entry.entryId),
    ).toEqual(["branch-a-user", "branch-a-leaf"]);
    expect(() => readEntriesFromEntry(data, { entryId: "branch-summary" })).toThrow(
      "requires to, before, or after",
    );
    expect(() => readEntriesFromEntry(data, { entryId: "branch-summary", after: 2 })).toThrow(
      "crosses span boundary",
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
    expect(() => readEntriesFromEntry(data, { entryId: "user-1", before: 1 })).toThrow(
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
    expect(readEntriesFromEntry(data, { entryId: "root-user", after: 0 }).entries[0]?.content).toBe(
      "[User]: Deep root",
    );
  });
});
