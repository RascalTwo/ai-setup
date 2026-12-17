// layout.ts — where everything on the map goes. Left of "now" x is clock time (long quiet stretches
// squeezed); right of it x is how many open tickets must come first. Pure, so it is tested.
import type { Ticket } from "./contract.ts";
import { dur } from "./eta.js";

export const ROW = 40;
export const BAR = 26;
export const NODE = 190;
const COL = NODE + 56;
const TOP = 58;
const GAP = 40;
const QUIET = 15 * 60_000;

export interface Span {
  from: number;
  to: number;
  x: number;
  w: number;
}
export interface Placed {
  t: Ticket;
  x: number;
  y: number;
  /** Where arrows leave from. */
  end: number;
  /** past: timed bars; moment: finished then, length unknown; next: not finished */
  kind: "past" | "moment" | "next";
}
export interface Layout {
  placed: Placed[];
  spans: Span[];
  /** Clock time to x, for times inside a span. */
  at: (ms: number) => number;
  nowX: number;
  lastX: number;
  lastY: number;
  width: number;
  height: number;
}

/** The stretches with any activity, joined across gaps shorter than QUIET. */
function activity(tickets: Ticket[], now: number): { from: number; to: number }[] {
  const all = tickets
    .flatMap((t) =>
      t.segments.length > 0 || t.finished === undefined
        ? t.segments
        : [{ start: t.finished, end: t.finished }],
    )
    .toSorted((a, b) => a.start - b.start);
  const out: { from: number; to: number }[] = [];
  for (const s of all) {
    const last = out.at(-1);
    if (last && s.start - last.to < QUIET) last.to = Math.max(last.to, s.end);
    else out.push({ from: s.start, to: s.end });
  }
  const last = out.at(-1);
  if (last && now - last.to < QUIET) last.to = now;
  return out;
}

/** Rough label width: the page draws them in 13px sans. */
export const textW = (s: string): number => s.length * 7.2 + 14;

export const runningLabel = (t: Ticket): string => {
  const min = Math.round(t.segments.reduce((m, v) => m + v.end - v.start, 0) / 60_000);
  return `${t.name} · ${dur(min)}`;
};

