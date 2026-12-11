// imagecompare.ts — a changed image on the review page: before and after as side by side, flip, swipe or a
// diff heatmap, at true pixels with zoom and pan, drawn from git by blob SHA. The arithmetic is imageview.ts;
// this file is the markup, the pointers and the keys. Each picture sits in a stage of fixed size, so
// loading="lazy" holds off the hundreds of pictures far down a big commit's page.
import { esc } from "@viz/kit";
import { diff } from "@viz/kit/image-diff.js";
import { isClick, scaleLabel } from "@viz/kit/view-math.js";
import type { FileView, ImageSide } from "./contract.js";
import {
  type Card,
  MODES,
  MODE_LABEL,
  type Mode,
  type Side,
  type Size,
  diffScale,
  layout,
  newCard,
  nextMode,
  panBy,
  parseMode,
  pctLabel,
  place,
  setSplit,
  sizeNote,
  stepZoom,
  zoomTo,
} from "./imageview.js";
import { bytes, sizeChange } from "./stats.js";

const SIDES: Side[] = ["before", "after"];
// The mode and "same size" are the page's one setting each, kept in this browser (like wrap).
const MODE_KEY = "hunk-review:image-mode";
const MATCH_OFF = "hunk-review:image-match-off";
let mode: Mode = parseMode(localStorage.getItem(MODE_KEY));
let match = localStorage.getItem(MATCH_OFF) === null;
/** Each image's zoom, pan, flip side and divider, by its file's fingerprint; a re-render keeps them. */
const cards = new Map<string, Card>();
const cardOf = (fp: string): Card => cards.get(fp) ?? newCard();

const MODE_TITLE: Record<Mode, string> = {
  side: "both pictures next to each other",
  flip: "one at a time: click the picture or press f",
  swipe: "both stacked, drag the divider",
  diff: "the pixels that differ, in red",
};

/** A side's label line: name, pixel size (once loaded), bytes and the scale it is shown at. In the stage's tag as well as the figure's caption. */
const captionHtml = (label: Side, s: ImageSide): string =>
  `<b>${label}</b> <span class="px"></span> ${bytes(s.bytes)} <span class="shown"></span>`;

function figureHtml(f: FileView, label: Side, s: ImageSide): string {
  const path = label === "before" ? (f.oldPath ?? f.path) : f.path;
  const src = `api/blob?${new URLSearchParams({ repo: f.repo, blob: s.blob, path })}`;
  return `<figure class="img-side" data-side="${label}"><figcaption>${captionHtml(label, s)}</figcaption>
    <div class="img-slot"><img class="pending" loading="lazy" decoding="async" draggable="false" alt="${label}: ${esc(f.path)}" src="${esc(src)}"></div></figure>`;
}

