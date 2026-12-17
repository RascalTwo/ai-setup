// The visual diff viewer. data.js (written by visual-diff-viz) holds the captures and their sections;
// everything here is drawn from it, and the % different is computed in the page from the screenshots' pixels.
/* oxlint-disable eslint/max-lines -- the viewer is one file loaded by one script tag; its parts that can stand alone are already split into crop, history, commits, tiles, edit and setup */
import { $$, esc, loadHash, need, saveHash } from "@viz/kit";
import { MAX_SHIFT, THRESHOLD, countDiff, diff, pctDiff } from "@viz/kit/image-diff.js";
import { dragView, isClick, panView, parseView, scaleLabel, zoomView, type Size, type View } from "@viz/kit/view-math.js";
import { CHANGED, captureCommands, commitLink, commitName, comparedWith, evidenceLine, focusOn, mostOfPage, openOn, pagesSummary, ranked, summary } from "./commits.js";
import { displayName, historyKeys, parseKey, timeLabel } from "./history.js";
import { drawOps, tiledIndex, type Tiles } from "./tiles.js";
import type { Cfg, Source } from "./setup.js";

// x, w: the column a region covers (a heading or band section spans the whole width); depth, parent: its place in the region tree.
type Section = { key: string; label: string; top: number; height: number; x?: number; w?: number; depth?: number; parent?: string | null };
type Row = { key: string; label: string; depth?: number; parent?: string | null };
// run: when the run that took it started, shared by all its captures; every capture is kept, and is an "item" `source@run`.
type Shot = { img: string; w: number; h: number; from: string; at: string; run: string; commit?: CommitMeta; label?: string };
// A capture of a git range knows its commit; `parent` is the item to compare it with (the nearest earlier commit captured).
type CommitMeta = { index: number; sha: string; subject: string; parent?: string; parentIndex?: number };
// What data.js holds: every page, and every capture as an item. An exported copy holds fewer.
type AllData = {
  name: string;
  tool?: string; // the path of compare.ts, for the command that captures a width nothing has been
  pages: string[];
  sources: string[];
  viewports: string[];
  shots: Record<string, Record<string, Record<string, Shot>>>; // item -> page -> viewport
  sections: Record<string, Record<string, Record<string, Section[]>>>;
  rows: Record<string, Record<string, Row[]>>; // page -> viewport
  notes: Record<string, string>;
  focus: string | null;
  start?: Partial<State>; // the view an exported copy opens on
  historyWidths?: string[]; // an exported commit copy: the widths that keep each commit's changes (the others keep only before and proposed)
  config?: Config; // compare.json as it was on the run that wrote this page (missing on pages made before it was added)
  configFile?: string;
};
// One page of it: what everything below draws. `sources` are the ones captured for this page; `items` every capture of them.
type Data = {
  all: AllData;
  page: string;
  sources: string[];
  items: string[]; // oldest first within each source
  viewports: string[];
  shots: Record<string, Record<string, Shot>>;
  sections: Record<string, Record<string, Section[]>>;
  rows: Record<string, Row[]>;
  notes: Record<string, string>;
  focus: string | null;
  config?: Config;
  configFile?: string;
};
// compare.json (lib/config.ts has the rules). Every source is captured once and kept. Bands and regions are edited in the file.
type Config = Cfg;
type Job = { name: string; lines: string[]; done: boolean; error: string | null };
// visual-diff-viz's API (compare.ts serve). Up: Setup edits and Recapture works. Down, or in the one-file copy: read only.
const API = "http://127.0.0.1:5190/api/";
const FIT_BYTES = 10 * 1048576; // the Export popover's size target: GitLab refuses attachments over 10 MiB, and Slack previews only up to it
type Mode = "side" | "flip" | "swipe" | "diff";
// a, b: swipe and diff's left and right. picks: the captures (items) side and flip show, in the order they were ticked;
// the History list ticks them, and each source's newest is there until unticked.
// sel: the checked sections, in any order; null means all of them, which is exactly the whole page.
type State = {
  page: string;
  a: string;
  b: string;
  picks: string[];
  mode: Mode;
  vp: string;
  sel: string[] | null;
  // The rectangle [x, y, w, h], in px of the ticked parts as stacked, that every source is cut to and magnified: crop and zoom.
  crop: View | null;
  // Commit mode: the commit (its place in the range, 0 the baseline) being compared with its parent.
  commit: number | null;
  setup: boolean;
};

declare global {
  interface Window {
    VISUAL_DIFF?: AllData;
    VISUAL_DIFF_TILES?: Tiles; // a fitted export: each screenshot rebuilt from its tiles
    VISUAL_DIFF_STATS?: Record<string, number | null>;
    VISUAL_DIFF_PAIR?: [string, string] | null; // the two captures the stats compare
    VISUAL_DIFF_NAMES?: [string, string] | null; // and what the viewer calls them
  }
}

const PAGE = "__page";
// The left bar's sections folded to their heading ("commits", "rail"), kept across visits.
const shut = new Set<string>(((): string[] => {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse is untyped; a bad value only means nothing is shut
    return JSON.parse(localStorage.getItem("visual-diff-shut") ?? "[]") as string[];
  } catch {
    return [];
  }
})());
const MODES: Mode[] = ["flip", "side", "swipe", "diff"]; // flip first: the quickest way to see what moved
// Side and flip show any number of sources; swipe and diff need exactly a left and a right.
const multi = (m: Mode): boolean => m === "side" || m === "flip";
/** The two sources the rail's bars compare: swipe and diff's left and right, or the first two ticked in side and flip. */
function pairOf(st: State): [string, string] | null {
  if (!multi(st.mode)) return [st.a, st.b];
  const [x, y] = st.picks;
  return x !== undefined && y !== undefined ? [x, y] : null;
}

// One colour per source, in data.sources order, used for its buttons, captions, swipe track and flip border.
const COLORS = ["#e3a64b", "#3fc1b0", "#b48cf2", "#6cb6ff", "#f47067", "#8ddb8c"];
// Every capture of a source is drawn in the source's colour; its name says which capture.
// The older of two captures of one source being compared (a commit's parent); the newer keeps the source's colour. Not in COLORS, so it never matches the newer.
const OLDER = "#ec6cb9";
/** A capture's colour: its source's, except that when two captures of one source are compared, the older one is told apart. */
function color(d: Data, key: string, st?: State): string {
  const own = COLORS[Math.max(0, d.all.sources.indexOf(parseKey(key).source)) % COLORS.length] ?? "#888";
  if (st && key === baseKey(d, parseKey(key).source, st.vp)) return OLDER; // a git range's base, "before", apart from "proposed"
  if (!st || st.a === st.b || parseKey(st.a).source !== parseKey(st.b).source || (key !== st.a && key !== st.b)) return own;
  const age = (k: string): [number, string] => [d.shots[k]?.[st.vp]?.commit?.index ?? -1, parseKey(k).run];
  const [ia, ra] = age(st.a);
  const [ib, rb] = age(st.b);
  const older = ia !== ib ? (ia < ib ? st.a : st.b) : ra <= rb ? st.a : st.b;
  return key === older ? OLDER : own;
}

const data = window.VISUAL_DIFF;
const pixels = new Map<string, ImageData>(); // screenshot file -> full-page pixels
const stats = new Map<string, number | null>(); // "<page>|<a>|<b>|<vp>|<key>" -> % different

/** One page of the data: the sources captured for it, and every capture of them. */
function pageData(a: AllData, page: string): Data {
  const order = (k: string): [number, string] => [a.sources.indexOf(parseKey(k).source), parseKey(k).run];
  const items = Object.keys(a.shots)
    .filter((k) => Object.keys(a.shots[k]?.[page] ?? {}).length > 0)
    .toSorted((x, y) => order(x)[0] - order(y)[0] || order(x)[1].localeCompare(order(y)[1]));
  const per = <T,>(m: Record<string, Record<string, T>>): Record<string, T> =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the empty map stands for a T whose keys are all optional
    Object.fromEntries(items.map((k) => [k, m[k]?.[page] ?? ({} as T)]));
  return {
    all: a,
    page,
    sources: a.sources.filter((s) => items.some((k) => parseKey(k).source === s)),
    items,
    viewports: a.viewports,
    shots: per(a.shots),
    sections: per(a.sections),
    rows: a.rows[page] ?? {},
    notes: a.notes,
    focus: a.focus,
    ...(a.config && { config: a.config }),
    ...(a.configFile && { configFile: a.configFile }),
  };
}

/** A git range's commits at this width (the first width with any, when none is given). */
const rangeRows = (d: Data, source: string, vp?: string): CommitRow[] =>
  commitRows(d, vp ?? d.viewports.find((v) => d.items.some((k) => d.shots[k]?.[v])) ?? "").filter((r) => r.source === source);
/** A source's newest capture at this width (or, with no width, anywhere on the page). A git range's is its last commit: the
 * branch as proposed, whatever order its commits were captured in. */
function latestKey(d: Data, source: string, vp?: string): string | undefined {
  return rangeRows(d, source, vp).at(-1)?.key ?? d.items.findLast((k) => parseKey(k).source === source && (vp === undefined || d.shots[k]?.[vp]));
}
/** A git range's base commit: the page before the branch. */
const baseKey = (d: Data, source: string, vp: string): string | undefined => rangeRows(d, source, vp).find((r) => r.index === 0)?.key;
/** The newest capture of each source at this width, with a git range's base before it: the overview (figma, before, proposed). */
const latestKeys = (d: Data, vp: string): string[] => [...new Set(d.sources.flatMap((s) => [baseKey(d, s, vp), latestKey(d, s, vp)].flatMap((k) => k ?? [])))];
/** The capture of the same source just before `key` at this width, if there is one. */
function previousKey(d: Data, key: string, vp: string): string | undefined {
  const src = parseKey(key).source;
  const mine = historyKeys(d.items, (k) => parseKey(k).source === src && d.shots[k]?.[vp] !== undefined);
  return mine[mine.indexOf(key) - 1];
}
/** The captures the pickers offer: the ticked ones, then each source's newest that isn't ticked. */
const candidates = (d: Data, st: State): string[] => [...new Set([...st.picks, ...latestKeys(d, st.vp)])];

// What a capture is called on screen: the source, or "source · time" when that source has more than one in play.
let nameOf = (key: string): string => key;
function setNames(d: Data, est: State, st: State): void {
  const shown = [...new Set([...est.picks, est.a, est.b, ...st.picks, st.a, st.b])];
  const latest = Object.fromEntries(d.sources.map((s) => [s, latestKey(d, s, est.vp)]));
  const now = new Date();
  nameOf = (key) => {
    const given = Object.values(d.shots[key] ?? {}).find((s) => s.label)?.label; // a commit's parent in an export
    if (given) return given;
    const c = commitOf(d, key);
    if (c && key === baseKey(d, parseKey(key).source, est.vp)) return "before";
    if (c && key === latest[parseKey(key).source]) return "proposed"; // the range's last commit
    return c ? commitName(c.index, c.subject) : displayName(key, shown, latest, now);
  };
}

// ---- commit mode: a source captured from a git range, commit by commit.

