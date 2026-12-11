import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSize, parseTimeline, readLinked, readMap, segmentsOf } from "../lib/map.ts";
import { stamp } from "../lib/stamp.ts";

const NOW = Date.parse("2026-11-25T03:00:00Z");
const MAP = `Label: wayfinder:map

# Desk map: by Monday

## Destination

Two PRs.

## Not yet specified

<!-- fog -->
- How it looks.

## Out of scope

- Stickers
`;
function effort(tickets: Record<string, string>, map = MAP): string {
  const dir = mkdtempSync(path.join(tmpdir(), "wfv-"));
  mkdirSync(path.join(dir, "issues"));
  writeFileSync(path.join(dir, "map.md"), map);
  for (const [f, s] of Object.entries(tickets)) writeFileSync(path.join(dir, "issues", `${f}.md`), s);
  return dir;
}
const t = (fields: string, title = "A ticket: why?") => `${fields}\n\n# ${title}\n\n## Question\n\nBlocked by: 99 in prose\n`;
const only = (dir: string, id: string) => readMap(dir, {}, NOW).tickets.find((x) => x.id === id);

describe("reading the tickets", () => {
  it("should derive ready, blocked, now and done from Status and Blocked by", () => {
    const dir = effort({
      "01-a": t("Type: research\nStatus: resolved"),
      "02-b": t("Type: grilling\nStatus: open\nBlocked by: 01"),
      "03-c": t("Type: task\nStatus: claimed"),
      "04-d": t("Type: prototype\nBlocked by: 2, 03"),
    });
    expect(readMap(dir, {}, NOW).tickets.map((x) => x.state)).toEqual(["done", "ready", "now", "blocked"]);
    expect(only(dir, "04")?.dep).toEqual(["02", "03"]);
  });

  it("should read fields only above the first heading, whichever side of the title they are", () => {
    const dir = effort({ "01-a": "# Title: x\nType: research\nStatus: resolved\n\n## Answer\n\nStatus: claimed" });
    expect(only(dir, "01")).toMatchObject({ name: "Title", state: "done", type: "research" });
  });

  it("should read the map's destination, fog and out of scope, without its comments", () => {
    expect(readMap(effort({}), {}, NOW)).toMatchObject({
      title: "Desk map: by Monday", destination: "Two PRs.", fog: [{ text: "How it looks.", after: [] }], outOfScope: ["Stickers"],
    });
  });

  it("should say which tickets a fog item hangs on, and only from that clause", () => {
    const dir = effort({ "01-a": t("Status: resolved", "Gap check: x"), "02-b": t("Type: task", "Layout") }, MAP.replace("How it looks.", "Layout fallback: hangs on the gap check."));
    expect(readMap(dir, {}, NOW).fog[0]?.after).toEqual([{ name: "Gap check", done: true }]);
  });

  it("should report a missing blocker and a loop, and still return", () => {
    const dir = effort({
      "01-a": t("Type: task\nBlocked by: 02", "One"), "02-b": t("Type: task\nBlocked by: 01", "Two"), "03-c": t("Type: task\nBlocked by: 42", "Three"),
    });
    expect(readMap(dir, {}, NOW).problems).toEqual([
      "Three is blocked by 42, which does not exist", "These block each other in a loop: One, Two",
    ]);
  });

  it("should say who a ticket needs from its type, and whose turn it is from its timeline", () => {
    const dir = effort({
      "01-a": t("Type: build"), "02-b": t("Type: prototype"),
      "03-c": t("Type: grilling\nStatus: claimed\nTimeline: 2026-11-25T02:00:00Z you; 2026-11-25T02:30:00Z agent \"Fix draft\""),
    });
    expect(readMap(dir, {}, NOW).tickets.map((x) => x.who)).toEqual(["agent", "you", "agent"]);
  });
});

it("should name a ticket plainly, and ignore HITL in a quoted banner", () => {
  const dir = effort({ "07-a": "# 07 — Fix `x` **now**: how?\n\nType: task\n\n> HITL or AFK\n\n## Question\n", "08-b": "Type: task\n\n# B\n\n## Question\n\nHITL. Ask.\n" });
  expect(readMap(dir, {}, NOW).tickets.map((x) => [x.name, x.who])).toEqual([["Fix x now", "agent"], ["B", "you"]]);
});

