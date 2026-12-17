// Every capture of every source is kept: the manifest holds a list of them per source, page and width, newest last. Pure
// rules for reading old manifests, choosing what to prune, and cutting the viewer's data down for an exported copy.
import { isExcluded, renumber } from "./commits.ts";
import { exportedParent, keyOf, parseKey } from "../template/history.ts";
import type { Rect } from "./layout.ts";
import { rows, type Heading, type Row, type Section } from "./sections.ts";

/** One capture: a source's page at a width. `run` is when the run that took it started (all its captures share it). */
export type Shot = { img: string; w: number; h: number; headings: Heading[]; boxes: Record<string, Rect | null>; at: string; run: string; from: string; commit?: CommitMeta };
/** What a capture of a git range knows of its commit. `parent` (added when the viewer's data is built) is the item to compare it with. */
export type CommitMeta = { index: number; sha: string; subject: string; parent?: string; parentIndex?: number };
export type Manifest = Record<string, Record<string, Record<string, Shot[]>>>; // source -> page -> viewport -> captures, oldest first

type Loose = Partial<Shot> & { at: string; prev?: Loose };
const RUN_GAP = 5 * 60_000; // captures of one source less than this apart were one run

/** Run ids for captures that were made before runs were recorded: those of one source close in time are one run. */
export function assignRuns(ats: string[]): string[] {
  const order = ats.map((at, i) => ({ at, i })).sort((a, b) => a.at.localeCompare(b.at));
  const out: string[] = [];
  let start = "";
  let last = 0;
  for (const { at, i } of order) {
    const t = Date.parse(at);
    if (!start || t - last > RUN_GAP) start = at;
    last = t;
    out[i] = start;
  }
  return out;
}

/**
 * The manifest as any version wrote it, in today's shape. A source's capture used to be one shot with its `prev` beside it
 * (and before pages, shots sat directly under a viewport): each becomes a list, the old previous one first.
 */
export function upgradeManifest(raw: Record<string, unknown>, firstPage: string): Manifest {
  const out: Manifest = {};
  for (const [source, v] of Object.entries(raw)) {
    const byPage = v as Record<string, unknown>;
    const first = Object.values(byPage)[0] as Record<string, unknown> | undefined;
    const legacyFlat = (Object.values(first ?? {})[0] as { img?: string } | undefined)?.img === undefined && (first as { img?: string } | undefined)?.img !== undefined;
    const pages = legacyFlat ? { [firstPage]: byPage } : byPage;
    const cells: { page: string; vp: string; shots: Loose[] }[] = [];
    for (const [page, byVp] of Object.entries(pages)) {
      for (const [vp, cell] of Object.entries(byVp as Record<string, Loose | Loose[]>)) {
        const list = Array.isArray(cell) ? cell : [...(cell.prev ? [cell.prev] : []), (({ prev: _p, ...rest }) => rest)(cell)];
        cells.push({ page, vp, shots: list });
      }
    }
    const missing = cells.flatMap((c) => c.shots.filter((s) => !s.run));
    const runs = assignRuns(missing.map((s) => s.at));
    missing.forEach((s, i) => (s.run = runs[i] ?? s.at));
    for (const c of cells) ((out[source] ??= {})[c.page] ??= {})[c.vp] = (c.shots as Shot[]).toSorted((a, b) => a.at.localeCompare(b.at));
  }
  return out;
}

/** The newest capture of each source, page and width. */
export function latestShots(man: Manifest): Record<string, Record<string, Record<string, Shot>>> {
  const out: Record<string, Record<string, Record<string, Shot>>> = {};
  for (const [s, byPage] of Object.entries(man))
    for (const [p, byVp] of Object.entries(byPage)) for (const [v, list] of Object.entries(byVp)) if (list.length) ((out[s] ??= {})[p] ??= {})[v] = list[list.length - 1] as Shot;
  return out;
}