/** The picture(s) of a changed image file: both sides, with the modes and the zoom, for a modified one; the one side when added or deleted. */
export function imageHtml(f: FileView): string {
  const { base, head } = f.image ?? {};
  const c = cardOf(f.fp);
  const change = base && head ? sizeChange(base.bytes, head.bytes) : "";
  const note = !base ? "added" : !head ? "deleted" : change ? `${change} file size` : "";
  const attrs = `data-cmp="${f.fp}" data-mode="${base && head ? mode : "side"}" data-flip="${c.after ? "after" : "before"}" style="--split:${c.split * 100}%"`;
  const k = `<output class="cmp-k" title="zoom: 100% is true pixels (1 image px = 1 CSS px)"></output>`;
  if (!base || !head) {
    const only = base ?? head;
    if (!only) return "";
    return `<div class="images cmp single${c.zoom === null ? "" : " zoomed"}" ${attrs}><div class="cmp-bar">${note ? `<span class="cmp-note">${note}</span>` : ""}${k}</div><div class="cmp-view">${figureHtml(f, base ? "before" : "after", only)}</div></div>`;
  }
  const modes = MODES.map(
    (m) =>
      `<button data-cmode="${m}" aria-pressed="${m === mode}" title="${MODE_LABEL[m]}: ${MODE_TITLE[m]} (m cycles)">${MODE_LABEL[m]}</button>`,
  ).join("");
  return `<div class="images cmp${c.zoom === null ? "" : " zoomed"}" ${attrs}>
    <div class="cmp-bar"><span class="cmp-group">${modes}</span>
      <span class="cmp-group"><button data-czoom="out" title="Zoom out (-)">−</button>${k}<button data-czoom="in" title="Zoom in (+)">+</button><button data-czoom="fit" title="Fit the whole picture (0)">Fit</button><button data-czoom="1" title="True pixels, 100% (1)">100%</button></span>
      <button class="cmp-match" data-cmatch aria-pressed="${match}" title="When the two sizes differ, show both at the same size by enlarging the smaller, so a resize's blur shows (M)">Same size</button>
      ${note ? `<span class="cmp-note">${note}</span>` : ""}<span class="cmp-size"></span></div>
    <div class="cmp-view">${figureHtml(f, "before", base)}${figureHtml(f, "after", head)}
      <figure class="img-side" data-side="diff"><div class="img-slot"></div></figure>
      <div class="cmp-tags"><span class="cmp-tag" data-side="before">${captionHtml("before", base)}</span><span class="cmp-tag" data-side="after">${captionHtml("after", head)}</span><span class="cmp-tag" data-side="diff"><b>different</b> <span class="pct"></span></span></div>
      <div class="cmp-split" data-csplit title="Drag to reveal before (left) and after (right)"><span>⇆</span></div></div></div>`;
}

// ---------- geometry ----------

const readyImg = (cmp: Element, side: Side): HTMLImageElement | null =>
  cmp.querySelector<HTMLImageElement>(`figure[data-side="${side}"] img[data-ready]`);
const natural = (img: HTMLImageElement | null): Size | undefined =>
  img ? { w: img.naturalWidth, h: img.naturalHeight } : undefined;

function geometry(cmp: Element) {
  const slot = cmp.querySelector<HTMLElement>(".img-slot");
  const stage = { w: slot?.clientWidth ?? 0, h: slot?.clientHeight ?? 0 };
  const sizes = {
    before: natural(readyImg(cmp, "before")),
    after: natural(readyImg(cmp, "after")),
  };
  return { stage, sizes, lay: layout(sizes.before, sizes.after, match) };
}

/** Draws the zoom and pan of every picture in a card, and the labels that say them. */
function apply(cmp: HTMLElement): void {
  const c = cardOf(cmp.dataset["cmp"] ?? "");
  const { stage, sizes, lay } = geometry(cmp);
  const note = sizeNote(sizes.before, sizes.after, match);
  cmp.classList.toggle("resized", note !== "");
  const size = cmp.querySelector(".cmp-size");
  if (size) size.textContent = note;
  if (stage.w === 0 || lay.full.w === 0) return;
  const p = place(c, lay.full, stage);
  cmp.classList.toggle("zoomed", c.zoom !== null);
  const k = cmp.querySelector(".cmp-k");
  if (k) k.textContent = `${c.zoom === null ? "fit · " : ""}${Math.round(p.k * 100)}%`;
  for (const side of SIDES) {
    const img = readyImg(cmp, side);
    if (!img) continue;
    const s = p.k * lay.scale[side];
    img.style.width = `${img.naturalWidth}px`;
    img.style.height = `${img.naturalHeight}px`;
    img.style.transform = `translate(${p.tx}px, ${p.ty}px) scale(${s})`;
    img.style.imageRendering = s >= 2 ? "pixelated" : "auto";
    for (const shown of cmp.querySelectorAll(`[data-side="${side}"] .shown`))
      shown.textContent = `· ${scaleLabel(img.naturalWidth, img.naturalWidth * s, c.zoom !== null)}`;
  }
  const heat = cmp.querySelector<HTMLCanvasElement>("canvas");
  if (heat) {
    const s = p.k / Number(heat.dataset["scale"] ?? 1); // the heatmap may be a shrunk copy of the picture
    heat.style.transform = `translate(${p.tx}px, ${p.ty}px) scale(${s})`;
    heat.style.imageRendering = s >= 2 ? "pixelated" : "auto";
  }
}