type CommitRow = { index: number; sha: string; subject: string; key: string; parent: string | null; source: string };
/** The commit a capture was taken at, if it is one. */
const commitOf = (d: Data, key: string): CommitMeta | undefined => Object.values(d.shots[key] ?? {}).find((s) => s.commit)?.commit;
/** The commits captured at this width, in range order, each as its newest capture (one per message). */
function commitRows(d: Data, vp: string): CommitRow[] {
  const best = new Map<string, CommitRow & { run: string }>(); // by message: a rebuilt branch has the same ones at new places
  for (const key of d.items) {
    const m = d.shots[key]?.[vp]?.commit;
    if (!m) continue;
    const run = parseKey(key).run;
    if (!best.has(m.subject) || run > (best.get(m.subject)?.run ?? "")) best.set(m.subject, { index: m.index, sha: m.sha, subject: m.subject, key, parent: m.parent ?? null, source: parseKey(key).source, run });
  }
  return [...best.values()].toSorted((a, b) => a.index - b.index);
}
/** % different per part between a commit and its parent: the part's key to its %, "__page" for the whole. Null for a commit with no parent. */
const commitStatCache = new Map<string, Record<string, number | null>>();
async function commitStats(d: Data, st: State, row: CommitRow): Promise<Record<string, number | null> | null> {
  if (!row.parent) return null;
  const id = `${d.page}|${st.vp}|${row.key}|${row.parent}`;
  const have = commitStatCache.get(id);
  if (have) return have;
  const out: Record<string, number | null> = {};
  for (const r of [{ key: PAGE }, ...(d.rows[st.vp] ?? [])]) {
    // oxlint-disable-next-line no-await-in-loop -- one part at a time, so the page stays usable
    out[r.key] = await pairPct(d, { ...st, a: row.parent, b: row.key }, r.key);
  }
  commitStatCache.set(id, out);
  return out;
}

/**
 * What to draw when the wanted captures aren't all there at this width (a design made at one width, a path only some sources
 * have): the ones that are (a source's newest stands in for an older capture that was only taken at other widths), and a
 * capture alone is set against the one before it, so a regression still shows. Returns the state to draw, and a line saying
 * what changed (null when nothing did).
 */
function effective(d: Data, st: State): { st: State; note: string | null } {
  const wanted = multi(st.mode) ? st.picks : [st.a, st.b];
  const to = (k: string): string | undefined => (d.shots[k]?.[st.vp] ? k : latestKey(d, parseKey(k).source, st.vp));
  const notCaptured = wanted.filter((k) => !d.shots[k]?.[st.vp]);
  if (notCaptured.length === 0) return { st, note: null };
  let show = [...new Set(wanted.flatMap((k) => to(k) ?? []))];
  if (show.length === 0) show = latestKeys(d, st.vp).slice(0, 2);
  if (show.length === 0) return { st, note: null };
  const only = show.length === 1 ? show[0] : undefined;
  const before = only === undefined ? undefined : previousKey(d, only, st.vp);
  if (only !== undefined && before !== undefined) show = wanted[1] !== undefined && to(wanted[1]) === only ? [before, only] : [only, before];
  const text = (shown: string) => `${notCaptured.map(nameOf).join(", ")} not captured at ${st.vp}: showing ${shown}`;
  if (multi(st.mode)) return { st: { ...st, picks: show }, note: text(show.map(nameOf).join(" and ")) };
  if (show.length < 2) return { st: { ...st, mode: "side", picks: show }, note: text(`${nameOf(show[0] ?? "")} alone`) };
  const [a = "", b = ""] = show;
  return { st: { ...st, a, b }, note: text(`${nameOf(a)} and ${nameOf(b)}`) };
}

/** Links and older versions name a capture by its source: that means the source's newest. Anything unknown is dropped. */
function itemKeys(d: Data, names: string[]): string[] {
  const keys = names.flatMap((n) => (d.items.includes(n) ? n : (latestKey(d, n) ?? [])));
  return keys.filter((k, i) => keys.indexOf(k) === i);
}

// oxlint-disable-next-line eslint/complexity -- reads every field of a link into a State; each is one small fallback
function initial(all: AllData): State {
  // key: one section, from links made before sel. mode "all": the old view of every source, now side with all ticked.
  const link = loadHash<Partial<Omit<State, "mode">> & { mode?: string; key?: string }>();
  // An exported copy opens on the view it was exported from, until the reader's own links say otherwise.
  const h = Object.keys(link).length > 0 ? link : ((all.start ?? {}) as typeof link);
  const page = h.page && all.pages.includes(h.page) ? h.page : (all.pages[0] ?? "");
  const d = pageData(all, page);
  const vp = h.vp && d.viewports.includes(h.vp) ? h.vp : (d.viewports[0] ?? "desktop");
  // With no link it opens on compare.json's `open` (default the first two sources): each a source's newest, a git range's
  // last commit (proposed), or "<range>:before" for its base. The rest stay in the source bar to tick.
  const named = (all.config?.open ?? d.sources.slice(0, 2)).flatMap((o) => {
    const [src = "", part] = o.split(":");
    return (part === "before" ? baseKey(d, src, vp) : latestKey(d, src, vp)) ?? [];
  });
  // One left (a design not made at this width): a git range's before joins it, so swipe and diff compare two captures.
  const opens = named.length >= 2 ? named : [...new Set([...d.sources.flatMap((s) => baseKey(d, s, vp) ?? []), ...named])].slice(0, 2);
  const picks = h.mode === "all" || h.picks ? itemKeys(d, h.mode === "all" ? d.sources : (h.picks ?? [])) : opens;
  const [s0 = "", s1 = s0] = picks;
  const focusRow = d.focus
    ? d.rows[vp]?.find((r) =>
        r.label.toLowerCase().includes((d.focus ?? "").toLowerCase()),
      )
    : undefined;
  return {
    page,
    a: itemKeys(d, h.a ? [h.a] : [])[0] ?? s0,
    b: itemKeys(d, h.b ? [h.b] : [])[0] ?? s1,
    picks,
    mode: MODES.find((m) => m === h.mode) ?? "flip",
    vp,
    setup: h.setup === true,
    crop: parseView(h.crop),
    commit: typeof h.commit === "number" ? h.commit : null,
    sel:
      "sel" in h
        ? Array.isArray(h.sel)
          ? h.sel
          : null
        : h.key && h.key !== PAGE
          ? [h.key]
          : focusRow
            ? [focusRow.key]
            : null,
  };
}

async function loadPixels(d: Data, src: string, vp: string): Promise<ImageData | null> {
  const shot = d.shots[src]?.[vp];
  if (!shot?.img) return null;
  const id = shot.img;
  const have = pixels.get(id);
  if (have) return have;
  const c = await shotCanvas(shot.img);
  const px = c?.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, c.width, c.height);
  if (!px) return null;
  pixels.set(id, px);
  return px;
}

const sheets = new Map<number, Promise<HTMLImageElement>>(); // a fitted export's sprite sheets, decoded once

/** A screenshot drawn on a canvas: its image, or in a fitted export the tiles its map names (template/tiles.ts). */
async function shotCanvas(img: string): Promise<HTMLCanvasElement | null> {
  const tiles = window.VISUAL_DIFF_TILES;
  const n = tiledIndex(img);
  const map = n === null ? undefined : tiles?.maps[n];
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d", { willReadFrequently: true });
  try {
    if (map && tiles) {
      [c.width, c.height] = [map.w, map.h];
      const ops = drawOps(map, tiles);
      const used = await Promise.all([...new Set(ops.flatMap((o) => (o.fill ? [] : [o.sheet])))].map(async (s) => [s, await sheet(tiles, s)] as const));
      const bySheet = new Map(used);
      for (const o of ops) {
        const from = bySheet.get(o.sheet);
        if (o.fill && ctx) {
          ctx.fillStyle = o.fill;
          ctx.fillRect(o.dx, o.dy, o.w, o.h);
        } else if (from) ctx?.drawImage(from, o.sx, o.sy, o.w, o.h, o.dx, o.dy, o.w, o.h);
      }
      return c;
    }
    const image = new Image();
    image.src = img;
    await image.decode();
    [c.width, c.height] = [image.naturalWidth, image.naturalHeight];
    ctx?.drawImage(image, 0, 0);
    return c;
  } catch {
    return null;
  }
}

// oxlint-disable-next-line typescript/promise-function-async -- passes the promise through: async would need a redundant await, which return-await and require-await forbid
function sheet(tiles: Tiles, s: number): Promise<HTMLImageElement> {
  let p = sheets.get(s);
  if (!p) {
    const image = new Image();
    image.src = tiles.sheets[s] ?? "";
    p = image.decode().then(() => image);
    sheets.set(s, p);
  }
  return p;
}

/** Gives every `img[data-tiled]` under `root` a small picture of its screenshot (History thumbnails in a fitted export). */
function fillTiled(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLImageElement>("img[data-tiled]"))
    shotCanvas(el.dataset["tiled"] ?? "")
      .then((c) => {
        if (!c) return;
        const t = document.createElement("canvas");
        [t.width, t.height] = [160, Math.max(1, Math.round((c.height * 160) / c.width))];
        t.getContext("2d")?.drawImage(c, 0, 0, t.width, t.height);
        el.src = t.toDataURL("image/jpeg", 0.8);
      })
      .catch(console.error);
}

type Box = { top: number; height: number; x?: number | undefined; w?: number | undefined };

/** The rectangle a section covers in one source's screenshot, or null when that source has no such section. */
function rect(d: Data, src: string, vp: string, key: string): Box | null {
  const shot = d.shots[src]?.[vp];
  if (!shot) return null;
  if (key === PAGE) return { top: 0, height: shot.h };
  const s = d.sections[src]?.[vp]?.find((x) => x.key === key);
  return s ? { top: s.top, height: s.height, x: s.x, w: s.w } : null;
}

function crop(px: ImageData, r: Box): ImageData {
  const top = Math.max(0, Math.min(r.top, px.height));
  const h = Math.max(1, Math.min(r.height, px.height - top));
  const x = Math.max(0, Math.min(r.x ?? 0, px.width - 1));
  const w = Math.max(1, Math.min(r.w ?? px.width, px.width - x));
  if (x === 0 && w === px.width)
    return new ImageData(px.data.slice(top * px.width * 4, (top + h) * px.width * 4), px.width, h);
  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++)
    out.data.set(px.data.subarray(((top + y) * px.width + x) * 4, ((top + y) * px.width + x + w) * 4), y * w * 4);
  return out;
}

/**
 * One source's ticked parts, in page order, joined edge to edge: what that source's page looks like with only those parts
 * (a part inside another ticked one is already in it). Nothing ticked out of the whole page means the whole screenshot.
 * A source with none of them gets null.
 */
function stacked(
  d: Data,
  src: string,
  vp: string,
  px: ImageData | null,
  sel: string[] | null,
): ImageData | null {
  if (!px || sel === null) return px;
  const keys = (d.rows[vp] ?? []).map((r) => r.key).filter((k) => sel.includes(k));
  const parts = (d.sections[src]?.[vp] ?? [])
    .filter((s) => keys.includes(s.key) && !keys.some((k) => s.key.startsWith(`${k}/`)))
    .toSorted((a, b) => a.top - b.top)
    .map((s) => crop(px, s));
  const total = parts.reduce((n, p) => n + p.height, 0);
  if (total === 0) return null;
  const out = new ImageData(Math.max(...parts.map((p) => p.width)), total);
  out.data.fill(255); // white behind a part narrower than the widest
  let y = 0;
  for (const p of parts) {
    for (let r = 0; r < p.height; r++)
      out.data.set(p.data.subarray(r * p.width * 4, (r + 1) * p.width * 4), ((y + r) * out.width) * 4);
    y += p.height;
  }
  return out;
}

async function pairPct(d: Data, st: State, key: string): Promise<number | null> {
  const id = `${d.page}|${st.a}|${st.b}|${st.vp}|${key}`;
  if (stats.has(id)) return stats.get(id) ?? null;
  await nextTurn(); // a turn for the browser before the heavy part, so the page stays usable while bars fill
  const ra = rect(d, st.a, st.vp, key);
  const rb = rect(d, st.b, st.vp, key);
  const [pa, pb] = await Promise.all([loadPixels(d, st.a, st.vp), loadPixels(d, st.b, st.vp)]);
  const pct = ra && rb && pa && pb ? pctDiff(crop(pa, ra), crop(pb, rb)) : null;
  stats.set(id, pct);
  return pct;
}