export function layout(tickets: Ticket[], now: number, room: number): Layout {
  // A ticket put back down has spent time but is still ahead.
  const timed = tickets.filter(
    (t) => t.segments.length > 0 && (t.state === "done" || t.state === "now"),
  );
  // Finished with only its end known. With no time at all it has no place here: the page lists it.
  const moments = tickets.filter((t) => t.segments.length === 0 && t.finished !== undefined);
  const start0 = (t: Ticket): number => t.segments[0]?.start ?? t.finished ?? 0;
  const next = tickets.filter((t) => t.state !== "done" && !timed.includes(t));
  const placed: Placed[] = [];
  const left = 24;

  // Next: a column per open ticket that must come first.
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const depth = (t: Ticket, seen: string[]): number =>
    Math.max(
      -1,
      ...t.dep.map((d) => {
        const b = byId.get(d);
        return !b || !next.includes(b) || seen.includes(d) ? -1 : depth(b, [...seen, d]);
      }),
    ) + 1;
  const byDepth = Map.groupBy(next, (t) => depth(t, [t.id]));
  const cols = [...byDepth.keys()].toSorted((a, b) => a - b).map((d) => byDepth.get(d) ?? []);
  // Past: scale the active minutes into the room left for them.
  const act = activity([...timed, ...moments], now);
  const active = act.reduce((m, s) => m + (s.to - s.from), 0) / 60_000;
  const pastRoom = Math.max(260, room - left - cols.length * COL - NODE - 130 - GAP * act.length);
  const px = Math.min(6, pastRoom / Math.max(active, 1));
  const spans: Span[] = [];
  let x = left;
  for (const s of act) {
    const w = Math.max(8, ((s.to - s.from) / 60_000) * px);
    spans.push({ ...s, x, w });
    x += w + GAP;
  }
  // A running ticket's label sits before its bar, so the clock starts far enough right for it.
  const raw = (ms: number): number => {
    const v = spans.find((o) => ms <= o.to);
    return v && v.to > v.from
      ? v.x + ((Math.max(ms, v.from) - v.from) / (v.to - v.from)) * v.w
      : left;
  };
  const shift = Math.max(
    0,
    ...timed
      .filter((t) => t.state === "now")
      .map((t) => textW(runningLabel(t)) * 1.1 + 12 - raw(start0(t))),
  );
  for (const v of spans) v.x += shift;
  const lastSpan = spans.at(-1);
  const at = (ms: number): number => {
    const s = spans.find((v) => ms <= v.to) ?? lastSpan;
    if (!s) return left;
    const part =
      s.to === s.from ? 0 : (Math.min(Math.max(ms, s.from), s.to) - s.from) / (s.to - s.from);
    return s.x + part * s.w;
  };

  // Each timed ticket takes the first row where its bar and label don't touch another's.
  const rows: number[] = [];
  let tail = lastSpan ? lastSpan.x + lastSpan.w : left;
  // Running work on top, where the road ahead starts.
  for (const t of [...timed, ...moments].toSorted(
    (a, b) => Number(b.state === "now") - Number(a.state === "now") || start0(a) - start0(b),
  )) {
    const from = at(start0(t));
    const end = Math.max(
      at(t.segments.at(-1)?.end ?? start0(t)),
      from + (t.segments.length > 0 ? 6 : 14),
    );
    // A running ticket's label sits above its bar, so it has the row to itself.
    const right = Math.max(end + textW(`${t.name} · 999m`), from + textW(t.name));
    const free = rows.findIndex((r) => r + 12 < from);
    const row = free === -1 ? rows.length : free;
    rows[row] = t.state === "now" ? Infinity : right;
    if (t.state !== "now") tail = Math.max(tail, right);
    placed.push({
      t,
      x: from,
      y: TOP + row * ROW,
      end,
      kind: t.segments.length > 0 ? "past" : "moment",
    });
  }
  // Now is where running bars end; a finished label may reach past it, so it keeps clear of those.
  const running = timed.some((t) => t.state === "now");
  const nowX = running && lastSpan ? lastSpan.x + lastSpan.w : tail + 12;
  const start = Math.max(nowX + 70, tail + 24);

  const rowsTall = Math.max(rows.length, ...cols.map((c) => c.length), 3);
  for (const [c, col] of cols.entries()) {
    // Near what blocks it, so arrows stay short.
    const want = (t: Ticket): number => {
      const ys = t.dep.flatMap((d) =>
        placed
          .filter((p) => p.t.id === d && (p.kind === "next" || p.t.state === "now"))
          .map((p) => p.y),
      );
      return ys.length > 0
        ? ys.reduce((a, b) => a + b, 0) / ys.length
        : TOP + ((rowsTall - 1) * ROW) / 2;
    };
    const sorted = col.toSorted((a, b) => want(a) - want(b));
    const mid = sorted.reduce((m, t) => m + want(t), 0) / sorted.length;
    // Boxes sit half a row off the bars, so a line leaving a bar passes between them.
    const row0 = Math.max(0, Math.round((mid - TOP - 18) / ROW - (sorted.length - 1) / 2));
    for (const [i, t] of sorted.entries())
      placed.push({
        t,
        x: start + c * COL,
        y: TOP + (row0 + i) * ROW + 18,
        end: start + c * COL + NODE,
        kind: "next",
      });
  }
  const lastX = start + cols.length * COL;
  const tips = placed.filter((p) => p.kind === "next" && p.end > lastX - COL);
  const lastY = tips.length > 0 ? tips.reduce((m, p) => m + p.y, 0) / tips.length : TOP;
  const height = Math.max(...placed.map((p) => p.y), TOP + 3 * ROW) + ROW;
  return { placed, spans, at, nowX, lastX, lastY, width: lastX + NODE + 20, height };
}
