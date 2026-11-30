// The page-compare viewer. data.js (written by page-compare-viz) holds the captures and their sections;
// everything here is drawn from it, and the % different is computed in the page from the screenshots' pixels.
import { $$, esc, loadHash, need, saveHash } from "@viz/kit";

type Section = { key: string; label: string; top: number; height: number };
type Shot = { img: string; w: number; h: number; from: string; at: string };
type Data = {
  name: string;
  path: string;
  sources: string[];
  viewports: string[];
  shots: Record<string, Record<string, Shot>>;
  sections: Record<string, Record<string, Section[]>>;
  rows: Record<string, { key: string; label: string }[]>;
  notes: Record<string, string>;
  focus: string | null;
  config?: Config; // compare.json as it was on the run that wrote this page (missing on pages made before it was added)
  configFile?: string;
};
// compare.json (lib/config.ts has the rules). Every source is captured once and kept.
type Config = {
  path: string;
  sources: Record<string, string>;
  pairs: Record<string, string>;
  viewports: string[];
  headings: string;
  notes: Record<string, string>;
};
type Job = { name: string; lines: string[]; done: boolean; error: string | null };
// page-compare-viz's API (compare.ts serve). Up: Setup edits and Recapture works. Down, or in the one-file copy: read only.
const API = "http://127.0.0.1:5190/api/";
type Mode = "side" | "flip" | "swipe" | "diff";
// a, b: swipe and diff's left and right. picks: the sources side and flip show, in the order they were ticked.
// sel: the checked sections, in any order; null means all of them, which is exactly the whole page.
type State = {
  a: string;
  b: string;
  picks: string[];
  mode: Mode;
  vp: string;
  sel: string[] | null;
  setup: boolean;
};

declare global {
  interface Window {
    PAGE_COMPARE?: Data;
    PAGE_COMPARE_STATS?: Record<string, number | null>;
  }
}

const PAGE = "__page";
const MODES: Mode[] = ["side", "flip", "swipe", "diff"];
// Side and flip show any number of sources; swipe and diff need exactly a left and a right.
const multi = (m: Mode): boolean => m === "side" || m === "flip";
/** The two sources the rail's bars compare: swipe and diff's left and right, or the first two ticked in side and flip. */
function pairOf(st: State): [string, string] | null {
  if (!multi(st.mode)) return [st.a, st.b];
  const [x, y] = st.picks;
  return x !== undefined && y !== undefined ? [x, y] : null;
}
// A pixel counts as different when its red, green and blue differences add up past this (out of 765):
// JPEG noise and font antialiasing stay under it, a real colour or position change does not.
const THRESHOLD = 60;

// One colour per source, in data.sources order, used for its buttons, captions, swipe track and flip border.
const COLORS = ["#e3a64b", "#3fc1b0", "#b48cf2", "#6cb6ff", "#f47067", "#8ddb8c"];
const color = (d: Data, src: string): string =>
  COLORS[Math.max(0, d.sources.indexOf(src)) % COLORS.length] ?? "#888";

const data = window.PAGE_COMPARE;
const pixels = new Map<string, ImageData>(); // "<source>|<viewport>" -> full-page pixels
const stats = new Map<string, number | null>(); // "<a>|<b>|<vp>|<key>" -> % different

/** The sources side and flip start with: the linked ones that still exist, each once (the first two by default; every
 * one for a link to the old "all" view). */
function firstPicks(d: Data, h: { mode?: string; picks?: string[] }): string[] {
  const want = h.mode === "all" ? d.sources : (h.picks ?? d.sources.slice(0, 2));
  return want.filter((s, i) => d.sources.includes(s) && want.indexOf(s) === i);
}

function initial(d: Data): State {
  // key: one section, from links made before sel. mode "all": the old view of every source, now side with all ticked.
  const h = loadHash<Partial<Omit<State, "mode">> & { mode?: string; key?: string }>();
  const [s0 = "", s1 = s0] = d.sources;
  const focusRow = d.focus
    ? d.rows[d.viewports[0] ?? ""]?.find((r) =>
        r.label.toLowerCase().includes((d.focus ?? "").toLowerCase()),
      )
    : undefined;
  return {
    a: h.a && d.sources.includes(h.a) ? h.a : s0,
    b: h.b && d.sources.includes(h.b) ? h.b : s1,
    picks: firstPicks(d, h),
    mode: MODES.find((m) => m === h.mode) ?? "side",
    vp: h.vp && d.viewports.includes(h.vp) ? h.vp : (d.viewports[0] ?? "desktop"),
    setup: h.setup === true,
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
  const id = `${src}|${vp}`;
  const have = pixels.get(id);
  if (have) return have;
  const shot = d.shots[src]?.[vp];
  if (!shot) return null;
  const img = new Image();
  img.src = shot.img;
  try {
    await img.decode();
  } catch {
    return null;
  }
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, c.width, c.height);
  pixels.set(id, px);
  return px;
}