function toCanvas(px: ImageData): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = px.width;
  c.height = px.height;
  c.getContext("2d")?.putImageData(px, 0, 0);
  return c;
}

function barColor(p: number): string {
  if (p < 2) return "var(--good)";
  if (p < 15) return "var(--warn)";
  return "var(--danger)";
}

type Ctx = { d: Data; st: State; el: HTMLElement; views: Map<string, HTMLCanvasElement | null> };

// Every picture on the stage says its scale ("390 px · 1×"), kept true as the window resizes. Each stage draw starts afresh.
const scaleTags = new WeakMap<Element, () => void>();
const scaleWatch = new ResizeObserver((es) => {
  for (const e of es) scaleTags.get(e.target)?.();
});
/** A label for `c`'s scale, or for several pictures' in one line (`names` say which is which when there are two). */
function scaleTag(cs: HTMLCanvasElement[], names: string[] = []): HTMLElement {
  const tag = Object.assign(document.createElement("span"), { className: "scale" });
  const zoomed = (): boolean => cs[0]?.closest(".stage")?.classList.contains("zoomed") ?? false;
  const update = (): void => {
    const all = cs.map((c) => scaleLabel(c.width, c.clientWidth, zoomed()));
    for (const c of cs) c.classList.toggle("magnified", c.clientWidth > c.width); // pixelated only when magnified: shrunk, it drops whole columns of text
    tag.textContent = new Set(all).size === 1 ? (all[0] ?? "") : all.map((t, i) => `${names[i] ?? ""}: ${t}`).join(" · ");
  };
  for (const c of cs) {
    scaleTags.set(c, update);
    scaleWatch.observe(c);
  }
  return tag;
}
/** A picture with its scale over it. */
const labelled = (c: HTMLCanvasElement): HTMLElement => {
  const cell = document.createElement("div");
  cell.append(scaleTag([c]), c);
  return cell;
};
let flipKey: (() => void) | null = null;
/** Each flip picture's own flip, so a click flips the picture it landed on, not just the top page's. */
const flipOf = new WeakMap<Element, () => void>();

function missing(st: State, src: string): HTMLElement {
  const e = document.createElement("div");
  e.className = "empty";
  e.textContent =
    st.sel === null ? `${nameOf(src)} has no capture here` : `${nameOf(src)} has none of the checked sections`;
  return e;
}

function caption(d: Data, st: State, src: string): string {
  const shot = d.shots[src]?.[st.vp];
  const style = `style="--sc:${color(d, src, st)}"`;
  if (!shot)
    return `<div class="cap" ${style}><b>${esc(nameOf(src))}</b> <span class="hint">not captured</span></div>`;
  const file = shot.from.startsWith("file:");
  const from = file ? decodeURIComponent(shot.from.split("/").pop() ?? "") : shot.from;
  const where = file
    ? `<span class="hint">${esc(from)}</span>`
    : `<a href="${esc(shot.from)}" target="_blank" rel="noopener">${esc(from)}</a>`;
  return `<div class="cap" ${style}><b>${esc(nameOf(src))}</b> ${where} <span class="hint">${esc(when(shot.at))}</span></div>`;
}

function showSide({ st, el, views }: Ctx): void {
  const grid = document.createElement("div");
  grid.className = "grid";
  grid.style.gridTemplateColumns = `repeat(${Math.min(4, st.picks.length)}, minmax(0, 1fr))`;
  for (const s of st.picks) {
    const c = views.get(s);
    grid.append(c ? labelled(c) : missing(st, s));
  }
  if (st.picks.length === 0)
    grid.append(
      Object.assign(document.createElement("div"), {
        className: "empty",
        textContent: "Tick a source above.",
      }),
    );
  el.append(grid);
}

/** A coloured bar naming the source on each side of the line; it stays in view while the picture scrolls. */
function track(d: Data, st: State, left: string, right: string | null): HTMLElement {
  const t = document.createElement("div");
  t.className = "track";
  t.setAttribute("aria-hidden", "true");
  t.innerHTML = right
    ? `<div class="seg left" style="--sc:${color(d, left, st)};width:50%"><span>◀ ${esc(nameOf(left))}</span></div><div class="seg right" style="--sc:${color(d, right, st)}"><span>${esc(nameOf(right))} ▶</span></div>`
    : `<div class="seg full" style="--sc:${color(d, left, st)}"><span>${esc(nameOf(left))}</span></div>`;
  return t;
}

function showSwipe({ d, st, el, views }: Ctx): void {
  const ca = views.get(st.a);
  const cb = views.get(st.b);
  if (!ca || !cb) return;
  const frame = document.createElement("div");
  frame.className = "swipeframe";
  frame.dataset["vizId"] = "swipe";
  frame.dataset["label"] = `Swipe: ${nameOf(st.a)} left, ${nameOf(st.b)} right`;
  const bar = track(d, st, st.a, st.b);
  const box = document.createElement("div");
  box.className = "swipe";
  const over = document.createElement("div");
  over.className = "over";
  over.style.width = "50%";
  over.append(ca);
  box.append(cb, over);
  const line = document.createElement("div");
  line.className = "bar";
  line.style.left = "50%";
  frame.append(bar, box, line);
  const leftSeg = need(".seg.left", bar);
  const move = (x: number): void => {
    const r = box.getBoundingClientRect();
    const pct = `${Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100))}%`;
    over.style.width = pct;
    line.style.left = pct;
    leftSeg.style.width = pct;
  };
  frame.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    frame.setPointerCapture(e.pointerId);
    move(e.clientX);
  });
  frame.addEventListener("pointermove", (e) => {
    if (frame.hasPointerCapture(e.pointerId)) move(e.clientX);
  });
  const fit = () => box.style.setProperty("--full", `${cb.getBoundingClientRect().width}px`);
  const hint = Object.assign(document.createElement("p"), {
    className: "hint",
    textContent: `Drag across the picture: ${nameOf(st.a)} is left of the line, ${nameOf(st.b)} right of it.`,
  });
  el.append(hint, scaleTag([ca, cb], [nameOf(st.a), nameOf(st.b)]), frame);
  requestAnimationFrame(fit);
  addEventListener("resize", fit);
}

function showFlip({ d, st, el, views }: Ctx): void {
  const shown = st.picks.filter((s) => views.get(s));
  if (shown.length === 0) {
    el.append(missing(st, st.picks[0] ?? "this source"));
    return;
  }
  let i = 0;
  const holder = document.createElement("div");
  holder.className = "flip";
  holder.dataset["vizId"] = "flip";
  const label = Object.assign(document.createElement("p"), { className: "flipnow" });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, typescript/non-nullable-type-assertion-style -- every shown source has a canvas in views
  const tags = new Map(shown.map((s) => [s, scaleTag([views.get(s) as HTMLCanvasElement])]));
  const slot = document.createElement("div"); // the shown picture's scale, right over it
  const flip = () => {
    const src = shown[i % shown.length] ?? "";
    const next = shown[(i + 1) % shown.length] ?? "";
    holder.style.setProperty("--sc", color(d, src, st));
    holder.dataset["label"] = `Flip: showing ${nameOf(src)}`;
    const pic = views.get(src);
    holder.replaceChildren(track(d, st, src, null), ...(pic ? [pic] : []));
    slot.replaceChildren(...[tags.get(src) ?? []].flat());
    const more =
      shown.length > 1
        ? ` <span class="hint">· click the picture or press F for ${esc(nameOf(next))}</span>`
        : "";
    label.innerHTML = `Showing <b style="--sc:${color(d, src, st)}">${esc(nameOf(src))}</b>${more}`;
    i += 1;
  };
  holder.addEventListener("click", flip);
  flipOf.set(holder, flip);
  flipKey = flip;
  flip();
  el.append(label, slot, holder);
}

function showDiff({ st, el, views }: Ctx): void {
  const ca = views.get(st.a);
  const cb = views.get(st.b);
  const pa = ca?.getContext("2d")?.getImageData(0, 0, ca.width, ca.height);
  const pb = cb?.getContext("2d")?.getImageData(0, 0, cb.width, cb.height);
  if (!pa || !pb) return;
  const { pct, heat, shift } = diff(pa, pb);
  const legend = Object.assign(document.createElement("div"), {
    className: "legend",
    innerHTML: `<span><i style="background:#e61e1e"></i>red: pixels that differ (${pct.toFixed(1)}%)</span>${shift ? `<span>${esc(nameOf(st.b))} aligned ${Math.abs(shift)} px ${shift > 0 ? "up" : "down"} first</span>` : ""}<span><i style="background:#ccc"></i>same: ${esc(nameOf(st.b))}, faded</span>`,
  });
  const c = toCanvas(heat);
  el.append(legend, scaleTag([c]), c);
}

const SHOW: Record<Mode, (c: Ctx) => void> = {
  side: showSide,
  swipe: showSwipe,
  flip: showFlip,
  diff: showDiff,
};

/** The pictures in the chosen mode, with their captions. */
function pictures(el: HTMLElement, d: Data, st: State, want: string[], loaded: (HTMLCanvasElement | null)[]): void {
  // Flip names the source it shows in its own label; captions there would name sources it isn't showing.
  if (st.mode !== "flip" && want.length > 0) {
    const caps = document.createElement("div");
    caps.className = "caps";
    // Side's captions head its columns; swipe and diff's two pictures share one place, so theirs stack over it.
    caps.style.gridTemplateColumns = multi(st.mode) ? `repeat(${Math.min(4, want.length)}, minmax(0, 1fr))` : "minmax(0, 1fr)";
    caps.innerHTML = want.map((s) => caption(d, st, s)).join("");
    el.append(caps);
  }
  const views = new Map(want.map((s, i) => [s, loaded[i] ?? null]));
  const pairless = !multi(st.mode) && !(views.get(st.a) && views.get(st.b));
  if (pairless) el.append(missing(st, views.get(st.a) ? st.b : st.a));
  else SHOW[st.mode]({ d, st, el, views });
}

type Pick = {
  name: string; // the group's label; empty for none
  items: string[];
  on: string[]; // the pressed ones
  pick: (v: string) => void;
  tint?: (v: string) => string;
  face?: (v: string) => string; // the button's inner HTML; the value itself by default
  title?: (v: string) => string;
  off?: (v: string) => boolean; // shown dimmed: this one has no capture to show here
  label?: (v: string) => string; // what the button is called to a screen reader; the value itself by default
};

const hover = (p: Pick, v: string): string =>
  [p.title?.(v), p.off?.(v) ? "not captured at this width" : ""].filter(Boolean).join(" · ");

/** A labelled row of toggle buttons in `el`. */
function buttons(el: HTMLElement, id: string, p: Pick): void {
  el.innerHTML =
    (p.name ? `<span>${p.name}</span>` : "") +
    p.items
      .map(
        (v) =>
          `<button type="button"${p.tint ? ` style="--sc:${p.tint(v)}"` : ""} data-v="${esc(v)}" aria-pressed="${p.on.includes(v)}" data-viz-id="${id}-${esc(v)}" aria-label="${esc(p.name ? `${p.name}: ${p.label?.(v) ?? v}` : (p.label?.(v) ?? v))}"${p.off?.(v) ? ' data-off="true"' : ""}${hover(p, v) ? ` title="${esc(hover(p, v))}"` : ""}>${p.face ? p.face(v) : esc(v)}</button>`,
      )
      .join("");
  for (const b of $$<HTMLButtonElement>("button", el))
    b.addEventListener("click", () => p.pick(b.dataset["v"] ?? ""));
}