/** Changes a card's zoom or pan and redraws it. */
function withCard(cmp: HTMLElement, change: (c: Card, full: Size, stage: Size) => Card): void {
  const { stage, lay } = geometry(cmp);
  if (stage.w === 0 || lay.full.w === 0) return;
  const fp = cmp.dataset["cmp"] ?? "";
  cards.set(fp, change(cardOf(fp), lay.full, stage));
  apply(cmp);
}

const allCards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".cmp")];

function zoomCmd(cmp: HTMLElement, cmd: string): void {
  withCard(cmp, (c, full, stage) => {
    const [mx, my] = [stage.w / 2, stage.h / 2];
    if (cmd === "in") return stepZoom(c, full, stage, 1, mx, my);
    if (cmd === "out") return stepZoom(c, full, stage, -1, mx, my);
    return zoomTo(c, full, stage, cmd === "1" ? 1 : null, mx, my);
  });
}

function flip(cmp: HTMLElement): void {
  const fp = cmp.dataset["cmp"] ?? "";
  const c = cardOf(fp);
  cards.set(fp, { ...c, after: !c.after });
  cmp.dataset["flip"] = c.after ? "before" : "after";
}

function setMode(m: Mode): void {
  mode = m;
  localStorage.setItem(MODE_KEY, m);
  for (const cmp of allCards()) {
    if (cmp.classList.contains("single")) continue; // one picture has no modes
    cmp.dataset["mode"] = m;
    for (const b of cmp.querySelectorAll<HTMLElement>("[data-cmode]"))
      b.setAttribute("aria-pressed", String(b.dataset["cmode"] === m));
    if (cmp.querySelector("img[data-ready]")) apply(cmp); // the stage's width differs between side by side and the rest
    wantDiff(cmp);
  }
}

function setMatch(on: boolean): void {
  match = on;
  if (on) localStorage.removeItem(MATCH_OFF);
  else localStorage.setItem(MATCH_OFF, "1");
  for (const cmp of allCards()) {
    for (const b of cmp.querySelectorAll("[data-cmatch]"))
      b.setAttribute("aria-pressed", String(on));
    if (cmp.querySelector("img[data-ready]")) apply(cmp);
    wantDiff(cmp);
  }
}

// ---------- the diff heatmap, drawn only for cards on screen, one at a time ----------

type Heat = { canvas: HTMLCanvasElement; pct: number; scale: number }; // scale: how much smaller than the picture it was compared
const heats = new Map<string, Heat>(); // oldest first; a few at a time, since each is a canvas of megapixels
const HEATS_KEPT = 12;
const onScreen = new Set<Element>();
const queue: HTMLElement[] = [];
let pumping = false;

const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!(e.target instanceof HTMLElement)) continue;
      if (e.isIntersecting) {
        onScreen.add(e.target);
        wantDiff(e.target);
      } else onScreen.delete(e.target);
    }
  },
  { rootMargin: "300px" },
);

function wantDiff(cmp: HTMLElement): void {
  if (mode !== "diff" || !onScreen.has(cmp) || queue.includes(cmp)) return;
  queue.push(cmp);
  if (pumping) return;
  pumping = true;
  const next = (): void => {
    const c = queue.shift();
    if (c?.isConnected) drawDiff(c);
    if (queue.length > 0) setTimeout(next, 0);
    else pumping = false;
  };
  setTimeout(next, 0);
}

