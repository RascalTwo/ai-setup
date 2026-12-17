// view-math.js — the crop, zoom and scale-label arithmetic of a picture viewer (visual-diff-viz, hunk-review-viz).
// A view is a rectangle [x, y, w, h] in px of the part being looked at (the stacked ticked parts of one source), the same for every
// source. Pure, so a test can pin it; the page does the pointers.
export type View = [x: number, y: number, w: number, h: number];
export type Size = { w: number; h: number };

export const MIN_SIDE = 16; // px: a view smaller than this is a slip of the hand, not a crop

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** The view moved inside `full` (its size left alone), whole px. */
export function within(v: View, full: Size): View {
  const w = Math.min(v[2], full.w);
  const h = Math.min(v[3], full.h);
  return [
    Math.round(clamp(v[0], 0, full.w - w)),
    Math.round(clamp(v[1], 0, full.h - h)),
    Math.round(w),
    Math.round(h),
  ];
}

/** A view that covers all of `full` is no crop at all. */
export const isWhole = (v: View, full: Size): boolean =>
  v[0] <= 0 && v[1] <= 0 && v[2] >= full.w && v[3] >= full.h;

/**
 * Zooms by `factor` (above 1 magnifies) about a point of the picture: `u`, `v` are where the pointer is within what's shown
 * (0 to 1 across, 0 to 1 down), and that point stays under it. null when the result shows the whole part.
 */
export function zoomView(
  view: View | null,
  full: Size,
  u: number,
  v: number,
  factor: number,
): View | null {
  const [x, y, w, h] = view ?? [0, 0, full.w, full.h];
  const nw = clamp(w / factor, Math.min(MIN_SIDE, full.w), full.w);
  const nh = clamp((h * nw) / w, Math.min(MIN_SIDE, full.h), full.h);
  const next = within([x + u * w - u * nw, y + v * h - v * nh, nw, nh], full);
  return isWhole(next, full) ? null : next;
}

/** Slides the view by (dx, dy) px of the part, staying inside it. */
export const panView = (view: View, full: Size, dx: number, dy: number): View =>
  within([view[0] + dx, view[1] + dy, view[2], view[3]], full);

/** The view a drag from one point to another draws (both in px of the part), or null when it is too small to mean it. */
export function dragView(
  a: { x: number; y: number },
  b: { x: number; y: number },
  full: Size,
): View | null {
  const v = within(
    [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)],
    full,
  );
  return v[2] < MIN_SIDE || v[3] < MIN_SIDE || isWhole(v, full) ? null : v;
}

/** A view out of a link's hash or any other untrusted place, or null. */
export function parseView(x: unknown): View | null {
  if (
    !Array.isArray(x) ||
    x.length !== 4 ||
    !x.every((n) => typeof n === "number" && Number.isFinite(n))
  )
    return null;
  const [a = -1, b = -1, w = 0, h = 0]: number[] = x.map(Number);
  return a >= 0 && b >= 0 && w >= 1 && h >= 1 ? [a, b, w, h] : null;
}

/** An image's scale as the viewer labels it: its width in px, and the factor it is shown at ("to fit" below 1×). */
export function scaleLabel(natural: number, shown: number, zoomed = false): string {
  const k = natural > 0 ? shown / natural : 1;
  if (Math.abs(k - 1) < 0.005) return `${natural} px · 1×`;
  return `${natural} px · shown at ${k.toFixed(2).replace(/\.?0+$/u, "")}×${zoomed ? " (zoomed)" : k < 1 ? " to fit" : ""}`;
}

/** How far a pointer may move between going down and coming up and still be a click, not a drag (px on screen). */
export const CLICK_PX = 4;
export const isClick = (dx: number, dy: number): boolean => Math.hypot(dx, dy) < CLICK_PX;