// Line icons for the viewport buttons, drawn in the text colour.
const VP_ICON: Record<string, string> = {
  desktop: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/></svg>`,
};

/** A heading short enough for the rail (the full one is its tooltip): some sections open with a whole sentence. */
const short = (label: string): string =>
  label.length > 44 ? `${label.slice(0, 42).trimEnd()}…` : label;

function railRow(
  d: Data,
  st: State,
  pair: [string, string] | null,
  r: Row,
  checked: boolean,
  sub: string,
  changed = false, // the picked commit changed this part
): string {
  const shown = [...new Set(multi(st.mode) ? st.picks : [st.a, st.b])];
  const has = shown.filter((x) => rect(d, x, st.vp, r.key));
  const here = shown.filter((x) => d.shots[x]?.[st.vp]); // a capture that isn't at this width isn't "missing" a part
  const both = pair !== null && has.includes(pair[0]) && has.includes(pair[1]);
  const note = d.notes[`${d.page}/${r.label}`] ?? d.notes[r.label] ?? d.notes[r.key];
  // A part in neither capture shown is named by the sources that have it (a heading only the live site has).
  const where = has.length > 0 ? has.map(nameOf) : d.sources.filter((s) => { const k = latestKey(d, s, st.vp); return k !== undefined && rect(d, k, st.vp, r.key); });
  const bar = both
    ? `<div class="bar"><i style="width:0"></i></div>`
    : has.length < here.length
      ? `<div class="only">${where.length > 0 ? `only in ${esc(where.join(", "))}` : "in neither"}</div>`
      : "";
  const solo =
    r.key === PAGE
      ? ""
      : `<button type="button" class="solo" title="Show only this part">only</button>`;
  const indent = r.depth ? ` style="padding-left:${12 + r.depth * 18}px"` : "";
  return `<label class="row${r.key === PAGE ? " whole" : ""}${changed ? " changed" : ""}"${indent} data-key="${esc(r.key)}" data-viz-id="row-${esc(r.key)}" data-label="${esc(r.label)}">
    <input type="checkbox"${checked ? " checked" : ""} aria-label="${esc(r.label)}"><span class="lab" title="${esc(r.label)}">${esc(short(r.label))}</span>${solo}<span class="pct">${both ? "…" : ""}</span>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}${bar}${note ? `<div class="note">${esc(note)}</div>` : ""}
  </label>`;
}

function railHtml(d: Data, st: State, pair: [string, string] | null, rows: Row[]): string {
  const crow = st.commit === null ? undefined : commitRows(d, st.vp).find((r) => r.index === st.commit);
  const cst = crow ? commitStatCache.get(`${d.page}|${st.vp}|${crow.key}|${crow.parent}`) : undefined;
  const hot = new Set(cst ? ranked(cst).map((c) => c.key) : []);
  const n = rows.length;
  const k = st.sel === null ? n : rows.filter((r) => st.sel?.includes(r.key)).length;
  const sub =
    k === n
      ? "= the whole page"
      : k === 0
        ? "nothing checked: tick a part below"
        : `showing ${k} of ${n} parts below (a part includes the ones inside it)`;
  return (
    `<h2 data-fold="rail" role="button" tabindex="0" aria-expanded="${!shut.has("rail")}">${pair ? `Parts · ${esc(nameOf(pair[0]))} → ${esc(nameOf(pair[1]))}` : "Parts · tick two captures for the bars"}</h2>` +
    railRow(d, st, pair, { key: PAGE, label: "Whole page" }, k === n, sub) +
    `<div class="kids">${rows.map((r) => railRow(d, st, pair, r, st.sel === null || st.sel.includes(r.key), "", hot.has(r.key))).join("")}</div>`
  );
}

const when = (iso: string | undefined): string =>
  iso
    ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "not captured";

function capturedAt(d: Data, s: string): string {
  return d.viewports
    .map((v) => `<span class="at">${esc(v)}: ${esc(when(d.shots[latestKey(d, s, v) ?? ""]?.[v]?.at))}</span>`)
    .join("<br>");
}

/** A source's pages and where each is, one per line. */
const fromText = (src: Source): string => Object.entries(src).map(([page, where]) => `${page}: ${where}`).join("\n");

function setupHtml(d: Data, api: boolean | null): string {
  const cfg = d.config;
  const rows = d.sources
    .map((s) => {
      const src = cfg?.sources[s];
      const from = src === undefined ? (Object.values(d.shots[latestKey(d, s) ?? ""] ?? {})[0]?.from ?? "") : fromText(src);
      return `<tr><td><b style="--sc:${color(d, s)}"><i class="sw"></i>${esc(s)}</b></td><td class="from" style="white-space:pre-line">${esc(from)}</td><td>${capturedAt(d, s)}</td></tr>`;
    })
    .join("");
  const why =
    location.protocol === "file:"
      ? "This is a read-only copy."
      : "Read only: start the visual-diff-viz API (node compare.ts serve) to edit this here.";
  return `<div class="setup">
    <h2>Setup</h2>
    <p class="hint">${api === null ? "Checking for the visual-diff-viz API…" : esc(why)}</p>
    <table><thead><tr><th>Source</th><th>From</th><th>Captured</th></tr></thead><tbody>${rows}</tbody></table>
    ${cfg ? `<details><summary>compare.json</summary><pre>${esc(JSON.stringify(cfg, null, 2))}</pre></details>` : ""}
  </div>`;
}

// The rail's diffs are seconds of solid work on a long page: they wait for the page to finish loading, and give the
// browser a turn before each section, so the page stays usable while the bars fill.
async function pageLoaded(): Promise<void> {
  if (document.readyState === "complete") return;
  await new Promise<void>((done) => {
    addEventListener("load", () => done(), { once: true });
  });
}
async function nextTurn(): Promise<void> {
  await new Promise<void>((done) => {
    setTimeout(done, 0);
  });
}

/** `picks` moved so `src` sits where `to` is. */
function moveTo(picks: string[], src: string, to: string): string[] {
  const rest = picks.filter((x) => x !== src);
  const at = picks.indexOf(to);
  if (at < 0 || !picks.includes(src)) return picks;
  return [...rest.slice(0, at), src, ...rest.slice(at)];
}

/** Lets the pressed buttons in `host` be dragged onto each other, or moved with Alt+←/→, to reorder `picks`. */
function reorderable(host: HTMLElement, picks: string[], done: (picks: string[]) => void): void {
  for (const b of $$<HTMLButtonElement>("button[aria-pressed=true]", host)) {
    const v = b.dataset["v"] ?? "";
    b.draggable = true;
    b.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData("text/plain", v);
      b.classList.add("dragging");
    });
    b.addEventListener("dragend", () => b.classList.remove("dragging"));
    b.addEventListener("dragover", (e) => {
      e.preventDefault();
      b.classList.add("over");
    });
    b.addEventListener("dragleave", () => b.classList.remove("over"));
    b.addEventListener("drop", (e) => {
      e.preventDefault();
      const src = e.dataTransfer?.getData("text/plain") ?? "";
      if (src && src !== v) done(moveTo(picks, src, v));
    });
    b.addEventListener("keydown", (e) => {
      if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault();
      const to = picks[picks.indexOf(v) + (e.key === "ArrowLeft" ? -1 : 1)];
      if (to === undefined) return;
      done(moveTo(picks, v, to));
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(`#pickbar button[data-v="${CSS.escape(v)}"]`)
          ?.focus(),
      );
    });
  }
}

/** The header's mode, viewport and setup buttons, and the source pickers above the pictures: one row of toggles for
 * side and flip, or a Left picker at the left edge and a Right one at the right edge for swipe and diff. */
function controls(d: Data, st: State, set: (patch: Partial<State>) => void, history: (anchor: HTMLElement) => void): void {
  const tint = (s: string) => color(d, s, st);
  const title = (s: string) => d.shots[s]?.[st.vp]?.from ?? s;
  const label = nameOf;
  const off = (s: string) => !d.shots[s]?.[st.vp];
  need("#pages").style.display = d.all.pages.length > 1 ? "" : "none";
  buttons(need("#pages"), "pages", {
    name: "",
    items: d.all.pages,
    on: [d.page],
    pick: (page) => set({ page, sel: null }),
  });
  buttons(need("#modes"), "modes", {
    name: "",
    items: MODES,
    on: st.setup ? [] : [st.mode], // Setup replaces the view, so no mode reads as current there
    pick: (m) => set({ mode: MODES.find((x) => x === m) ?? "side" }),
  });
  buttons(need("#vps"), "viewports", {
    name: "",
    items: d.viewports,
    on: [st.vp],
    pick: (vp) => set({ vp }),
    face: (v) => VP_ICON[v] ?? esc(v),
    title: (v) => v,
    off: (v) => !d.items.some((k) => d.shots[k]?.[v]), // a width nothing was captured at stays on offer
  });
  need<HTMLButtonElement>("#setup").setAttribute("aria-pressed", String(st.setup));
  const bar = need("#pickbar");
  bar.hidden = st.setup;
  bar.className = "pickbar";
  if (multi(st.mode)) {
    const host = document.createElement("div");
    host.className = "group";
    bar.replaceChildren(host);
    // Shown sources first, numbered in the order they appear; drag one onto another (or Alt+←/→) to move it there.
    const order = candidates(d, st);
    buttons(host, "pick", {
      name: "Show",
      items: order,
      on: st.picks,
      tint,
      off,
      label,
      title: (s) => (st.picks.includes(s) ? `${title(s)} · drag or Alt+←/→ to reorder` : title(s)),
      face: (s) => {
        const i = st.picks.indexOf(s);
        return i < 0 ? esc(nameOf(s)) : `<b class="ord">${i + 1}</b>${esc(nameOf(s))}`;
      },
      pick: (s) =>
        set({ picks: st.picks.includes(s) ? st.picks.filter((x) => x !== s) : [...st.picks, s] }),
    });
    reorderable(host, st.picks, (picks) => set({ picks }));
  } else {
    const left = document.createElement("div");
    const right = document.createElement("div");
    left.className = "group";
    right.className = "group";
    bar.replaceChildren(left, right);
    buttons(left, "left", {
      name: "Left",
      items: candidates(d, st),
      on: [st.a],
      tint,
      off,
      label,
      face: (s) => esc(nameOf(s)),
      title,
      pick: (a) => set({ a }),
    });
    buttons(right, "right", {
      name: "Right",
      items: candidates(d, st),
      on: [st.b],
      tint,
      off,
      label,
      face: (s) => esc(nameOf(s)),
      title,
      pick: (b) => set({ b }),
    });
  }
  // Every capture of every source is kept: the History list ticks the ones that join the comparison.
  const count = historyKeys(d.items, (k) => d.shots[k]?.[st.vp] !== undefined).length;
  const hist = Object.assign(document.createElement("button"), { type: "button", id: "histbtn", textContent: `History (${count})`, title: "Every capture of every source at this width: tick the ones to compare" });
  hist.dataset["vizId"] = "history";
  hist.addEventListener("click", () => history(hist));
  bar.append(hist);
}