function drawDiff(cmp: HTMLElement): void {
  const [a, b] = [readyImg(cmp, "before"), readyImg(cmp, "after")];
  const tag = cmp.querySelector(".cmp-tag[data-side=diff] .pct");
  const slot = cmp.querySelector(".img-side[data-side=diff] .img-slot");
  if (!a || !b || !tag || !slot) return;
  const key = `${cmp.dataset["cmp"]}|${match}|${a.src}|${b.src}`;
  if (!heats.has(key)) {
    const { lay } = geometry(cmp);
    const scale = diffScale(lay.full);
    const [w, h] = [
      Math.max(1, Math.round(lay.full.w * scale)),
      Math.max(1, Math.round(lay.full.h * scale)),
    ];
    const paint = (img: HTMLImageElement, s: number): ImageData | undefined => {
      const g = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext(
        "2d",
        { willReadFrequently: true },
      );
      g?.drawImage(img, 0, 0, img.naturalWidth * s * scale, img.naturalHeight * s * scale);
      return g?.getImageData(0, 0, w, h);
    };
    const [pa, pb] = [paint(a, lay.scale.before), paint(b, lay.scale.after)];
    if (!pa || !pb) return;
    const { pct, heat } = diff(pa, pb);
    const canvas = Object.assign(document.createElement("canvas"), {
      width: heat.width,
      height: heat.height,
    });
    canvas.dataset["scale"] = String(scale);
    canvas.getContext("2d")?.putImageData(heat, 0, 0);
    heats.set(key, { canvas, pct, scale });
    while (heats.size > HEATS_KEPT) heats.delete(heats.keys().next().value ?? "");
  }
  const heat = heats.get(key);
  if (!heat) return;
  tag.textContent = `${pctLabel(heat.pct)}${heat.scale < 1 ? ` (compared at ${Math.round(heat.scale * 100)}% size)` : ""}`;
  slot.replaceChildren(heat.canvas);
  apply(cmp);
}

// ---------- pictures arriving ----------

/** The browser knows a picture's pixel size only once it has loaded it. */
function onReady(img: HTMLImageElement): void {
  const cmp = img.closest<HTMLElement>(".cmp");
  const side = img.closest<HTMLElement>("figure")?.dataset["side"];
  if (!cmp) return;
  img.classList.remove("pending");
  if (img.naturalWidth > 0) img.dataset["ready"] = "1";
  else img.classList.add("plain"); // e.g. an svg with no size of its own: the browser's fit
  const text =
    img.naturalWidth > 0 ? `${img.naturalWidth}×${img.naturalHeight}px ·` : "can't be shown ·";
  for (const px of cmp.querySelectorAll(`[data-side="${side}"] .px`)) px.textContent = text;
  apply(cmp);
  wantDiff(cmp);
}
// load and error events don't bubble, hence capture.
for (const type of ["load", "error"])
  document.addEventListener(
    type,
    (e) => {
      if (e.target instanceof HTMLImageElement) onReady(e.target);
    },
    true,
  );

/** After the page redrew: a cached picture may already be complete, with no load event still to come. */
export function afterRender(root: ParentNode): void {
  for (const cmp of root.querySelectorAll<HTMLElement>(".cmp")) {
    seen.observe(cmp);
    for (const img of cmp.querySelectorAll("img")) if (img.complete && img.currentSrc) onReady(img);
  }
}

// ---------- pointers ----------

type Drag = { cmp: HTMLElement; split: boolean; x0: number; y0: number; x: number; y: number };
let drag: Drag | undefined;
let hovered: HTMLElement | null = null;

document.addEventListener("pointerover", (e) => {
  hovered = e.target instanceof Element ? e.target.closest<HTMLElement>(".cmp") : null;
});

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  const hit = el?.closest<HTMLElement>("[data-cmode], [data-czoom], [data-cmatch]");
  const cmp = hit?.closest<HTMLElement>(".cmp");
  if (!hit || !cmp) return;
  if (hit.dataset["cmode"]) setMode(parseMode(hit.dataset["cmode"]));
  else if (hit.dataset["czoom"]) zoomCmd(cmp, hit.dataset["czoom"]);
  else setMatch(!match);
});

document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || e.altKey || !(e.target instanceof Element)) return; // Alt-click belongs to the feedback widget
  const split = e.target.closest<HTMLElement>(".cmp-split");
  const grab = split ?? e.target.closest<HTMLElement>(".img-slot");
  const cmp = grab?.closest<HTMLElement>(".cmp");
  if (!grab || !cmp) return;
  drag = { cmp, split: split !== null, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
  grab.setPointerCapture(e.pointerId);
  cmp.classList.add("dragging");
});

