#!/usr/bin/env node
// queue.ts — the improvement queue: dream, ai-setup-audit and upgrade-ai-setup append to it; the weekly review reads its top 5.
// Contract: ../reference/queue.md.
//
//   node queue.ts add '<item json>'           append an item (or refresh one: same key, newer counts)
//   node queue.ts set <key> field=value …     append a change to an item (status=yes, branch=…, verdict=…)
//   node queue.ts top [n]                     the n items the weekly review shows (default 5), as JSON lines
//   node queue.ts show <key>                  one item, folded
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type Level = "habit" | "rules" | "skills" | "tools" | "memory" | "unfiled";
export type Item = {
  key: string;
  title: string;
  kind: "add" | "remove" | "habit" | "take-out" | "name-level";
  level: Level;
  source: string;
  sessions: number;
  days: number;
  status: string;
  at: string;
  [field: string]: unknown;
};

// The per-level recurrence gate and how much a problem at that level costs (decided 2026-12-12, docs/adr).
export const GATE: Record<Level, { sessions: number; days: number; weight: number }> = {
  habit: { sessions: 5, days: 3, weight: 3 },
  unfiled: { sessions: 5, days: 3, weight: 2 },
  rules: { sessions: 3, days: 2, weight: 3 },
  skills: { sessions: 2, days: 1, weight: 1.5 },
  tools: { sessions: 2, days: 1, weight: 1.5 },
  memory: { sessions: 1, days: 1, weight: 1 },
};
const FIRST = new Set(["remove", "take-out"]); // removals come before additions in the review
const REQUIRED = ["key", "title", "kind", "level", "source", "sessions", "days"] as const;

export const QUEUE = process.env["IMPROVE_QUEUE"] ?? path.join(process.env["HOME"] ?? "", ".agents/state/upgrade-ai-setup/queue.jsonl");

export function fold(lines: string[]): Map<string, Item> {
  const items = new Map<string, Item>();
  for (const line of lines) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as Partial<Item> & { key: string; op?: string };
    const had = items.get(e.key);
    const { op, ...fields } = e;
    // A feeder re-adding a problem refreshes its counts but never reopens a decision.
    if (op === "add" && had && had.status !== "open") delete fields.status;
    items.set(e.key, { ...had, ...fields } as Item);
  }
  return items;
}

// Only problems mined from sessions recur; news and audit findings stand on their own evidence.
export const passesGate = (i: Item): boolean =>
  i.source !== "dream" || (i.sessions >= GATE[i.level].sessions && i.days >= GATE[i.level].days);
export const rank = (i: Item): number => i.sessions * GATE[i.level].weight;

// Removals first; then the sources take turns, each in rank order, so news never starves behind session counts.
export function top(items: Iterable<Item>, n: number): Item[] {
  const open = [...items].filter((i) => i.status === "open" && passesGate(i)).sort((a, b) => rank(b) - rank(a));
  const picked = open.filter((i) => FIRST.has(i.kind));
  const bySource = Map.groupBy(open.filter((i) => !FIRST.has(i.kind)), (i) => i.source);
  while (picked.length < n && [...bySource.values()].some((q) => q.length))
    for (const q of bySource.values()) if (q.length && picked.length < n) picked.push(q.shift() as Item);
  return picked.slice(0, n);
}

export function validate(item: Record<string, unknown>): string[] {
  const errors = REQUIRED.filter((f) => item[f] === undefined || item[f] === "").map((f) => `missing ${f}`);
  if (item["level"] !== undefined && !(String(item["level"]) in GATE)) errors.push(`unknown level ${String(item["level"])}`);
  return errors;
}

const read = (): string[] => (existsSync(QUEUE) ? readFileSync(QUEUE, "utf8").split("\n") : []);
const append = (e: Record<string, unknown>): void => {
  mkdirSync(path.dirname(QUEUE), { recursive: true });
  appendFileSync(QUEUE, `${JSON.stringify({ ...e, at: new Date().toISOString() })}\n`);
};

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  const die = (msg: string): never => {
    console.error(msg);
    process.exit(1);
  };
  if (cmd === "add") {
    const item = JSON.parse(args[0] ?? die("usage: queue.ts add '<json>'")) as Record<string, unknown>;
    const errors = validate(item);
    if (errors.length) die(errors.join("; "));
    append({ status: "open", ...item, op: "add" });
  } else if (cmd === "set") {
    const [key, ...pairs] = args;
    if (!key || !pairs.length) die("usage: queue.ts set <key> field=value …");
    if (!fold(read()).has(key ?? "")) die(`no item ${key}`);
    append({ key, ...Object.fromEntries(pairs.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)])) });
  } else if (cmd === "top") {
    for (const i of top(fold(read()).values(), Number(args[0] ?? 5))) console.log(JSON.stringify(i));
  } else if (cmd === "show") {
    console.log(JSON.stringify(fold(read()).get(args[0] ?? "") ?? die(`no item ${args[0]}`), null, 2));
  } else die("usage: queue.ts add|set|top|show …");
}