/** The rectangle a section covers in one source's screenshot, or null when that source has no such section. */
function rect(
  d: Data,
  src: string,
  vp: string,
  key: string,
): { top: number; height: number } | null {
  const shot = d.shots[src]?.[vp];
  if (!shot) return null;
  if (key === PAGE) return { top: 0, height: shot.h };
  const s = d.sections[src]?.[vp]?.find((x) => x.key === key);
  return s ? { top: s.top, height: s.height } : null;
}

function crop(px: ImageData, r: { top: number; height: number }): ImageData {
  const top = Math.max(0, Math.min(r.top, px.height));
  const h = Math.max(1, Math.min(r.height, px.height - top));
  return new ImageData(px.data.slice(top * px.width * 4, (top + h) * px.width * 4), px.width, h);
}

/**
 * One source's ticked sections, in page order, joined edge to edge: what that source's page looks like with only those
 * sections, so every view compares the pages as they really run. A source with none of them gets null.
 */
function stacked(
  d: Data,
  src: string,
  vp: string,
  px: ImageData | null,
  sel: string[] | null,
): ImageData | null {
  if (!px) return null;
  const keys = new Set(
    (d.rows[vp] ?? []).filter((r) => sel === null || sel.includes(r.key)).map((r) => r.key),
  );
  const parts = (d.sections[src]?.[vp] ?? [])
    .filter((s) => keys.has(s.key))
    .toSorted((a, b) => a.top - b.top)
    .map((s) => crop(px, s));
  const total = parts.reduce((n, p) => n + p.height, 0);
  if (total === 0) return null;
  const out = new ImageData(px.width, total);
  let y = 0;
  for (const p of parts) {
    out.data.set(p.data, y * px.width * 4);
    y += p.height;
  }
  return out;
}

const MAX_SHIFT = 24; // px: a section that only moved this far up or down is aligned before it's compared

/** Whether pixel (x, ya) of a and (x, yb) of b differ; a row outside either image always differs. */
function differs(a: ImageData, b: ImageData, x: number, ya: number, yb: number): boolean {
  if (ya < 0 || yb < 0 || ya >= a.height || yb >= b.height) return true;
  const ia = (ya * a.width + x) * 4;
  const ib = (yb * b.width + x) * 4;
  const d =
    Math.abs((a.data[ia] ?? 0) - (b.data[ib] ?? 0)) +
    Math.abs((a.data[ia + 1] ?? 0) - (b.data[ib + 1] ?? 0)) +
    Math.abs((a.data[ia + 2] ?? 0) - (b.data[ib + 2] ?? 0));
  return d > THRESHOLD;
}

/** The vertical offset of b against a, within ±MAX_SHIFT, that makes a sample of their pixels agree most. */
export function bestShift(a: ImageData, b: ImageData): number {
  const w = Math.min(a.width, b.width);
  const h = Math.max(a.height, b.height);
  let best = 0;
  let bestN = Infinity;
  for (let dy = -MAX_SHIFT; dy <= MAX_SHIFT; dy++) {
    let n = 0;
    // A sparse sample (1 pixel in 48) is enough to find the shift, and keeps a whole page under a second.
    for (let y = 0; y < h; y += 6)
      for (let x = 0; x < w; x += 8) if (differs(a, b, x, y, y + dy)) n++;
    if (n < bestN || (n === bestN && Math.abs(dy) < Math.abs(best))) [best, bestN] = [dy, n];
  }
  return best;
}

/** % of pixels that differ once b is aligned to a (rows only one side has count as different), and the heatmap. */
/** Just the % of pixels that differ once aligned: what the rail needs, without painting a heatmap it would throw away. */
export function pctDiff(a: ImageData, b: ImageData): number {
  const shift = bestShift(a, b);
  const w = Math.min(a.width, b.width);
  const h = Math.max(a.height, b.height);
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (differs(a, b, x, y, y + shift)) n++;
  return (100 * n) / (w * h);
}