document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const { cmp } = drag;
  if (drag.split) {
    const box = cmp.querySelector(".img-slot")?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const fp = cmp.dataset["cmp"] ?? "";
    const c = setSplit(cardOf(fp), (e.clientX - box.left) / box.width);
    cards.set(fp, c);
    cmp.style.setProperty("--split", `${c.split * 100}%`);
    return;
  }
  const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
  [drag.x, drag.y] = [e.clientX, e.clientY];
  withCard(cmp, (c, full, stage) => panBy(c, full, stage, dx, dy));
});

const endDrag = (e: PointerEvent): void => {
  if (!drag) return;
  const { cmp } = drag;
  // A press that barely moved is a click: in flip mode it flips; anywhere else it does nothing.
  if (
    e.type === "pointerup" &&
    !drag.split &&
    isClick(e.clientX - drag.x0, e.clientY - drag.y0) &&
    mode === "flip" &&
    !cmp.classList.contains("single")
  )
    flip(cmp);
  cmp.classList.remove("dragging");
  drag = undefined;
};
document.addEventListener("pointerup", endDrag);
document.addEventListener("pointercancel", endDrag);

/** A double click zooms to true pixels about the pointer, or back to fit. */
document.addEventListener("dblclick", (e) => {
  const slot = e.target instanceof Element ? e.target.closest<HTMLElement>(".img-slot") : null;
  const cmp = slot?.closest<HTMLElement>(".cmp");
  if (!slot || !cmp) return;
  const box = slot.getBoundingClientRect();
  withCard(cmp, (c, full, stage) =>
    c.zoom === null
      ? zoomTo(c, full, stage, 1, e.clientX - box.left, e.clientY - box.top)
      : zoomTo(c, full, stage, null, 0, 0),
  );
});

/** Ctrl or Cmd + wheel (a trackpad pinch sends the same) zooms about the pointer; a plain wheel still scrolls the page. */
document.addEventListener(
  "wheel",
  (e) => {
    const slot = e.target instanceof Element ? e.target.closest<HTMLElement>(".img-slot") : null;
    const cmp = slot?.closest<HTMLElement>(".cmp");
    if (!slot || !cmp || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const box = slot.getBoundingClientRect();
    const factor = Math.min(
      2,
      Math.max(0.5, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01))),
    );
    withCard(cmp, (c, full, stage) =>
      zoomTo(
        c,
        full,
        stage,
        place(c, full, stage).k * factor,
        e.clientX - box.left,
        e.clientY - box.top,
      ),
    );
  },
  { passive: false },
);

window.addEventListener("resize", () => {
  for (const cmp of allCards()) if (cmp.querySelector("img[data-ready]")) apply(cmp);
});

/** The keys, for app.ts's list: they act on the image under the pointer, else the one in the focused hunk. */
export function imageKeys(focused: () => HTMLElement | null): [string, string, () => void][] {
  const on = (act: (cmp: HTMLElement) => void) => (): void => {
    const cmp = hovered?.isConnected ? hovered : focused();
    if (cmp) act(cmp);
  };
  return [
    [
      "m",
      "cycle every changed image: side by side, flip, swipe, diff",
      () => setMode(nextMode(mode)),
    ],
    [
      "f",
      "flip the changed image between before and after",
      on((cmp) => (mode === "flip" ? flip(cmp) : setMode("flip"))),
    ],
    ["+/=", "zoom the changed image in", on((cmp) => zoomCmd(cmp, "in"))],
    ["-", "zoom the changed image out", on((cmp) => zoomCmd(cmp, "out"))],
    ["0", "fit the whole changed image", on((cmp) => zoomCmd(cmp, "fit"))],
    ["1", "show the changed image at true pixels (100%)", on((cmp) => zoomCmd(cmp, "1"))],
    [
      "M",
      "show two image sizes at the same size, or each at its own pixels",
      () => setMatch(!match),
    ],
  ];
}