/** Which captures of a source to drop: runs started before a time, or named runs. */
export type Prune = { source: string; before?: string; runs?: string[] };

/** The manifest without the captures `rule` names, and those captures. The newest capture of each page and width stays. */
export function prune(man: Manifest, rule: Prune): { man: Manifest; removed: Shot[] } {
  const removed: Shot[] = [];
  const out: Manifest = structuredClone(man);
  for (const byVp of Object.values(out[rule.source] ?? {})) {
    for (const [vp, list] of Object.entries(byVp)) {
      const go = (s: Shot): boolean => (rule.before !== undefined && s.run < rule.before) || (rule.runs?.includes(s.run) ?? false);
      const newest = list[list.length - 1];
      const kept = list.filter((s) => !go(s) || s === newest);
      removed.push(...list.filter((s) => !kept.includes(s)));
      byVp[vp] = kept;
    }
  }
  return { man: out, removed };
}

/**
 * The manifest as the viewer sees it: a range's `exclude`d commits left out (a commit the merge request doesn't have), and the
 * rest numbered without them, so #N is the merge request's Nth commit. `exclude` is each range source's list.
 */
export function excludeCommits(man: Manifest, exclude: Record<string, string[] | undefined>): Manifest {
  const out: Manifest = {};
  for (const [source, byPage] of Object.entries(man)) {
    const names = exclude[source] ?? [];
    const all = Object.values(byPage).flatMap((byVp) => Object.values(byVp).flat());
    const gone = all.flatMap((s) => (s.commit && isExcluded(s.commit, names) ? [s.commit.index] : []));
    for (const [page, byVp] of Object.entries(byPage))
      for (const [vp, list] of Object.entries(byVp))
        ((out[source] ??= {})[page] ??= {})[vp] = list
          .filter((s) => !(s.commit && isExcluded(s.commit, names)))
          .map((s) => (s.commit && gone.length ? { ...s, commit: { ...s.commit, index: renumber(s.commit.index, gone) } } : s));
  }
  return out;
}

// ---- the viewer's data, cut down for an exported copy

type Out = { img: string; w: number; h: number; from: string; at: string; run: string; commit?: CommitMeta; label?: string }; // label: what to call it, for the parent image of an exported commit
export type ViewData = {
  pages: string[];
  sources: string[];
  viewports: string[];
  shots: Record<string, Record<string, Record<string, Out>>>; // item key -> page -> viewport
  sections: Record<string, Record<string, Record<string, Section[]>>>;
  rows: Record<string, Record<string, Row[]>>; // page -> viewport
  runs: Record<string, string[]>; // source -> its runs, oldest first
  [k: string]: unknown;
};
export type Subset = { pages?: string[]; viewports?: string[]; keys?: string[]; history?: boolean };

/** `runs` for a set of items. */
export function runsOf(shots: ViewData["shots"]): Record<string, string[]> {
  const sets: Record<string, Set<string>> = {};
  for (const key of Object.keys(shots)) {
    const { source, run } = parseKey(key);
    (sets[source] ??= new Set()).add(run);
  }
  return Object.fromEntries(Object.entries(sets).map(([s, r]) => [s, [...r].sort()]));
}

/**
 * The data for a copy that holds less: only the chosen pages and widths, and at each one the newest capture of every source
 * plus the ticked `keys` (every capture with `history`). Sections and rows follow the captures that stay.
 */
