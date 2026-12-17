import { describe, expect, it } from "vitest";
import type { Ticket } from "../template/contract.ts";
import { layout, ROW } from "../template/layout.ts";

const H = 3_600_000;
const tk = (id: string, o: Partial<Ticket> = {}): Ticket => ({ id, file: `issues/${id}.md`, name: `T${id}`, title: id, type: "build", state: "ready", who: "agent", dep: [], segments: [], body: "", ...o });
const ran = (id: string, start: number, end: number, o: Partial<Ticket> = {}) => tk(id, { state: "done", segments: [{ start, end, who: "agent" }], ...o });
const pos = (l: ReturnType<typeof layout>, id: string) => l.placed.find((p) => p.t.id === id)!;

describe("the map's layout", () => {
  it("should put past work left of now in clock order and next work right of it in dependency order", () => {
    const l = layout([ran("01", 0, H), ran("02", H, 2 * H, { state: "now" }), tk("03", { dep: ["02"] }), tk("04", { dep: ["03"] })], 2 * H, 1200);
    expect(pos(l, "01").x).toBeLessThan(pos(l, "02").x);
    expect(pos(l, "02").end).toBeCloseTo(l.nowX);
    expect(l.nowX).toBeLessThan(pos(l, "03").x);
    expect(pos(l, "03").end).toBeLessThan(pos(l, "04").x);
  });
  it("should keep a ticket that was put back down ahead of now", () => {
    const l = layout([ran("01", 0, H), ran("02", 0, H, { state: "ready" })], H, 1200);
    expect(pos(l, "02")).toMatchObject({ kind: "next" });
  });
  it("should put a ticket with only a finish time at that time", () => {
    const l = layout([ran("01", 0, H), tk("02", { state: "done", finished: H / 2 })], H, 1200);
    expect(pos(l, "02")).toMatchObject({ kind: "moment", x: l.at(H / 2) });
  });
  it("should leave room before a running bar for its label", () => {
    const l = layout([ran("01", 0, H, { state: "now", name: "A rather long name for a ticket" })], H, 600);
    expect(pos(l, "01").x).toBeGreaterThan(31 * 7);
  });
  it("should squeeze an overnight gap to a fixed width", () => {
    const l = layout([ran("01", 0, H), ran("02", 12 * H, 13 * H)], 13 * H, 1200);
    expect(l.spans).toHaveLength(2);
    expect(l.spans[1]!.x - (l.spans[0]!.x + l.spans[0]!.w)).toBe(40);
  });
  it("should place every ticket once, with none overlapping in the same row", () => {
    const l = layout([...Array.from({ length: 30 }, (_, i) => ran(`a${i}`, i * 60_000, (i + 5) * 60_000)), ...Array.from({ length: 12 }, (_, i) => tk(`b${i}`))], H, 1400);
    expect(new Set(l.placed.map((p) => p.t.id)).size).toBe(42);
    for (const a of l.placed) for (const b of l.placed)
      if (a !== b && Math.abs(a.y - b.y) < ROW - 1) expect(a.end <= b.x || b.end <= a.x).toBe(true);
  });
  it("should survive an empty map, a loop, and tickets with no known time", () => {
    expect(layout([], 0, 800).placed).toEqual([]);
    expect(layout([tk("01", { dep: ["02"] }), tk("02", { dep: ["01"] })], 0, 800).placed).toHaveLength(2);
    expect(layout([tk("01", { state: "done" }), ran("02", 0, H)], H, 800).placed).toHaveLength(1);
  });
});