/**
 * % of pixels that differ once b is aligned to a, and the heatmap: the right-hand source faded, with every pixel that
 * differs painted solid red, so what changed reads at the exact pixel.
 */
export function diff(a: ImageData, b: ImageData): { pct: number; heat: ImageData; shift: number } {
  const shift = bestShift(a, b);
  const w = Math.min(a.width, b.width);
  const h = Math.max(a.height, b.height);
  const heat = new ImageData(w, h);
  let n = 0;
  for (let y = 0; y < h; y++) {
    const yb = Math.min(b.height - 1, Math.max(0, y + shift));
    for (let x = 0; x < w; x++) {
      let px: [number, number, number, number];
      if (differs(a, b, x, y, y + shift)) {
        n++;
        px = [230, 30, 30, 255];
      } else {
        const ib = (yb * b.width + x) * 4;
        const g = ((b.data[ib] ?? 0) + (b.data[ib + 1] ?? 0) + (b.data[ib + 2] ?? 0)) / 3;
        const v = 255 - Math.round((255 - g) * 0.35);
        px = [v, v, v, 255];
      }
      heat.data.set(px, (y * w + x) * 4);
    }
  }
  return { pct: (100 * n) / (w * h), heat, shift };
}

async function pairPct(d: Data, st: State, key: string): Promise<number | null> {
  const id = `${st.a}|${st.b}|${st.vp}|${key}`;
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
let flipKey: (() => void) | null = null;

function missing(st: State, src: string): HTMLElement {
  const e = document.createElement("div");
  e.className = "empty";
  e.textContent =
    st.sel === null ? `${src} has no capture here` : `${src} has none of the checked sections`;
  return e;
}

function caption(d: Data, st: State, src: string): string {
  const shot = d.shots[src]?.[st.vp];
  const style = `style="--sc:${color(d, src)}"`;
  if (!shot)
    return `<div class="cap" ${style}><b>${esc(src)}</b> <span class="hint">not captured</span></div>`;
  const file = shot.from.startsWith("file:");
  const from = file ? decodeURIComponent(shot.from.split("/").pop() ?? "") : shot.from;
  const where = file
    ? `<span class="hint">${esc(from)}</span>`
    : `<a href="${esc(shot.from)}" target="_blank" rel="noopener">${esc(from)}</a>`;
  return `<div class="cap" ${style}><b>${esc(src)}</b> ${where}</div>`;
}

function showSide({ st, el, views }: Ctx): void {
  const grid = document.createElement("div");
  grid.className = "grid";
  grid.style.gridTemplateColumns = `repeat(${Math.min(4, st.picks.length)}, minmax(0, 1fr))`;
  for (const s of st.picks) grid.append(views.get(s) ?? missing(st, s));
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
function track(d: Data, left: string, right: string | null): HTMLElement {
  const t = document.createElement("div");
  t.className = "track";
  t.setAttribute("aria-hidden", "true");
  t.innerHTML = right
    ? `<div class="seg left" style="--sc:${color(d, left)};width:50%"><span>◀ ${esc(left)}</span></div><div class="seg right" style="--sc:${color(d, right)}"><span>${esc(right)} ▶</span></div>`
    : `<div class="seg full" style="--sc:${color(d, left)}"><span>${esc(left)}</span></div>`;
  return t;
}

function showSwipe({ d, st, el, views }: Ctx): void {
  const ca = views.get(st.a);
  const cb = views.get(st.b);
  if (!ca || !cb) return;
  const frame = document.createElement("div");
  frame.className = "swipeframe";
  frame.dataset["vizId"] = "swipe";
  frame.dataset["label"] = `Swipe: ${st.a} left, ${st.b} right`;
  const bar = track(d, st.a, st.b);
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
    textContent: `Drag across the picture: ${st.a} is left of the line, ${st.b} right of it.`,
  });
  el.append(hint, frame);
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
  const flip = () => {
    const src = shown[i % shown.length] ?? "";
    const next = shown[(i + 1) % shown.length] ?? "";
    holder.style.setProperty("--sc", color(d, src));
    holder.dataset["label"] = `Flip: showing ${src}`;
    const pic = views.get(src);
    holder.replaceChildren(track(d, src, null), ...(pic ? [pic] : []));
    const more =
      shown.length > 1
        ? ` <span class="hint">· click the picture or press F for ${esc(next)}</span>`
        : "";
    label.innerHTML = `Showing <b style="--sc:${color(d, src)}">${esc(src)}</b>${more}`;
    i += 1;
  };
  holder.addEventListener("click", flip);
  flipKey = flip;
  flip();
  el.append(label, holder);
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
    innerHTML: `<span><i style="background:#e61e1e"></i>red: pixels that differ (${pct.toFixed(1)}%)</span>${shift ? `<span>${esc(st.b)} aligned ${Math.abs(shift)} px ${shift > 0 ? "up" : "down"} first</span>` : ""}<span><i style="background:#ccc"></i>same: ${esc(st.b)}, faded</span>`,
  });
  el.append(legend, toCanvas(heat));
}

