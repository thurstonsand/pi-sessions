import { afterEach, beforeEach, expect, it } from "vitest";
import type { Batch } from "../contract.ts";
import { append, cursor, openMemory, remove, search, transcript } from "../index.ts";

let db: ReturnType<typeof openMemory>;
beforeEach(() => {
  db = openMemory(":memory:");
});
afterEach(() => db.close());

const batch: Batch = {
  conversation: "1" as Batch["conversation"],
  after: 0,
  through: 7,
  cwd: "/remote/gateway/src",
  repo: "/remote/gateway",
  entries: [
    {
      id: 4,
      role: "assistant",
      timestamp: 1700000000000,
      text: "Juniper drain timeout",
      files: [
        { path: "a.ts", op: "read" },
        { path: "b.ts", op: "changed" },
      ],
    },
  ],
};

it("ranks phrase, path and repository matches across the whole Pi", () => {
  append(db, "public", "Earlier", batch);
  append(db, "private", "Later", {
    ...batch,
    entries: batch.entries.map((e) => ({ ...e, timestamp: 1710000000000 })),
  });
  const params = {
    query: '"drain timeout" -cancelled',
    files: { changed: ["src/b.ts"] },
    repo: "gateway",
    limit: 1,
    sort: "modified_desc" as const,
  };
  expect(search(db, "caller", params).results.map((r) => r.session_name)).toEqual(["Later"]);
  expect(search(db, "caller", { files: { changed: ["a.ts"] } })).toEqual({
    results: [],
  });
  expect(search(db, "caller", { files: { touched: ["a.ts"] } }).results).toHaveLength(2);
});

it("resumes after unsearchable entries and drops stale history on a branch switch or removal", () => {
  append(db, "old", "Old", batch);
  expect(cursor(db, "old", "1", 10)).toBe(7);
  expect(cursor(db, "old", "2", 10)).toBe(0);
  expect(search(db, "caller", { query: "Juniper" })).toEqual({ results: [] });
  append(db, "old", "Restored", batch);
  expect(transcript(db, "old", "timeout").files).toEqual(["a.ts", "b.ts"]);
  remove(db, "old");
  expect(() => transcript(db, "old", "timeout")).toThrow("Session unavailable");
});

it("lets an unrelated session find same-named helpers with independent cursors", () => {
  append(db, "parent", "Planning", batch);
  for (const id of ["2", "3"]) {
    append(db, "parent", "Planning", {
      ...batch,
      conversation: id as Batch["conversation"],
      subagent: { name: "review", main: batch.conversation },
      entries: batch.entries.map((entry) => ({ ...entry, text: `Review ${id}` })),
    });
  }
  const ids = ["parent", "parent:2", "parent:3"];
  expect(
    search(db, "caller", {})
      .results.map((hit) => hit.session_id)
      .sort(),
  ).toEqual(ids);
  const hits = search(db, "parent", { kind: "subagent" }).results;
  expect(hits.map((hit) => hit.session_id).sort()).toEqual(ids.slice(1));
  for (const hit of hits) {
    expect(hit).toMatchObject({
      parent_session_id: "parent",
      session_origin: "subagent",
      session_name: "review",
      relation: "child",
    });
  }
  expect(search(db, "parent", { kind: "user" }).results.map((hit) => hit.session_id)).toEqual([
    "parent",
  ]);
  expect(cursor(db, "parent", "4", 9)).toBe(0);
  expect(cursor(db, "parent:2", "2", 9)).toBe(7);
  expect(transcript(db, "parent:2", "Review").text).not.toContain("Review 3");
  remove(db, "parent");
  expect(search(db, "caller", {}).results).toEqual([]);
});

it("recalls evidence deep in an old result without including another session's matches", () => {
  append(db, "other", "Hidden", batch);
  append(db, "target", "Target", {
    ...batch,
    entries: [
      {
        id: 1,
        timestamp: 1700000000000,
        role: "toolResult",
        text: `${"noise ".repeat(12000)}Juniper chose 37 seconds`,
        files: [],
      },
    ],
  });
  const { text } = transcript(db, "target", "Why Juniper?");
  expect(text).toContain("Juniper chose 37 seconds");
  expect(text).not.toContain("drain timeout");
});
