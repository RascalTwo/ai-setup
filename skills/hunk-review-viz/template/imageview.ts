// imageview.ts — the arithmetic of comparing a changed image's two sides: which compare mode, how the two
// sides line up when their pixel sizes differ, and the zoom and pan of a fixed-size stage. Pure, so a test
// pins it; imagecompare.ts does the pointers and the DOM. The scale label, click-vs-drag and the diff
// heatmap come from the viz kit (@viz/kit/view-math.js, @viz/kit/image-diff.js), as in visual-diff-viz.
import type { Size } from "@viz/kit/view-math.js";

export type { Size };
export type Side = "before" | "after";

export type Mode = "side" | "flip" | "swipe" | "diff";
export const MODES: Mode[] = ["side", "flip", "swipe", "diff"];
export const MODE_LABEL: Record<Mode, string> = {
  side: "Side by side",
  flip: "Flip",
  swipe: "Swipe",
  diff: "Diff",
};

/** A mode out of localStorage or any other untrusted place; anything else is side by side, as the page always showed it. */
export const parseMode = (s: string | null | undefined): Mode =>
  MODES.find((m) => m === s) ?? "side";
export const nextMode = (m: Mode): Mode => MODES[(MODES.indexOf(m) + 1) % MODES.length] ?? "side";

/** One changed image's own state; the mode and "same size" are the page's, shared by every image. */
export type Card = {
  /** The scale (1 = true pixels: 1 image px is 1 CSS px), or null for "fit". Never below fit. */
  zoom: number | null;
  /** Where the stage's top-left corner is, in comparison px; meaningful only while zoomed. */
  x: number;
  y: number;
  /** In flip mode: showing the after side. */
  after: boolean;
  /** In swipe mode: how far across the divider is, 0 to 1. */
  split: number;
};
export const newCard = (): Card => ({ zoom: null, x: 0, y: 0, after: false, split: 0.5 });

export const MAX_ZOOM = 32;
export const ZOOM_STEP = 1.5;
/** A heatmap is drawn from canvases of at most this many pixels: two bigger ones would run a tab out of memory and take seconds. */
export const MAX_DIFF_PX = 4_000_000;
/** How much the picture is shrunk for the heatmap (1: not at all), so a 6000×4000 photo is compared at about 2400×1600. */
export const diffScale = (full: Size): number =>
  full.w * full.h <= MAX_DIFF_PX ? 1 : Math.sqrt(MAX_DIFF_PX / (full.w * full.h));

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** The comparison space: where both sides are drawn, in px, and how much each is scaled to get there. */
export type Layout = { full: Size; scale: Record<Side, number> };

/**
 * With `match` and two sides of different sizes, the smaller is scaled up to the larger's width, so a resize's blur
 * shows; otherwise each side keeps its own pixels (1 image px = 1 comparison px), lined up at the top-left.
 */
export function layout(before: Size | undefined, after: Size | undefined, match: boolean): Layout {
  const sides = [before, after].filter((s): s is Size => s !== undefined && s.w > 0 && s.h > 0);
  const w = Math.max(0, ...sides.map((s) => s.w));
  const scaleTo = (s: Size | undefined): number => (match && s && s.w > 0 ? w / s.w : 1);
  const scale = { before: scaleTo(before), after: scaleTo(after) };
  const h = Math.max(0, ...sides.map((s) => s.h * (s === before ? scale.before : scale.after)));
  return { full: { w, h: Math.round(h) }, scale };
}

/** The scale that shows all of `full` in `stage`, never enlarging past true pixels. */
export function fitScale(full: Size, stage: Size): number {
  return full.w > 0 && full.h > 0 ? Math.min(1, stage.w / full.w, stage.h / full.h) : 1;
}

/** Keeps a stage corner inside the picture; a picture narrower than the stage doesn't pan, it is centred. */
const clampPan = (c: number, whole: number, stage: number, k: number): number =>
  whole * k <= stage ? 0 : clamp(c, 0, whole - stage / k);

/** Where the picture is drawn: its scale `k`, and the offset (screen px in the stage) of the comparison space's corner. */
export function place(card: Card, full: Size, stage: Size): { k: number; tx: number; ty: number } {
  const fit = fitScale(full, stage);
  const k = card.zoom === null ? fit : clamp(card.zoom, fit, MAX_ZOOM);
  const at = (c: number, whole: number, s: number): number =>
    whole * k <= s ? (s - whole * k) / 2 : -clampPan(c, whole, s, k) * k;
  return { k, tx: at(card.x, full.w, stage.w), ty: at(card.y, full.h, stage.h) };
}

/** Zooms to scale `target` (null or at most fit: fit) keeping the picture point under (px, py) of the stage where it is. */
export function zoomTo(
  card: Card,
  full: Size,
  stage: Size,
  target: number | null,
  px: number,
  py: number,
): Card {
  const fit = fitScale(full, stage);
  if (target === null || target <= fit + 1e-9) return { ...card, zoom: null, x: 0, y: 0 };
  const now = place(card, full, stage);
  const k = Math.min(target, MAX_ZOOM);
  const cx = (px - now.tx) / now.k;
  const cy = (py - now.ty) / now.k;
  return {
    ...card,
    zoom: k,
    x: clampPan(cx - px / k, full.w, stage.w, k),
    y: clampPan(cy - py / k, full.h, stage.h, k),
  };
}

/** One zoom step in (1) or out (-1); it stops at true pixels on the way, so 100% is always one press away. */
export function stepZoom(
  card: Card,
  full: Size,
  stage: Size,
  dir: 1 | -1,
  px: number,
  py: number,
): Card {
  const { k } = place(card, full, stage);
  let next = dir > 0 ? k * ZOOM_STEP : k / ZOOM_STEP;
  if ((k < 1 && next > 1) || (k > 1 && next < 1)) next = 1;
  return zoomTo(card, full, stage, next, px, py);
}

/** The picture moved by (dx, dy) screen px under the pointer, kept inside its edges. */
export function panBy(card: Card, full: Size, stage: Size, dx: number, dy: number): Card {
  if (card.zoom === null) return card;
  const { k } = place(card, full, stage);
  return {
    ...card,
    x: clampPan(card.x - dx / k, full.w, stage.w, k),
    y: clampPan(card.y - dy / k, full.h, stage.h, k),
  };
}

/** The divider moved to a fraction (0 to 1) across the picture. */
export const setSplit = (card: Card, frac: number): Card => ({ ...card, split: clamp(frac, 0, 1) });

/** "1200×800 px before, 600×400 px after: shown at the same size, after enlarged 2×": empty when the sides are the same size. */
export function sizeNote(
  before: Size | undefined,
  after: Size | undefined,
  match: boolean,
): string {
  if (!before || !after || (before.w === after.w && before.h === after.h)) return "";
  const sizes = `${before.w}×${before.h} px before, ${after.w}×${after.h} px after`;
  if (!match) return `${sizes}: each shown at its own pixels`;
  const { scale } = layout(before, after, true);
  const [name, k] =
    scale.before > scale.after
      ? (["before", scale.before] as const)
      : (["after", scale.after] as const);
  return `${sizes}: shown at the same size, ${name} enlarged ${Number(k.toFixed(2))}×`;
}

/** A % different for a label: small ones don't round down to 0. */
export const pctLabel = (pct: number): string =>
  pct === 0 ? "0%" : pct < 0.1 ? "<0.1%" : `${pct.toFixed(pct < 10 ? 1 : 0)}%`;