// oxlint-disable-next-line eslint/max-lines-per-function -- the viewer is one closure over its state (st, d, the stage); splitting it is a rewrite
function boot(all: AllData): void {
  let st = initial(all);
  let d = pageData(all, st.page); // the page being drawn
  let railId = 0; // each draw's number: a rail or stage that finds a newer one has been overtaken and stops
  let stageId = 0; // the stage has its own, since a crop redraws it alone
  let full: Size = { w: 0, h: 0 }; // the size of the stacked parts on the stage, before any crop
  let cropTool = false; // the next drag draws a crop rectangle
  addEventListener("keydown", (e) => {
    if (e.key === "f" && st.mode === "flip") flipKey?.();
    if (e.key === "Escape" && !closePop() && (st.crop || cropTool)) {
      cropTool = false;
      setCrop(null);
    }
  });
  // Sticky things (the rail, the swipe and flip tracks) sit just under the header, whose height wraps.
  const header = need(".top");
  new ResizeObserver(() =>
    document.documentElement.style.setProperty("--toph", `${header.offsetHeight}px`),
  ).observe(header);

  const set = (patch: Partial<State>) => {
    // A crop is a rectangle of what is on the stage, so another page, width or part makes it meaningless.
    const moved = "page" in patch || "vp" in patch || "sel" in patch;
    // Picking captures by hand leaves commit mode (the list's highlight would say what isn't on screen).
    const manual = ("picks" in patch || "a" in patch || "b" in patch) && !("commit" in patch);
    st = { ...st, setup: false, ...(moved && !("crop" in patch) ? { crop: null } : {}), ...(manual ? { commit: null } : {}), ...patch };
    if (st.commit !== null && ("page" in patch || "vp" in patch)) {
      // A commit is another capture at another width or on another page: find it there.
      const row = commitRows(pageData(all, st.page), st.vp).find((r) => r.index === st.commit);
      st = row ? { ...st, a: row.parent ?? row.key, b: row.key, picks: row.parent ? [row.parent, row.key] : [row.key] } : { ...st, commit: null };
    }
    saveHash(st);
    draw();
  };

  /** `est` is the state to draw (see effective): what is shown when something wanted isn't captured at this width. */
  async function rail(id: number, est: State): Promise<void> {
    const el = need("#rail");
    const rows = d.rows[est.vp] ?? [];
    const keys = rows.map((r) => r.key);
    const list = [{ key: PAGE, label: "Whole page" }, ...rows];
    const keepScroll = el.scrollTop;
    const pair = pairOf(est);
    el.innerHTML = railHtml(d, est, pair, rows);
    el.scrollTop = keepScroll;
    const whole = need<HTMLInputElement>(".whole input", el);
    whole.indeterminate = st.sel !== null && st.sel.length > 0 && st.sel.length < keys.length;
    whole.addEventListener("change", () => set({ sel: whole.checked ? null : [] }));
    // Ticking a part ticks the parts inside it, and unticking it unticks them.
    const toggle = (key: string, on: boolean): void => {
      const cur = new Set(st.sel ?? keys);
      for (const k of keys.filter((x) => x === key || x.startsWith(`${key}/`))) {
        if (on) cur.add(k);
        else cur.delete(k);
      }
      set({ sel: keys.every((x) => cur.has(x)) ? null : keys.filter((x) => cur.has(x)) });
    };
    for (const row of $$(".kids .row", el)) {
      const key = row.dataset["key"] ?? "";
      const box = need<HTMLInputElement>("input", row);
      box.addEventListener("change", () => toggle(key, box.checked));
      need("button.solo", row).addEventListener("click", (e) => {
        e.preventDefault(); // inside the label: don't also toggle the box
        set({ sel: keys.filter((x) => x === key || x.startsWith(`${key}/`)) }); // the part and the ones inside it
      });
    }
    const out: Record<string, number | null> = {};
    window.VISUAL_DIFF_PAIR = pair;
    window.VISUAL_DIFF_NAMES = pair ? [nameOf(pair[0]), nameOf(pair[1])] : null;
    if (!pair) {
      window.VISUAL_DIFF_STATS = out;
      return;
    }
    const mine = { ...est, a: pair[0], b: pair[1] };
    await pageLoaded();
    for (const r of list) {
      // oxlint-disable-next-line no-await-in-loop -- one section at a time, so each bar fills as soon as its diff is done
      const pct = await pairPct(d, mine, r.key);
      if (id !== railId) return; // the reader moved on
      out[r.key] = pct;
      const row = el.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(r.key)}"]`);
      if (!row || pct === null) continue;
      need(".pct", row).textContent = `${pct.toFixed(1)}%`;
      const bar = need(".bar i", row);
      bar.style.width = `${Math.max(1, Math.min(100, pct))}%`;
      bar.style.background = barColor(pct);
      row.dataset["label"] = `${r.label}: ${pct.toFixed(1)}% different`;
    }
    window.VISUAL_DIFF_STATS = out;
  }

  // oxlint-disable-next-line eslint/complexity -- draws every mode (side, flip, swipe, diff) from one pass over the sources; splitting it is a rewrite
  async function stage(id: number, est: State, note: string | null): Promise<void> {
    const el = need("#stage");
    if (st.setup) {
      el.className = "stage";
      // With the API up Setup is a form for all of compare.json (setup.ts); without it, a read-only table.
      if (d.config && api) {
        if (!el.querySelector("#setupform")) {
          el.innerHTML = "";
          const host = document.createElement("div"); // its listeners go with it when Setup is closed
          el.append(host);
          const { mountSetup } = await import("./setup.js");
          mountSetup(host, {
            data: { name: all.name, pages: all.pages, shots: all.shots, sections: all.sections, config: d.config, configFile: d.configFile },
            api: `${API}${encodeURIComponent(all.name)}/`,
            page: st.page,
            color: (src) => color(d, src),
            start,
          });
        }
      } else el.innerHTML = setupHtml(d, api);
      return;
    }
    if (!d.items.some((k) => d.shots[k]?.[est.vp])) {
      el.className = "stage";
      el.innerHTML = noCaptureHtml(est.vp);
      full = { w: 0, h: 0 };
      return;
    }
    const want = multi(est.mode) ? est.picks : [est.a, est.b];
    // oxlint-disable-next-line typescript/promise-function-async -- passes the promise through: async would need a redundant await, which return-await and require-await forbid
    const pxs = await Promise.all(want.map((s) => loadPixels(d, s, est.vp)));
    const whole = want.map((src, i) => stacked(d, src, est.vp, pxs[i] ?? null, est.sel));
    full = { w: Math.max(0, ...whole.map((x) => x?.width ?? 0)), h: Math.max(0, ...whole.map((x) => x?.height ?? 0)) };
    const cut = est.crop; // the same rectangle of every source
    const shown = whole.map((x) => (x && cut ? crop(x, { top: cut[1], height: cut[3], x: cut[0], w: cut[2] }) : x));
    const loaded = shown.map((x) => (x ? toCanvas(x) : null));
    const crow = est.commit === null ? undefined : commitRows(d, est.vp).find((r) => r.index === est.commit);
    const cstats = crow ? await commitStats(d, est, crow) : null;
    if (id !== stageId) return;
    el.className = `stage${cut ? " zoomed" : ""}${cropTool ? " croptool" : ""}`;
    scaleWatch.disconnect(); // the pictures drawn before are gone
    el.innerHTML = "";
    if (note) el.append(Object.assign(document.createElement("p"), { className: "hint", textContent: note }));
    if (est.sel !== null && est.sel.length > 0)
      el.append(Object.assign(document.createElement("p"), { className: "hint stacked", textContent: "Only the ticked parts, cut out and stacked: this is not the page's layout. Tick Whole page to see the page." }));
    let blank = false; // a commit with nothing to see shows no picture: nothing to point the reader at
    if (crow) {
      const crows = commitRows(d, est.vp);
      const parent = crows.find((r) => r.key === crow.parent);
      const href = linkOf(crow);
      const changed = cstats ? ranked(cstats) : [];
      const elsewhere = (await workOut(crow, est)).filter((p) => p.page !== est.page && p.stats && ranked(p.stats).length > 0).map((p) => p.page);
      if (id !== stageId) return;
      const came = moved?.idx === crow.index && moved.to === est.page ? `<span class="hint moved">Moved to ${esc(est.page)}: this commit changes nothing on ${esc(moved.from)}.</span>` : "";
      const verdict = !cstats ? "" : changed.length === 0 && elsewhere.length > 0 ? `<span class="nochange">Nothing changes on ${esc(est.page)}; it changes ${esc(elsewhere.join(" and "))}, shown below.</span>` : changed.length === 0 ? `<span class="nochange">No visible change at ${esc(est.vp)}.</span><span class="hint evidence" data-evidence="${crow.index}">Checking…</span>` : `${came}<span class="hint">${esc(summary(changed, partLabel, cstats[PAGE] ?? null))}${mostOfPage(changed.length, Object.entries(cstats).filter(([k, v]) => k !== PAGE && v !== null).length) ? " · changes most of the page, so it shows whole" : ""}</span>`;
      // What it was compared with, said plainly: far-apart sampled commits are not a per-commit diff.
      const meta = commitOf(d, crow.key);
      const pIndex = parent?.index ?? meta?.parentIndex;
      const pName = parent ? commitName(parent.index, parent.subject, 50) : crow.parent ? nameOf(crow.parent) : "";
      const against = comparedWith(crow.index, crow.parent && pIndex !== undefined ? { index: pIndex, name: pName } : null, crow.parent !== null);
      el.insertAdjacentHTML("beforeend", `<div class="commitbar" data-viz-id="commitbar"><b>${esc(commitName(crow.index, crow.subject, 90))}</b><span class="hint">${esc(against)}</span>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">code</a>` : ""}${verdict}</div>`);
      // oxlint-disable-next-line eslint/no-void -- fire and forget: fillEvidence writes into el when it is done
      if (cstats && changed.length === 0) void fillEvidence(el, crow);
      blank = !crow.parent || (cstats !== null && changed.length === 0 && elsewhere.length === 0);
    }
    if (cut) {
      const [a, b] = pairOf(est) ?? ["", ""];
      const pa = want.indexOf(a);
      const pb = want.indexOf(b);
      const x = pa >= 0 ? shown[pa] : null;
      const y = pb >= 0 ? shown[pb] : null;
      const pct = x && y ? ` · <b>${pctDiff(x, y).toFixed(1)}%</b> different (${esc(nameOf(a))} → ${esc(nameOf(b))})` : "";
      el.insertAdjacentHTML("beforeend", `<div class="cropbar" data-viz-id="cropbar"><span>Crop ${cut[2]} × ${cut[3]} px at (${cut[0]}, ${cut[1]}) of ${full.w} × ${full.h}${pct}</span><button type="button" data-act="cropreset" title="Back to the whole ${est.sel === null ? "page" : "part"} (Esc)">Whole ${est.sel === null ? "page" : "part"} (Esc)</button></div>`);
    } else if (focused && focused.idx === est.commit) {
      el.insertAdjacentHTML("beforeend", `<div class="cropbar" data-viz-id="cropbar"><span>Whole page</span><button type="button" data-act="cropfocus" title="Back to the zoom this commit opened with">Zoom to the change</button></div>`);
    }
    if (!blank) pictures(el, d, est, want, loaded);
    if (crow) await alsoOn(id, el, est, crow);
  }

  /** A commit that changes other pages too: each of them under this one, its parent and the commit zoomed to what changed there. */
  async function alsoOn(id: number, el: HTMLElement, est: State, crow: CommitRow): Promise<void> {
    for (const p of await workOut(crow, est)) {
      const changed = p.stats ? ranked(p.stats) : [];
      if (p.page === st.page || changed.length === 0 || !p.row.parent) continue;
      const srcs = [p.row.parent, p.row.key];
      // oxlint-disable-next-line no-await-in-loop, typescript/promise-function-async -- one page at a time; the arrow passes its promise through (async would need a redundant await, which return-await and require-await forbid)
      const pxs = await Promise.all(srcs.map((s) => loadPixels(p.dd, s, est.vp)));
      if (id !== stageId) return;
      const shot = p.dd.shots[p.row.key]?.[est.vp];
      const parts = Object.entries(p.stats ?? {}).filter(([k, v]) => k !== PAGE && v !== null).length;
      const box = shot ? focusOn(changed.map((c) => c.key), parts, srcs.flatMap((x) => p.dd.sections[x]?.[est.vp] ?? []), { w: shot.w, h: shot.h }) : null;
      const label = (k: string): string => p.dd.rows[est.vp]?.find((r) => r.key === k)?.label ?? k;
      const sec = Object.assign(document.createElement("section"), { className: "alsopage" });
      sec.dataset["vizId"] = `also-${p.page}`;
      sec.innerHTML = `<div class="commitbar"><b>Also on ${esc(p.page)}</b><span class="hint">${esc(summary(changed, label, p.stats?.[PAGE] ?? null))}${box ? "" : " · whole page"}</span><button type="button" data-act="openpage" data-page="${esc(p.page)}">Open ${esc(p.page)}</button></div>`;
      const shown = pxs.map((x) => (x ? toCanvas(box ? crop(x, { x: box[0], top: box[1], w: box[2], height: box[3] }) : x) : null));
      const keep = flipKey; // F flips the page above; a click flips this one
      pictures(sec, p.dd, { ...est, page: p.page, a: p.row.parent, b: p.row.key, picks: srcs, sel: null, crop: null }, srcs, shown);
      flipKey = keep;
      el.append(sec);
    }
  }

  /** A width the comparison offers but nothing was captured at: say so, and how to capture it. */
  function noCaptureHtml(vp: string): string {
    const cfg = d.config;
    const needed = Object.keys(cfg?.sources ?? {})
      .filter((src) => cfg?.sources[src]?.[d.page] && (cfg.widths?.[src] === undefined || cfg.widths[src]?.includes(vp)))
      .map((source) => ({ source, ranged: cfg?.ranges?.[source] !== undefined }));
    const lines = captureCommands(all.tool ?? "compare.ts", all.name, needed);
    const ranged = needed.some((m) => m.ranged);
    return `<div class="empty nocap"><p>Nothing is captured at <b>${esc(vp)}</b> yet${needed.length > 0 ? ` for ${esc(needed.map((m) => m.source).join(", "))}` : ""}.</p>${lines.length > 0 ? `<p>Capture it with:</p><pre>${lines.map(esc).join("\n")}</pre>${ranged ? '<p class="hint">A git range is captured commit by commit (a few seconds per commit and page), and only when named.</p>' : ""}` : '<p class="hint">No source is set to exist at this width: see Widths in Setup.</p>'}</div>`;
  }

  /** The proof behind "no visible change": every page and width this commit was captured at, whole screenshots and every part. */
  const evidenceCache = new Map<string, { line: string; at: string[] }>();
  async function evidenceFor(row: CommitRow): Promise<{ line: string; at: string[] }> {
    const have = evidenceCache.get(row.subject);
    if (have) return have;
    const pages: string[] = [];
    const widths: string[] = [];
    const at: string[] = []; // the widths it changes something at
    let differing = 0;
    let total = 0;
    let parts = 0;
    let matched = 0;
    let largest = 0;
    for (const page of all.pages) {
      const dd = pageData(all, page);
      for (const vp of all.viewports) {
        const r = commitRows(dd, vp).find((x) => x.subject === row.subject);
        if (!r?.parent) continue;
        // oxlint-disable-next-line no-await-in-loop -- one page and width at a time
        const [pa, pb] = await Promise.all([loadPixels(dd, r.parent, vp), loadPixels(dd, r.key, vp)]);
        if (!pa || !pb) continue;
        const c = countDiff(pa, pb);
        differing += c.differing;
        total += c.total;
        // oxlint-disable-next-line no-await-in-loop -- one page and width at a time, as above
        const pcts = await commitStats(dd, { ...st, vp }, r);
        for (const [k, pct] of Object.entries(pcts ?? {})) {
          if (k === PAGE || pct === null) continue;
          parts++;
          if (pct < CHANGED) matched++;
          largest = Math.max(largest, pct);
        }
        if (ranked(pcts ?? {}).length > 0 && !at.includes(vp)) at.push(vp);
        if (!pages.includes(page)) pages.push(page);
        if (!widths.includes(vp)) widths.push(vp);
      }
    }
    const out = { line: evidenceLine({ pages, widths, differing, total, parts, matched, largest, threshold: THRESHOLD, shift: MAX_SHIFT }), at: all.viewports.filter((v) => at.includes(v)) };
    evidenceCache.set(row.subject, out);
    return out;
  }
  async function fillEvidence(el: HTMLElement, row: CommitRow): Promise<void> {
    const { line, at } = await evidenceFor(row);
    const slot = el.querySelector(`[data-evidence="${row.index}"]`);
    // A change at another width is a click away; the width stays the reader's to pick.
    if (slot) slot.innerHTML = `${at.length > 0 ? `<span class="atwidth">It changes at ${at.map((v) => `<button type="button" data-act="vp" data-vp="${esc(v)}">${esc(v)} →</button>`).join(" ")}</span> ` : ""}${esc(line)}`;
  }
  let onlyChanged = (() => {
    try {
      return localStorage.getItem("visual-diff-only-changed") === "1"; // the Commits list's "Only commits with visible changes"
    } catch {
      return false;
    }
  })();

  // ---- crop and zoom: one rectangle of the stacked parts, applied to every source at once, in every mode.

  const stageEl = need("#stage");
  const cropBtn = need<HTMLButtonElement>("#cropbtn");
  const syncTool = (): void => {
    cropBtn.setAttribute("aria-pressed", String(cropTool));
    stageEl.classList.toggle("croptool", cropTool);
  };
  /** Redraws the stage alone with a new crop (the rail doesn't depend on it), and keeps it in the link. */
  const setCrop = (view: View | null): void => {
    if (st.setup) return;
    st = { ...st, crop: view };
    saveHash(st);
    syncTool();
    const { st: est, note } = effective(d, st);
    stage(++stageId, est, note).catch(console.error);
  };
  cropBtn.addEventListener("click", () => {
    cropTool = !cropTool;
    syncTool();
  });
  const canvasAt = (t: EventTarget | null): HTMLCanvasElement | null =>
    t instanceof Element ? (t.closest("canvas") ?? t.closest(".swipeframe")?.querySelector("canvas") ?? null) : null;
  const shownView = (): View => st.crop ?? [0, 0, full.w, full.h];
  /** A pointer's place on a picture, in px of the stacked parts. */
  const partPoint = (c: HTMLCanvasElement, e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = c.getBoundingClientRect();
    const [vx, vy, vw, vh] = shownView();
    return { x: vx + ((e.clientX - r.left) / r.width) * vw, y: vy + ((e.clientY - r.top) / r.height) * vh };
  };
  type Drag = { kind: "draw" | "pan"; c: HTMLCanvasElement; a: { x: number; y: number }; v0: View; at: { x: number; y: number }; k: { x: number; y: number }; box?: HTMLElement };
  let drag: Drag | null = null;
  let panning = 0;
  // Capture phase, so a swipe's own drag doesn't also move its divider. Drawing: the crop tool, or Shift. Panning: any drag
  // once zoomed (in swipe, Alt-drag, since a plain drag moves the divider).
  stageEl.addEventListener(
    "pointerdown",
    (e) => {
      const c = canvasAt(e.target);
      if (!c || e.button !== 0 || full.w === 0) return;
      const drawing = cropTool || e.shiftKey;
      const pan = !drawing && st.crop !== null && (st.mode !== "swipe" || e.altKey);
      if (!drawing && !pan) return;
      e.preventDefault();
      e.stopPropagation();
      stageEl.setPointerCapture(e.pointerId);
      const r = c.getBoundingClientRect();
      const v0 = shownView();
      drag = { kind: drawing ? "draw" : "pan", c, a: partPoint(c, e), v0, at: { x: e.clientX, y: e.clientY }, k: { x: v0[2] / r.width, y: v0[3] / r.height } };
      if (drawing) {
        drag.box = Object.assign(document.createElement("div"), { className: "cropdrag" });
        document.body.append(drag.box);
      }
    },
    true,
  );
  stageEl.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (drag.box) {
      const b = drag.box.style;
      b.left = `${Math.min(drag.at.x, e.clientX)}px`;
      b.top = `${Math.min(drag.at.y, e.clientY)}px`;
      b.width = `${Math.abs(e.clientX - drag.at.x)}px`;
      b.height = `${Math.abs(e.clientY - drag.at.y)}px`;
      return;
    }
    const next = panView(drag.v0, full, -(e.clientX - drag.at.x) * drag.k.x, -(e.clientY - drag.at.y) * drag.k.y);
    cancelAnimationFrame(panning);
    panning = requestAnimationFrame(() => setCrop(next));
  });
  const endDrag = (e: PointerEvent, apply: boolean): void => {
    if (!drag) return;
    const { kind, c, a, box, at } = drag;
    drag = null;
    box?.remove();
    // A press that barely moved is a click on the picture: the pointer capture took it from the flip's own handler, so flip here.
    if (kind === "pan") {
      if (apply && isClick(e.clientX - at.x, e.clientY - at.y) && st.mode === "flip") {
        const own = c.closest(".flip");
        const flipIt = (own && flipOf.get(own)) ?? flipKey;
        flipIt?.();
      }
      return;
    }
    cropTool = false;
    const v = apply ? dragView(a, partPoint(c, e), full) : null;
    if (v) setCrop(v);
    else syncTool();
  };
  stageEl.addEventListener("pointerup", (e) => endDrag(e, true));
  stageEl.addEventListener("pointercancel", (e) => endDrag(e, false));
  // Pinch on a trackpad arrives as Ctrl + wheel; Ctrl or Cmd + wheel zooms a mouse too. Plain wheel still scrolls the page.
  stageEl.addEventListener(
    "wheel",
    (e) => {
      const c = canvasAt(e.target);
      if (!c || !(e.ctrlKey || e.metaKey) || full.w === 0) return;
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const factor = Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01);
      setCrop(zoomView(st.crop, full, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, factor));
    },
    { passive: false },
  );
  stageEl.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('[data-act="cropreset"]')) setCrop(null);
    if (t?.closest('[data-act="cropfocus"]') && focused) setCrop(focused.crop);
    const go = t?.closest<HTMLElement>('[data-act="openpage"], [data-act="vp"]');
    if (!go || st.commit === null) return;
    const idx = st.commit;
    if (go.dataset["vp"]) set({ vp: go.dataset["vp"] }); // the commit is found at that width, then opened on its change there
    pickCommit(idx, go.dataset["page"]).catch(console.error);
  });

  // ---- commit mode: the list of commits, and a commit against its parent.

  const commitsEl = need("#commits");
  let commitJob = 0;
  // A section of the left bar folds to its heading, and opens again, by a click or Enter on it.
  const side = need(".side");
  const syncFold = (): void => {
    for (const el of [need("#rail"), commitsEl]) {
      const name = el === commitsEl ? "commits" : "rail";
      el.classList.toggle("shut", shut.has(name));
      el.querySelector(`[data-fold="${name}"]`)?.setAttribute("aria-expanded", String(!shut.has(name)));
    }
  };
  const fold = (e: Event): void => {
    const h = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-fold]") : null;
    const name = h?.dataset["fold"];
    if (!name || (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    if (!shut.delete(name)) shut.add(name);
    try {
      localStorage.setItem("visual-diff-shut", JSON.stringify([...shut]));
    } catch {
      // no storage (a locked-down browser): it folds for this visit only
    }
    syncFold();
  };
  side.addEventListener("click", fold);
  side.addEventListener("keydown", fold);
  syncFold();
  const partLabel = (key: string): string => d.rows[st.vp]?.find((r) => r.key === key)?.label ?? key;
  const linkOf = (row: CommitRow): string | null => commitLink(d.config?.ranges?.[row.source]?.commitUrl, row.sha);
  type OnPage = { page: string; dd: Data; row: CommitRow; stats: Record<string, number | null> | null };
  /** A commit (by its message) on every page captured at this width, with its % per part there once worked out (null till then). */
  const onPages = (row: CommitRow, vp: string): OnPage[] =>
    all.pages.flatMap((page) => {
      const dd = pageData(all, page);
      const r = commitRows(dd, vp).find((x) => x.subject === row.subject);
      return r ? [{ page, dd, row: r, stats: r.parent ? (commitStatCache.get(`${page}|${vp}|${r.key}|${r.parent}`) ?? null) : null }] : [];
    });
  async function workOut(row: CommitRow, est: State): Promise<OnPage[]> {
    // oxlint-disable-next-line no-await-in-loop -- one page at a time
    for (const p of onPages(row, est.vp)) await commitStats(p.dd, est, p.row);
    return onPages(row, est.vp);
  }
  /** A commit's line in the list, over every page: the pages it changes (`pages`), and its parts changed there. */
  const entryText = (row: CommitRow, est: State): { text: string; none: boolean; pages: string[] } => {
    if (!row.parent) return { text: "the baseline", none: false, pages: [] };
    const ps = onPages(row, est.vp);
    if (ps.some((p) => p.row.parent && !p.stats)) return { text: "…", none: false, pages: [] };
    const per = ps.flatMap((p) => (p.stats ? [{ page: p.page, changed: ranked(p.stats), whole: p.stats[PAGE] ?? null, label: (k: string) => p.dd.rows[est.vp]?.find((r) => r.key === k)?.label ?? k }] : []));
    const s = pagesSummary(per);
    if (s.pages.length > 0) return { text: s.text, none: false, pages: s.pages };
    return { text: "", none: true, pages: [] }; // no visible change: the line stays empty
  };
  const entryHtml = (t: { text: string; pages: string[] }): string => `${all.pages.length > 1 && t.pages.length > 0 ? `<span class="cpg">${esc(t.pages.join(" + "))}</span> ` : ""}${esc(t.text)}`;
  // The last commit that opened on another page than the one the reader was on, said once on its bar.
  let moved: { idx: number; from: string; to: string } | null = null;
  let focused: { idx: number; crop: NonNullable<State["crop"]> } | null = null; // the zoom a commit opened with, to go back to it
  /** Compares a commit with its parent on the real page, zoomed to the parts it changed (all of it when it changed most of the
   * page), on the page it changes (`page`, or the one it changes; see openOn). */
  async function pickCommit(idx: number, page?: string): Promise<void> {
    const here = commitRows(d, st.vp).find((r) => r.index === idx);
    if (!here) return;
    const ps = await workOut(here, st);
    const hits = ps.flatMap((p) => (p.stats ? [{ page: p.page, changed: ranked(p.stats) }] : [])).filter((h) => h.changed.length > 0);
    const to = page ?? openOn(hits.map((h) => h.page), st.page, hits.filter((h) => h.changed.every((c) => c.key === PAGE)).map((h) => h.page));
    const p = ps.find((x) => x.page === to);
    if (!p) return;
    const { dd, row, stats: pcts } = p;
    const parts = Object.entries(pcts ?? {}).filter(([k, v]) => k !== PAGE && v !== null).length;
    const srcs = row.parent ? [row.parent, row.key] : [row.key];
    const shot = dd.shots[row.key]?.[st.vp];
    const focus = pcts && shot ? focusOn(ranked(pcts).map((c) => c.key), parts, srcs.flatMap((x) => dd.sections[x]?.[st.vp] ?? []), { w: shot.w, h: shot.h }) : null;
    moved = to !== st.page && page === undefined ? { idx: row.index, from: st.page, to } : null;
    focused = focus ? { idx: row.index, crop: focus } : null;
    set({ ...(to !== st.page ? { page: to } : {}), commit: row.index, a: row.parent ?? row.key, b: row.key, picks: srcs, sel: null, crop: focus });
  }
  /** The commit list, then each entry's changes as they are worked out (a part at a time, so the page stays usable). The commits
   * with no visible change are folded into one line at the end, which opens. */
  async function renderCommits(est: State): Promise<void> {
    const rows = commitRows(d, est.vp).filter((r) => r.index !== 0); // the base is the "before" picture, not a commit to review
    commitsEl.hidden = rows.length === 0 || st.setup;
    if (rows.length === 0) return;
    const hw = all.historyWidths;
    if (hw && !hw.includes(est.vp)) {
      commitJob++; // a list still being worked out for another width stops
      const beside = d.sources.filter((s) => rangeRows(d, s, est.vp).length === 0 && latestKey(d, s, est.vp) !== undefined); // the design, where it is at this width
      commitsEl.innerHTML = `<div class="chead"><h2 data-fold="commits" role="button" tabindex="0" aria-expanded="${!shut.has("commits")}">Commits</h2></div><p class="hint">This copy keeps each commit's changes at ${esc(hw.join(" and ") || "no width")}. At ${esc(est.vp)} it has only before and proposed${beside.length > 0 ? `, beside ${esc(beside.join(", "))}` : ""}.</p>`;
      return;
    }
    const keep = commitsEl.querySelector(".clist")?.scrollTop ?? 0;
    const unchanged = (r: CommitRow): boolean => entryText(r, est).none;
    // Only changed: the commits with no visible change drop out (the open one stays); else every commit, in order.
    const shown = onlyChanged ? rows.filter((r) => !unchanged(r) || r.index === est.commit) : rows;
    const rowHtml = (r: CommitRow): string => {
      const href = linkOf(r);
      const t = entryText(r, est);
      return `<div class="crow${r.index === est.commit ? " on" : ""}${t.none ? " quiet" : ""}" data-idx="${r.index}" role="button" tabindex="0" data-viz-id="commit-${r.index}" data-label="${esc(commitName(r.index, r.subject))}"><span class="cn">${r.index === 0 ? "base" : `#${r.index}`}</span><span class="cm" title="${esc(r.subject)}">${esc(r.subject.replace(/^\(base\)\s*/u, ""))}</span>${href ? `<a class="code" href="${esc(href)}" target="_blank" rel="noopener">code</a>` : "<span></span>"}<span class="cs${t.none ? " none" : ""}" data-cs="${r.index}">${entryHtml(t)}</span></div>`;
    };
    commitsEl.innerHTML = `<div class="chead"><h2 data-fold="commits" role="button" tabindex="0" aria-expanded="${!shut.has("commits")}">Commits</h2><span class="hint">${shown.length === rows.length ? rows.length : `${shown.length} of ${rows.length}`}</span><label class="conly"><input type="checkbox" id="onlychanged"${onlyChanged ? " checked" : ""}> Only commits with visible changes at ${esc(est.vp)}</label></div>
      <div class="clist">${shown.map((r) => rowHtml(r)).join("")}</div>`;
    const list = need(".clist", commitsEl);
    list.scrollTop = keep;
    list.querySelector(".crow.on")?.scrollIntoView({ block: "nearest" });
    const job = ++commitJob;
    const before = shown.map((r) => r.index).join();
    for (const row of rows) {
      // oxlint-disable-next-line no-await-in-loop -- one commit at a time
      await workOut(row, est);
      if (job !== commitJob) return;
      const cell = commitsEl.querySelector<HTMLElement>(`[data-cs="${row.index}"]`);
      const t = entryText(row, est);
      if (cell) {
        cell.innerHTML = entryHtml(t);
        cell.classList.toggle("none", t.none);
      }
    }
    // Now that every commit is worked out, the ones with no change drop out when only changed ones are shown: draw it once more.
    if (onlyChanged && rows.filter((r) => !unchanged(r) || r.index === est.commit).map((r) => r.index).join() !== before) renderCommits(est).catch(console.error);
  }
  commitsEl.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest("a") || t.closest("label")) return;
    const row = t.closest<HTMLElement>(".crow");
    if (row) pickCommit(Number(row.dataset["idx"])).catch(console.error);
  });
  commitsEl.addEventListener("keydown", (e) => {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>(".crow") : null;
    if (row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      pickCommit(Number(row.dataset["idx"])).catch(console.error);
    }
  });
  commitsEl.addEventListener("change", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.id !== "onlychanged") return;
    onlyChanged = t.checked;
    try {
      localStorage.setItem("visual-diff-only-changed", onlyChanged ? "1" : "");
    } catch {
      // no storage: it holds for this visit only
    }
    renderCommits(effective(d, st).st).catch(console.error);
  });

  // ---- popovers: History (every capture, ticked to join the comparison) and Export (this view as one file).

  let pop: { id: string; anchor: string; render: () => void } | null = null;
  function closePop(): boolean {
    if (!pop) return false;
    pop = null;
    document.querySelector("#pop")?.remove();
    return true;
  }
  function openPop(id: string, anchor: HTMLElement, render: (el: HTMLElement) => void): void {
    const was = pop?.id;
    closePop();
    if (was === id) return;
    const el = Object.assign(document.createElement("div"), { id: "pop", className: "pop" });
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    el.style.top = `${r.bottom + 6}px`;
    el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 560))}px`;
    pop = { id, anchor: anchor.id, render: () => render(el) };
    pop.render();
  }
  document.addEventListener("pointerdown", (e) => {
    const t = e.target;
    if (!pop || !(t instanceof Node)) return;
    if (!document.querySelector("#pop")?.contains(t) && !document.querySelector(`#${pop.anchor}`)?.contains(t)) closePop();
  });

  /** Every capture at this page and width, per source, newest first, with a tick to bring it into the comparison. */
  function renderHistory(el: HTMLElement): void {
    const now = new Date();
    const groups = d.sources.map((src) => {
      const keys = historyKeys(d.items, (k) => parseKey(k).source === src && d.shots[k]?.[st.vp] !== undefined, (k) => d.shots[k]?.[st.vp]?.commit?.index).toReversed();
      const runs = keys.map((k) => parseKey(k).run);
      const rows = keys.map((k, i) => {
        const shot = d.shots[k]?.[st.vp];
        const on = st.picks.includes(k);
        const thumb = !shot?.img ? `<span class="nothumb">not in this copy</span>` : tiledIndex(shot.img) === null ? `<img src="${esc(shot.img)}" alt="" loading="lazy">` : `<img data-tiled="${esc(shot.img)}" alt="">`;
        const title = shot?.commit ? commitName(shot.commit.index, shot.commit.subject) : timeLabel(parseKey(k).run, runs, now);
        const from = shot?.from.startsWith("file:") ? decodeURIComponent(shot.from.split("/").pop() ?? "") : (shot?.from ?? "");
        return `<div class="hrow"><label><input type="checkbox" data-k="${esc(k)}"${on ? " checked" : ""} aria-label="Compare ${esc(src)} ${esc(title)}"><span class="th">${thumb}</span><span class="hl"><b>${esc(title)}</b>${i === 0 ? ' <span class="badge">newest</span>' : ""}<span class="hint">${esc(from)}</span></span></label>${api ? `<button type="button" data-del="${esc(k)}" title="Delete this capture of ${esc(src)} (every page and width of that run)" aria-label="Delete this capture">✕</button>` : ""}</div>`;
      });
      return rows.length > 0 ? `<h4 style="--sc:${COLORS[d.all.sources.indexOf(src) % COLORS.length]}">${esc(src)} <span class="hint">${rows.length}</span></h4>${rows.join("")}` : "";
    });
    el.innerHTML = `<h3>History · ${esc(d.page)} · ${esc(st.vp)}</h3><p class="hint">Every capture is kept. Tick the ones to compare: side shows all ticked, flip cycles through them, and swipe and diff take two (choose Left and Right above).</p>${groups.join("") || '<p class="hint">Nothing captured at this width.</p>'}`;
    fillTiled(el);
    for (const box of $$<HTMLInputElement>("input[data-k]", el))
      // oxlint-disable-next-line eslint/no-loop-func -- reads st when the box is ticked, not when the loop runs: st is replaced by every set()
      box.addEventListener("change", () => {
        const k = box.dataset["k"] ?? "";
        const picks = box.checked ? [...st.picks.filter((x) => x !== k), k] : st.picks.filter((x) => x !== k);
        // Left and right stay unless they are no longer on offer; then they are the first two ticked.
        const offered = new Set([...picks, ...latestKeys(d, st.vp)]);
        const [p0 = st.a, p1 = p0] = picks;
        set({ picks, a: offered.has(st.a) ? st.a : p0, b: offered.has(st.b) ? st.b : p1 });
      });
    for (const del of $$<HTMLButtonElement>("button[data-del]", el))
      del.addEventListener("click", () => {
        if (del.dataset["armed"] !== "1") {
          del.dataset["armed"] = "1";
          del.textContent = "Delete?";
          return;
        }
        const { source, run } = parseKey(del.dataset["del"] ?? "");
        closePop();
        start({ prune: { source, runs: [run] } }).catch(console.error);
      });
  }

  /** Export: this comparison as one HTML file, cut to the chosen pages, widths and captures, with its size shown first. */
  function renderExport(el: HTMLElement): void {
    const box = (name: string, value: string, on: boolean, text: string): string => `<label><input type="checkbox" data-ex="${name}" value="${esc(value)}"${on ? " checked" : ""}> ${esc(text)}</label>`;
    // A comparison with a git range exports as commits: each with only the parts it changed, at the widths chosen (1920 and 390 to start).
    const ranged = Object.values(all.shots).some((byPage) => Object.values(byPage).some((byVp) => Object.values(byVp).some((x) => x.commit)));
    const small = all.viewports.filter((v) => v === "1920" || v === "390");
    const startWidths = ranged && small.length > 0 ? small : all.viewports;
    el.innerHTML = `<h3>Export</h3><p class="hint">One HTML file with the screenshots inside. It opens from disk with no server, with side, flip, swipe, diff, crop and the parts rail working; Setup is read only.</p>
      <fieldset><legend>Pages</legend>${all.pages.map((p) => box("page", p, true, p)).join("")}</fieldset>
      <fieldset><legend>Widths</legend>${all.viewports.map((v) => box("vp", v, startWidths.includes(v), v)).join("")}</fieldset>
      ${ranged ? `<fieldset><legend>Commits</legend><label><input type="checkbox" id="excommits" checked> Only the parts each commit changed, beside its parent: small enough to attach to a merge request</label>
        <div class="exhist"><span>Each commit's changes at</span>${all.viewports.map((v) => box("hist", v, startWidths.includes(v), v)).join("")}</div>
        <p class="hint">The other widths keep only the endpoints: before, proposed and the design.</p></fieldset>` : ""}
      <fieldset><legend>Captures</legend>
        <label><input type="radio" name="exh" value="ticked" checked> The newest of each source, and the ones ticked now</label>
        <label><input type="radio" name="exh" value="all"> Every capture in the history</label></fieldset>
      <label><input type="checkbox" id="exstart" checked> Open it on this view</label>
      <label><input type="checkbox" id="exfit"> Fit under 10 MiB (GitLab's and Slack's limit): WebP at the highest quality that fits, never scaled</label>
      ${ranged ? `<label class="exq">Endpoints (design, before, proposed) at WebP quality <input type="number" id="exq" min="20" max="90" step="1" placeholder="auto"> <span class="hint">empty: one quality for all; a number: the history gets the highest that fits beside it</span></label>` : ""}
      <p class="hint" id="exsize">Working out the size…</p>
      <div class="actions"><button type="button" class="primary" id="exgo">Download ${esc(all.name)}.html</button><button type="button" id="exx">Close</button></div>`;
    const chosen = (name: string): string[] => $$<HTMLInputElement>(`input[data-ex="${name}"]`, el).filter((x) => x.checked).map((x) => x.value);
    /** The widths that keep each commit's changes: the ones ticked that are also exported. */
    const historyWidths = (): string[] => chosen("hist").filter((v) => chosen("vp").includes(v));
    const options = (dry: boolean, commits?: Record<string, Record<string, string[]>>): Record<string, unknown> => {
      const pages = chosen("page");
      const q = el.querySelector<HTMLInputElement>("#exq")?.value.trim();
      const { setup: _setup, ...view } = st;
      return {
        pages,
        viewports: chosen("vp"),
        history: need<HTMLInputElement>('input[name="exh"][value="all"]', el).checked,
        keys: [...new Set([...st.picks, st.a, st.b])],
        ...(commits ? { commits, historyWidths: historyWidths() } : {}),
        ...(q && need<HTMLInputElement>("#exfit", el).checked ? { endpointQuality: Number(q) } : {}),
        ...(need<HTMLInputElement>("#exfit", el).checked ? { maxSize: FIT_BYTES } : {}),
        ...(need<HTMLInputElement>("#exstart", el).checked && pages.includes(st.page) && chosen("vp").includes(st.vp) ? { start: view } : {}),
        dry,
      };
    };
    const url = `${API}${encodeURIComponent(all.name)}/export`;
    /** What each commit changed at the chosen pages and widths: worked out here, from the screenshots, a part at a time. */
    const changes = async (): Promise<Record<string, Record<string, string[]>> | undefined> => {
      if (!ranged || !need<HTMLInputElement>("#excommits", el).checked) return undefined;
      const out: Record<string, Record<string, string[]>> = {};
      const todo = chosen("page").flatMap((page) => historyWidths().map((vp) => ({ page, vp, dd: pageData(all, page) })));
      const total = todo.reduce((n, t) => n + commitRows(t.dd, t.vp).length, 0);
      let n = 0;
      for (const { page, vp, dd } of todo) {
        for (const row of commitRows(dd, vp)) {
          // oxlint-disable-next-line no-await-in-loop -- one commit at a time, so the page stays usable
          const rowStats = await commitStats(dd, { ...st, vp }, row);
          (out[`${page}|${vp}`] ??= {})[String(row.index)] = rowStats ? ranked(rowStats).map((c) => c.key) : [];
          need("#exsize", el).textContent = `Working out what each commit changed… ${++n} of ${total}`;
        }
      }
      return out;
    };
    const post = async (dry: boolean): Promise<Response> => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(options(dry, await changes())) });
    const go = need<HTMLButtonElement>("#exgo", el);
    let timer = 0;
    const size = (): void => {
      clearTimeout(timer);
      need("#exsize", el).textContent = need<HTMLInputElement>("#exfit", el).checked ? "Finding the highest quality that fits (a minute the first time)…" : "Working out the size…";
      timer = window.setTimeout(() => {
        post(true)
          // oxlint-disable-next-line typescript/promise-function-async -- passes the promise through: async would need a redundant await, which return-await and require-await forbid
          .then((r) => r.json())
          .then((j: { bytes?: number; images?: number; quality?: { endpoint: number; history: number } | null; error?: string }) => {
            const q = j.quality;
            const how = !q ? "" : q.endpoint === q.history ? `, as WebP quality ${q.endpoint}` : `, as WebP: endpoints at quality ${q.endpoint}, history at ${q.history}`;
            need("#exsize", el).textContent = j.bytes === undefined ? (j.error ?? "Couldn't work out the size.") : `About ${(j.bytes / 1048576).toFixed(1)} MB, ${j.images ?? 0} screenshot${j.images === 1 ? "" : "s"}${how}${j.bytes > FIT_BYTES ? " (Slack previews a file inline only up to 10 MB)" : ""}.`;
            go.disabled = j.bytes === undefined || !(chosen("page").length > 0 && chosen("vp").length > 0); // no size: it can't be built as chosen
          })
          .catch(() => {
            need("#exsize", el).textContent = "The visual-diff-viz API isn't answering: start it with  node compare.ts serve";
            go.disabled = true;
          });
      }, 250);
    };
    el.addEventListener("change", size);
    size();
    need("#exx", el).addEventListener("click", () => {
      closePop();
    });
    go.addEventListener("click", () => {
      go.disabled = true;
      go.textContent = "Building…";
      post(false)
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the error body is JSON from our own API, or {} when it is not
        .then(async (r) => (r.ok ? { blob: await r.blob(), fit: r.headers.get("x-visual-diff-fit") } : Promise.reject(new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`))))
        .then(({ blob, fit }) => {
          const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${all.name}.html` });
          document.body.append(a);
          a.click();
          a.remove();
          if (!fit) {
            closePop();
            return;
          }
          // A fitted copy stays open on how it was fitted: the quality, and how far that moved the % different.
          need("#exsize", el).textContent = `Downloaded, ${decodeURIComponent(fit)}.`;
          go.textContent = `Download ${all.name}.html`;
          go.disabled = false;
        })
        .catch((e: unknown) => {
          go.disabled = false;
          go.textContent = `Download ${all.name}.html`;
          need("#exsize", el).textContent = `Export failed: ${e instanceof Error ? e.message : String(e)}`;
        });
    });
  }
  const exportBtn = need<HTMLButtonElement>("#exportbtn");
  if (location.protocol === "file:") exportBtn.hidden = true; // a copy can't make another
  else exportBtn.disabled = true; // until the API answers
  exportBtn.addEventListener("click", () => openPop("export", exportBtn, renderExport));

  need("#setup").addEventListener("click", () => set({ setup: !st.setup }));

  let api: boolean | null = null; // null until the first answer
  const status = need("#status");
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.classList.toggle("bad", bad);
  };
  type Reply = { job: Job | null; error?: string; busy?: boolean };
  /** GET the comparison's run state, or POST a run; an error reply throws its message. */
  async function call(body?: unknown): Promise<Reply> {
    const url = API + encodeURIComponent(all.name);
    const res = await (body === undefined
      ? fetch(url)
      : fetch(`${url}/run`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }));
    const raw: unknown = await res.json();
    // The API is ours (compare.ts serve), so its JSON is trusted to have this shape.
    const out: Reply = { job: null, ...(typeof raw === "object" && raw !== null ? raw : {}) };
    if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
    return out;
  }
  /** Follows a run until it ends: its latest line in the header, then a reload onto the new captures. */
  async function follow(): Promise<void> {
    const { job } = await call();
    if (!job) return;
    if (!job.done) {
      say(`Working… ${job.lines.at(-1) ?? ""}`);
      setTimeout(() => {
        follow().catch((e: unknown) => say(String(e), true));
      }, 1000);
      return;
    }
    if (job.error) say(`Failed: ${job.error}`, true);
    else if (sessionStorage.getItem("pc-waiting") === all.name) {
      sessionStorage.removeItem("pc-waiting");
      location.reload();
    }
  }
  async function start(body: unknown): Promise<void> {
    try {
      await call(body);
      sessionStorage.setItem("pc-waiting", all.name);
      await follow();
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
    }
  }
  // The one-file copy can't reach this machine's API, so it doesn't try.
  (location.protocol === "file:" ? Promise.reject(new Error("file copy")) : call()).then(
    (r) => {
      api = true;
      exportBtn.disabled = false;
      if (r.job && !r.job.done) follow().catch(console.error);
      if (st.setup) draw();
    },
    () => {
      api = false;
      exportBtn.title = "Export needs the visual-diff-viz API: start it with  node compare.ts serve";
      if (st.setup) draw();
    },
  );

  function draw(): void {
    d = pageData(all, st.page);
    need("#title").textContent = need("#title").title = `Visual diff · ${all.name}${all.pages.length > 1 ? ` · ${st.page}` : ""}`;
    document.title = `Visual diff · ${all.name}`;
    const { st: est, note } = effective(d, st);
    setNames(d, est, st);
    controls(d, st, set, (anchor) => openPop("history", anchor, renderHistory));
    rail(++railId, est).catch(console.error);
    stage(++stageId, est, note).catch(console.error);
    renderCommits(est).catch(console.error);
    if (pop?.id === "history") pop.render(); // its ticks follow the state
  }

  draw();
}

if (data) boot(data);
else window.VISUAL_DIFF_STATS = {};
