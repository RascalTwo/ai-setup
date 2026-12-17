// queue.test.ts — the queue's promises: decisions stick, the gate holds, removals come first. Run: node --test queue.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fold, top, validate, type Item } from "./queue.ts";

const item = (over: Partial<Item>): string =>
  JSON.stringify({ op: "add", status: "open", title: "t", kind: "add", level: "skills", source: "dream", sessions: 2, days: 1, at: "", ...over });

test("a feeder re-adding a decided problem refreshes counts but keeps the decision", () => {
  const items = fold([item({ key: "a" }), JSON.stringify({ key: "a", status: "no" }), item({ key: "a", sessions: 9 })]);
  assert.equal(items.get("a")?.status, "no");
  assert.equal(items.get("a")?.sessions, 9);
});

test("an open problem re-added stays open with the newer counts", () => {
  assert.equal(fold([item({ key: "a" }), item({ key: "a", sessions: 4 })]).get("a")?.sessions, 4);
});

test("top shows only open items past their level's gate", () => {
  const items = fold([
    item({ key: "rule-short", level: "rules", sessions: 3, days: 1 }), // 3 sessions but one day: below gate
    item({ key: "rule-ok", level: "rules", sessions: 3, days: 2 }),
    item({ key: "note", level: "memory", sessions: 1, days: 1 }),
    item({ key: "decided", sessions: 50, days: 9 }),
    JSON.stringify({ key: "decided", status: "yes" }),
  ]);
  assert.deepEqual(top(items.values(), 5).map((i) => i.key), ["rule-ok", "note"]);
});

test("removals come first, then by recurrence times level weight, capped at n", () => {
  const items = fold([
    item({ key: "big-add", level: "rules", sessions: 40, days: 9 }),
    item({ key: "small-remove", kind: "remove", level: "skills", sessions: 2, days: 1 }),
    item({ key: "mid-add", level: "skills", sessions: 10, days: 3 }),
  ]);
  assert.deepEqual(top(items.values(), 2).map((i) => i.key), ["small-remove", "big-add"]);
});

test("sources take turns after removals, and news skips the session gate", () => {
  const items = fold([
    item({ key: "d1", level: "rules", sessions: 40, days: 9 }),
    item({ key: "d2", level: "rules", sessions: 30, days: 9 }),
    item({ key: "news", source: "upgrade", level: "tools", sessions: 0, days: 0 }),
    item({ key: "rm", kind: "remove", source: "audit", level: "skills", sessions: 0, days: 0 }),
  ]);
  assert.deepEqual(top(items.values(), 3).map((i) => i.key), ["rm", "d1", "news"]);
});

test("validate names missing fields and unknown levels", () => {
  assert.deepEqual(validate({ key: "a", title: "t", kind: "add", level: "vibes", source: "dream", sessions: 1, days: 1 }), ["unknown level vibes"]);
  assert.ok(validate({}).includes("missing key"));
});