const SHOW: Record<Mode, (c: Ctx) => void> = {
  side: showSide,
  swipe: showSwipe,
  flip: showFlip,
  diff: showDiff,
};

type Pick = {
  name: string; // the group's label; empty for none
  items: string[];
  on: string[]; // the pressed ones
  pick: (v: string) => void;
  tint?: (v: string) => string;
  face?: (v: string) => string; // the button's inner HTML; the value itself by default
  title?: (v: string) => string;
};

/** A labelled row of toggle buttons in `el`. */
function buttons(el: HTMLElement, id: string, p: Pick): void {
  el.innerHTML =
    (p.name ? `<span>${p.name}</span>` : "") +
    p.items
      .map(
        (v) =>
          `<button type="button"${p.tint ? ` style="--sc:${p.tint(v)}"` : ""} data-v="${esc(v)}" aria-pressed="${p.on.includes(v)}" data-viz-id="${id}-${esc(v)}" aria-label="${esc(p.name ? `${p.name}: ${v}` : v)}"${p.title ? ` title="${esc(p.title(v))}"` : ""}>${p.face ? p.face(v) : esc(v)}</button>`,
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

type Row = { key: string; label: string };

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
): string {
  const has = d.sources.filter((x) => rect(d, x, st.vp, r.key));
  const both = pair !== null && has.includes(pair[0]) && has.includes(pair[1]);
  const note = d.notes[r.label] ?? d.notes[r.key];
  const bar = both
    ? `<div class="bar"><i style="width:0"></i></div>`
    : has.length < d.sources.length
      ? `<div class="only">only in ${esc(has.join(", ") || "none")}</div>`
      : "";
  const solo =
    r.key === PAGE
      ? ""
      : `<button type="button" class="solo" title="Show only this section">only</button>`;
  return `<label class="row${r.key === PAGE ? " whole" : ""}" data-key="${esc(r.key)}" data-viz-id="row-${esc(r.key)}" data-label="${esc(r.label)}">
    <input type="checkbox"${checked ? " checked" : ""} aria-label="${esc(r.label)}"><span class="lab" title="${esc(r.label)}">${esc(short(r.label))}</span>${solo}<span class="pct">${both ? "…" : ""}</span>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}${bar}${note ? `<div class="note">${esc(note)}</div>` : ""}
  </label>`;
}

function railHtml(d: Data, st: State, pair: [string, string] | null, rows: Row[]): string {
  const n = rows.length;
  const k = st.sel === null ? n : rows.filter((r) => st.sel?.includes(r.key)).length;
  const sub =
    k === n
      ? `= all ${n} sections below, top to bottom`
      : k === 0
        ? "nothing checked: tick a section below"
        : `showing ${k} of ${n} sections below`;
  return (
    `<h2>${pair ? `Sections · ${esc(pair[0])} → ${esc(pair[1])}` : "Sections · tick two sources for the bars"}</h2>` +
    railRow(d, st, pair, { key: PAGE, label: "Whole page" }, k === n, sub) +
    `<div class="kids">${rows.map((r) => railRow(d, st, pair, r, st.sel === null || st.sel.includes(r.key), "")).join("")}</div>`
  );
}

const when = (iso: string | undefined): string =>
  iso
    ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
    : "not captured";

function capturedAt(d: Data, s: string): string {
  return d.viewports
    .map((v) => `<span class="at">${esc(v)}: ${esc(when(d.shots[s]?.[v]?.at))}</span>`)
    .join("<br>");
}

/** The setup as an editable form: what Save sends to the API. */
function setupForm(d: Data, cfg: Config): string {
  const sw = (s: string) => `<i class="sw" style="--sc:${color(d, s)}"></i>`;
  const srcRows = Object.entries(cfg.sources)
    .map(
      ([s, from]) =>
        `<tr data-row="source" data-orig="${esc(s)}"><td>${sw(s)}<input data-f="name" value="${esc(s)}" aria-label="Name"></td><td><input data-f="from" class="from" value="${esc(from)}" aria-label="URL or file"></td><td>${capturedAt(d, s)}</td><td><button type="button" data-act="remove">Remove</button></td></tr>`,
    )
    .join("");
  const pairs = Object.entries(cfg.pairs)
    .map(([a, b]) => `${a} = ${b}`)
    .join("\n");
  const vps = ["desktop", "phone"]
    .map(
      (v) =>
        `<label><input type="checkbox" data-f="vp" value="${v}"${cfg.viewports.includes(v) ? " checked" : ""}> ${v}</label>`,
    )
    .join(" ");
  return `<form class="setup" id="setupform">
    <h2>Setup</h2>
    <p class="hint">Each source is captured once and kept. For a fresh capture of a page, add it again as a new source (say "pr-1904 v2").</p>
    <table><thead><tr><th>Source</th><th>URL or file</th><th>Captured</th><th></th></tr></thead><tbody id="srcrows">${srcRows}</tbody></table>
    <button type="button" data-act="add">+ Add source</button>
    <dl>
      <dt><label for="f-path">Page path</label></dt><dd><input id="f-path" data-f="path" value="${esc(cfg.path)}" placeholder="/about-us/ (added to every URL source)"></dd>
      <dt>Viewports</dt><dd>${vps}</dd>
      <dt><label for="f-head">Sections start at</label></dt><dd><input id="f-head" data-f="headings" value="${esc(cfg.headings)}"><div class="hint">CSS selector. Takes effect for each source the next time it's captured.</div></dd>
      <dt><label for="f-pairs">Heading pairs</label></dt><dd><textarea id="f-pairs" data-f="pairs" rows="3" placeholder="Why us = Why Source Allies">${esc(pairs)}</textarea><div class="hint">One per line, for a section whose heading was renamed.</div></dd>
    </dl>
    <div class="actions"><button type="submit" class="primary">Save and rebuild</button><span class="hint">New sources, and any whose URL changed, are captured; the rest are kept.</span></div>
    <details><summary>compare.json${d.configFile ? ` · ${esc(d.configFile)}` : ""}</summary><pre>${esc(JSON.stringify(cfg, null, 2))}</pre></details>
  </form>`;
}

/** Reads the form back into a config, plus the renames that let a renamed source keep its captures. */
function readForm(
  form: HTMLElement,
  cfg: Config,
): { config: Config; renames: Record<string, string> } {
  const val = (el: ParentNode, f: string) =>
    el
      .querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[data-f="${f}"]`)
      ?.value.trim() ?? "";
  const config: Config = {
    ...cfg,
    path: val(form, "path"),
    headings: val(form, "headings"),
    sources: {},
    pairs: {},
    viewports: $$<HTMLInputElement>('[data-f="vp"]', form)
      .filter((x) => x.checked)
      .map((x) => x.value),
  };
  const renames: Record<string, string> = {};
  for (const row of $$("tr[data-row]", form)) {
    const name = val(row, "name");
    const orig = row.dataset["orig"];
    if (orig && orig !== name) renames[orig] = name;
    config.sources[name] = val(row, "from");
  }
  for (const line of val(form, "pairs").split("\n")) {
    const [a, b] = line.split("=").map((x) => x.trim());
    if (a && b) config.pairs[a] = b;
  }
  return { config, renames };
}

function setupHtml(d: Data, api: boolean | null): string {
  const cfg = d.config;
  if (cfg && api) return setupForm(d, cfg);
  const rows = d.sources
    .map(
      (s) =>
        `<tr><td><b style="--sc:${color(d, s)}"><i class="sw"></i>${esc(s)}</b></td><td class="from">${esc(cfg?.sources[s] ?? d.shots[s]?.[d.viewports[0] ?? ""]?.from ?? "")}</td><td>${capturedAt(d, s)}</td></tr>`,
    )
    .join("");
  const why =
    location.protocol === "file:"
      ? "This is a read-only copy."
      : "Read only: start the page-compare-viz API (node compare.ts serve) to edit this here.";
  return `<div class="setup">
    <h2>Setup</h2>
    <p class="hint">${api === null ? "Checking for the page-compare-viz API…" : esc(why)}</p>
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

/** An empty row for Setup's "+ Add source": captured on the next Save. */
const newSourceRow = (n: number): string =>
  `<tr data-row="source"><td><i class="sw" style="--sc:transparent"></i><input data-f="name" value="source ${n}" aria-label="Name"></td><td><input data-f="from" class="from" placeholder="https://… or ~/file.html" aria-label="URL or file"></td><td class="hint">not captured yet</td><td><button type="button" data-act="remove">Remove</button></td></tr>`;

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
function controls(d: Data, st: State, set: (patch: Partial<State>) => void): void {
  const tint = (s: string) => color(d, s);
  const title = (s: string) => d.config?.sources[s] ?? d.shots[s]?.[st.vp]?.from ?? s;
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
  });
  need<HTMLButtonElement>("#setup").setAttribute("aria-pressed", String(st.setup));
  const bar = need("#pickbar");
  bar.hidden = st.setup;
  bar.className = `pickbar${multi(st.mode) ? "" : " ends"}`;
  if (multi(st.mode)) {
    const host = document.createElement("div");
    host.className = "group";
    bar.replaceChildren(host);
    // Shown sources first, numbered in the order they appear; drag one onto another (or Alt+←/→) to move it there.
    const order = [...st.picks, ...d.sources.filter((s) => !st.picks.includes(s))];
    buttons(host, "pick", {
      name: "Show",
      items: order,
      on: st.picks,
      tint,
      title: (s) => (st.picks.includes(s) ? `${title(s)} · drag or Alt+←/→ to reorder` : title(s)),
      face: (s) => {
        const i = st.picks.indexOf(s);
        return i < 0 ? esc(s) : `<b class="ord">${i + 1}</b>${esc(s)}`;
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
      items: d.sources,
      on: [st.a],
      tint,
      title,
      pick: (a) => set({ a }),
    });
    buttons(right, "right", {
      name: "Right",
      items: d.sources,
      on: [st.b],
      tint,
      title,
      pick: (b) => set({ b }),
    });
  }
}

function boot(d: Data): void {
  let st = initial(d);
  addEventListener("keydown", (e) => {
    if (e.key === "f" && st.mode === "flip") flipKey?.();
  });
  // Sticky things (the rail, the swipe and flip tracks) sit just under the header, whose height wraps.
  const header = need(".top");
  new ResizeObserver(() =>
    document.documentElement.style.setProperty("--toph", `${header.offsetHeight}px`),
  ).observe(header);
  need("#title").textContent = `Page compare · ${d.name}${d.path ? ` · ${d.path}` : ""}`;
  document.title = `Page compare · ${d.name}`;

  const set = (patch: Partial<State>) => {
    st = { ...st, setup: false, ...patch };
    saveHash(st);
    draw();
  };

  async function rail(): Promise<void> {
    const el = need("#rail");
    const rows = d.rows[st.vp] ?? [];
    const all = rows.map((r) => r.key);
    const list = [{ key: PAGE, label: "Whole page" }, ...rows];
    const keepScroll = el.scrollTop;
    const pair = pairOf(st);
    el.innerHTML = railHtml(d, st, pair, rows);
    el.scrollTop = keepScroll;
    const whole = need<HTMLInputElement>(".whole input", el);
    whole.indeterminate = st.sel !== null && st.sel.length > 0 && st.sel.length < all.length;
    whole.addEventListener("change", () => set({ sel: whole.checked ? null : [] }));
    const toggle = (key: string, on: boolean): void => {
      const cur = new Set(st.sel ?? all);
      if (on) cur.add(key);
      else cur.delete(key);
      set({ sel: all.every((x) => cur.has(x)) ? null : all.filter((x) => cur.has(x)) });
    };
    for (const row of $$(".kids .row", el)) {
      const key = row.dataset["key"] ?? "";
      const box = need<HTMLInputElement>("input", row);
      box.addEventListener("change", () => toggle(key, box.checked));
      need("button.solo", row).addEventListener("click", (e) => {
        e.preventDefault(); // inside the label: don't also toggle the box
        set({ sel: [key] });
      });
    }
    const out: Record<string, number | null> = {};
    if (!pair) {
      window.PAGE_COMPARE_STATS = out;
      return;
    }
    const mine = { ...st, a: pair[0], b: pair[1] };
    const same = () => String(pairOf(st)) === String(pair) && st.vp === mine.vp;
    await pageLoaded();
    for (const r of list) {
      // oxlint-disable-next-line no-await-in-loop -- one section at a time, so each bar fills as soon as its diff is done
      const pct = await pairPct(d, mine, r.key);
      if (!same()) return; // the reader moved on
      out[r.key] = pct;
      const row = el.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(r.key)}"]`);
      if (!row || pct === null) continue;
      need(".pct", row).textContent = `${pct.toFixed(1)}%`;
      const bar = need(".bar i", row);
      bar.style.width = `${Math.max(1, Math.min(100, pct))}%`;
      bar.style.background = barColor(pct);
      row.dataset["label"] = `${r.label}: ${pct.toFixed(1)}% different`;
    }
    window.PAGE_COMPARE_STATS = out;
  }

  async function stage(): Promise<void> {
    const el = need("#stage");
    if (st.setup) {
      el.className = "stage";
      el.innerHTML = setupHtml(d, api);
      return;
    }
    const mine = { ...st };
    const want = multi(st.mode) ? st.picks : [st.a, st.b];
    const pxs = await Promise.all(
      want.map(async (s) => {
        const px = await loadPixels(d, s, mine.vp);
        return px;
      }),
    );
    const loaded = want.map((src, i) => {
      const img = stacked(d, src, mine.vp, pxs[i] ?? null, mine.sel);
      return img ? toCanvas(img) : null;
    });
    if (JSON.stringify(mine) !== JSON.stringify(st)) return;
    el.className = `stage${st.vp === "phone" ? " phone" : ""}`;
    el.innerHTML = "";
    // Flip names the source it shows in its own label; captions there would name sources it isn't showing.
    if (st.mode !== "flip" && want.length > 0) {
      const caps = document.createElement("div");
      caps.className = `caps${multi(st.mode) ? "" : " ends"}`;
      caps.style.gridTemplateColumns = `repeat(${Math.min(4, want.length)}, minmax(0, 1fr))`;
      caps.innerHTML = want.map((s) => caption(d, st, s)).join("");
      el.append(caps);
    }
    const views = new Map(want.map((s, i) => [s, loaded[i] ?? null]));
    const pairless = !multi(st.mode) && !(views.get(st.a) && views.get(st.b));
    if (pairless) el.append(missing(st, views.get(st.a) ? st.b : st.a));
    else SHOW[st.mode]({ d, st, el, views });
  }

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
    const url = API + encodeURIComponent(d.name);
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
    else if (sessionStorage.getItem("pc-waiting") === d.name) {
      sessionStorage.removeItem("pc-waiting");
      location.reload();
    }
  }
  async function start(body: unknown): Promise<void> {
    try {
      await call(body);
      sessionStorage.setItem("pc-waiting", d.name);
      await follow();
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
    }
  }
  need("#stage").addEventListener("click", (e) => {
    const t = e.target instanceof HTMLElement ? e.target : null;
    const act = t?.dataset["act"];
    if (act === "remove") t?.closest("tr")?.remove();
    if (act === "add")
      need("#srcrows").insertAdjacentHTML("beforeend", newSourceRow($$("tr[data-row]").length + 1));
  });
  need("#stage").addEventListener("submit", (e) => {
    e.preventDefault();
    const form = need("#setupform");
    if (!d.config) return;
    const { config, renames } = readForm(form, d.config);
    start({ config, renames }).catch(console.error);
  });
  // The one-file copy can't reach this machine's API, so it doesn't try.
  (location.protocol === "file:" ? Promise.reject(new Error("file copy")) : call()).then(
    (r) => {
      api = true;
      if (r.job && !r.job.done) follow().catch(console.error);
      if (st.setup) draw();
    },
    () => {
      api = false;
      if (st.setup) draw();
    },
  );

  function draw(): void {
    controls(d, st, set);
    rail().catch(console.error);
    stage().catch(console.error);
  }

  draw();
}

if (data) boot(data);
else window.PAGE_COMPARE_STATS = {};