it("should open a linked file only inside the effort", () => {
  const dir = effort({ "01-a": t("Type: task") });
  expect(readLinked(dir, "issues/01-a.md")).toContain("Question");
  symlinkSync("/etc/hosts", path.join(dir, "out.md"));
  expect([readLinked(dir, "../../etc/hosts"), readLinked(dir, "/etc/hosts"), readLinked(dir, "out.md"), readLinked(dir, "issues"), readLinked(dir, "no.md")]).toEqual([null, null, null, null, null]);
});

describe("time", () => {
  it("should split a ticket into turns, skip idle, and run a claimed one up to now", () => {
    const e = parseTimeline('2026-11-25T02:00:00Z agent "Draft"; 2026-11-25T02:10:00Z idle; 2026-11-25T02:50:00Z you; garbage');
    expect(segmentsOf(e, NOW, true).map((s) => [s.who, (s.end - s.start) / 60_000, s.label])).toEqual([["agent", 10, "Draft"], ["you", 10, undefined]]);
  });

  it("should not let a resolved ticket with no done stamp keep running", () => {
    expect(segmentsOf(parseTimeline("2026-11-25T02:00:00Z you"), NOW, false)[0]).toMatchObject({ start: NOW - 3_600_000, end: NOW - 3_600_000 });
  });

  it("should let a ticket's own timeline win over recovered turns", () => {
    const dir = effort({ "01-a": t("Status: resolved\nTimeline: 2026-11-25T02:00:00Z you; 2026-11-25T02:05:00Z done") });
    const got = readMap(dir, { "01": [{ at: "2026-11-25T01:00:00Z", turn: "agent" }] }, NOW).tickets[0];
    expect(got?.segments.map((s) => s.who)).toEqual(["you"]);
  });

  it("should stamp turns onto one line without touching anything else", () => {
    const before = t("Type: task\nStatus: claimed");
    const one = stamp(before, "agent", "Build; it", new Date(NOW));
    const two = stamp(one, "done", "", new Date(NOW + 60_000));
    expect(two).toContain('Timeline: 2026-11-25T03:00:00Z agent "Build, it"; 2026-11-25T03:01:00Z done\n');
    expect(two.replace(/^Timeline:.*\n/mu, "")).toBe(before);
    expect(parseTimeline(/^Timeline: (.*)$/mu.exec(two)?.[1] ?? "")).toHaveLength(2);
  });
});

describe("the ETA", () => {
  const timed = (m: number) => `Status: resolved\nTimeline: 2026-11-25T01:00:00Z agent; 2026-11-25T01:${String(m).padStart(2, "0")}:00Z done`;

  it("should read sizes", () => {
    expect([parseSize("20-60m"), parseSize("2h"), parseSize("big")]).toEqual([{ lo: 20, hi: 60 }, { lo: 120, hi: 120 }, undefined]);
  });

  it("should add the longest chain, not every ticket", () => {
    const dir = effort({
      "01-a": t("Type: build\nSize: 10-20m"), "02-b": t("Type: build\nSize: 30-40m"), "03-c": t("Type: build\nSize: 5m\nBlocked by: 01, 02"),
    }, MAP.replace("- How it looks.", ""));
    expect(readMap(dir, {}, NOW).eta).toMatchObject({ chain: { lo: 35, hi: 45 }, complete: true, why: [], agents: 3 });
  });

  it("should price an unsized ticket from two or more timed ones of its type, less the time already spent", () => {
    const dir = effort({
      "01-a": t(`Type: research\n${timed(10)}`), "02-b": t(`Type: research\n${timed(30)}`),
      "03-c": t("Type: research\nStatus: claimed\nTimeline: 2026-11-25T02:55:00Z agent"),
    });
    expect(only(dir, "03")?.left).toEqual({ lo: 5, hi: 25 });
  });

  it("should say unknown, and why, instead of guessing", () => {
    const dir = effort({ "01-a": t("Type: prototype", "Swap"), "02-b": t("Type: build\nSize: 10m\nStatus: claimed\nTimeline: 2026-11-25T02:00:00Z agent", "Api") });
    const { eta } = readMap(dir, {}, NOW);
    expect(eta.complete).toBe(false);
    expect(eta.why).toEqual(["Swap: no size, and fewer than 2 timed prototype tickets to go by", "Api: 60 min so far, past its 10 min", "1 thing not figured out yet may add work"]);
  });

  it("should not expect build tickets on a map that ends at decisions", () => {
    expect(readMap(effort({}), {}, NOW).eta.why).toContain("The build has no tickets yet");
    expect(readMap(effort({}, `Ends at: decisions\n${MAP}`), {}, NOW).eta.why).not.toContain("The build has no tickets yet");
  });
});