export function subsetData<T extends ViewData>(data: T, want: Subset = {}): T {
  const pages = data.pages.filter((p) => !want.pages || want.pages.includes(p));
  const viewports = data.viewports.filter((v) => !want.viewports || want.viewports.includes(v));
  const keep = (key: string, newest: Record<string, string>): boolean => want.history === true || key === newest[parseKey(key).source] || (want.keys?.includes(key) ?? false);
  const shots: ViewData["shots"] = {};
  const sections: ViewData["sections"] = {};
  const rowsBy: ViewData["rows"] = {};
  for (const page of pages) {
    for (const vp of viewports) {
      const newest: Record<string, string> = {};
      for (const key of Object.keys(data.shots)) {
        if (!data.shots[key]?.[page]?.[vp]) continue;
        const { source, run } = parseKey(key);
        if (!newest[source] || run > parseKey(newest[source]).run) newest[source] = key;
      }
      const kept = Object.keys(data.shots).filter((k) => data.shots[k]?.[page]?.[vp] && keep(k, newest));
      for (const k of kept) {
        (((shots[k] ??= {})[page] ??= {})[vp] = data.shots[k]?.[page]?.[vp] as Out);
        (((sections[k] ??= {})[page] ??= {})[vp] = data.sections[k]?.[page]?.[vp] ?? []);
      }
      (rowsBy[page] ??= {})[vp] = rows(kept.map((k) => data.sections[k]?.[page]?.[vp] ?? []));
    }
  }
  return { ...data, pages, viewports, shots, sections, rows: rowsBy, runs: runsOf(shots), sources: data.sources.filter((s) => Object.keys(shots).some((k) => parseKey(k).source === s)) };
}

/** The image files a subset needs. */
export const imagesOf = (data: Pick<ViewData, "shots">): string[] => [...new Set(Object.values(data.shots).flatMap((byPage) => Object.values(byPage).flatMap((byVp) => Object.values(byVp).map((s) => s.img))))].filter(Boolean);

export { keyOf, parseKey };

// ---- commit ranges in an export

/**
 * The commits captured at a page and width, one per commit message (the newest capture of each: a rebuilt branch has the same
 * messages at other places and SHAs, and its newer capture stands for them), in range order, with the item to compare each with.
 */
export function commitItems(data: Pick<ViewData, "shots">, page: string, vp: string): { index: number; key: string; parent: string | null }[] {
  const best = new Map<string, { index: number; key: string; run: string; parent: string | null }>();
  for (const [key, byPage] of Object.entries(data.shots)) {
    const c = byPage[page]?.[vp]?.commit;
    if (!c) continue;
    const run = parseKey(key).run;
    if (!best.has(c.subject) || run > (best.get(c.subject)?.run ?? "")) best.set(c.subject, { index: c.index, key, run, parent: c.parent ?? null });
  }
  return [...best.values()].map((b) => ({ index: b.index, key: b.key, parent: b.parent })).toSorted((a, b) => a.index - b.index);
}

/** The commits an export keeps at a width: all of them where it keeps history, else only the endpoints, the base and the last. */
export const exportedCommits = <T extends { index: number }>(items: T[], history: boolean): T[] => (history ? items : items.filter((c) => c.index === 0 || c === items.at(-1)));

/** The boxes (x, y, w, h) of the named parts in one capture's sections: what stays visible when an image keeps only those parts. */
export function boxesOf(sections: Section[], keys: string[], size: { w: number; h: number }): Rect[] {
  return sections
    .filter((s) => keys.includes(s.key))
    .map((s) => {
      const x = Math.max(0, s.x ?? 0);
      const w = Math.min(size.w - x, s.w ?? size.w);
      return [x, Math.max(0, s.top), Math.max(0, w), Math.max(0, Math.min(size.h - s.top, s.height))] as Rect;
    })
    .filter((r) => r[2] > 0 && r[3] > 0);
}

/**
 * What stays visible of one commit's image in a commit export: the parts it changed, except the range's base and last commit
 * ("before" and "proposed"), which stay whole because the overview sets them beside the design.
 */
export function exportBoxes(items: { index: number; key: string }[], key: string, sections: Section[], keys: string[], size: { w: number; h: number }): Rect[] {
  const whole = items.find((c) => c.index === 0)?.key === key || items.at(-1)?.key === key;
  return whole ? [[0, 0, size.w, size.h]] : boxesOf(sections, keys, size);
}

/** The key a commit's parent gets in an export, where it is its own image (masked to the same parts as the commit). */
export { exportedParent };
