// How a page is cut into the parts that are compared: bands (fixed y offsets, optionally per width) and regions (named,
// nested parts found by CSS selector or given as a rect). Pure: capture.ts-free, so the test pins every rule.
import { toSections, type Heading, type Section } from "./sections.ts";
import type { Bands, Rect, Region } from "../template/types.ts";

export type { Bands, Rect, Region };

export type FlatRegion = {
  key: string; // names from the root joined by "/", e.g. "mfa-devices/email"
  label: string;
  depth: number;
  parent: string | null;
  within: string | null; // the nearest ancestor with a selector: where this one's selector is looked up
  selector?: string;
  rect?: Rect | Record<string, Rect>;
};

const slug = (s: string): string => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/gu, "").toLowerCase() || "region";

/** The tree as a depth-first list, parents before children: the order of the rail and of capture. */
export function flatten(regions: Region[], parent: FlatRegion | null = null): FlatRegion[] {
  return regions.flatMap((r) => {
    const key = parent ? `${parent.key}/${slug(r.name)}` : slug(r.name);
    const me: FlatRegion = {
      key,
      label: r.name,
      depth: parent ? parent.depth + 1 : 0,
      parent: parent?.key ?? null,
      within: parent ? (parent.selector ? parent.key : parent.within) : null,
      ...(r.selector !== undefined && { selector: r.selector }),
      ...(r.rect !== undefined && { rect: r.rect }),
    };
    return [me, ...flatten(r.children ?? [], me)];
  });
}

const isRect = (r: unknown): r is Rect => Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n));

/** Why a region tree can't be used, or null. */
export function regionsError(regions: Region[], where = ""): string | null {
  const seen = new Set<string>();
  for (const r of regions) {
    if (!r.name?.trim()) return `${where}every region needs a name`;
    if (seen.has(slug(r.name))) return `${where}two regions share the name "${r.name}"`;
    seen.add(slug(r.name));
    if (r.selector === undefined && r.rect === undefined) return `${where}region "${r.name}" needs a selector or a rect`;
    if (r.selector !== undefined && !r.selector.trim()) return `${where}region "${r.name}" has an empty selector`;
    const rects = r.rect === undefined ? [] : Array.isArray(r.rect) ? [r.rect] : Object.values(r.rect);
    if (rects.some((x) => !isRect(x) || x[2] <= 0 || x[3] <= 0)) return `${where}region "${r.name}" needs a rect of [x, y, w, h] with a width and height`;
    const inner = regionsError(r.children ?? [], `${where}${r.name} › `);
    if (inner) return inner;
  }
  return null;
}

const perWidth = (b: Bands): b is Record<string, Record<string, number>> => Object.values(b).some((v) => typeof v === "object");

/** Why bands can't be used, or null. */
export function bandsError(bands: Bands): string | null {
  const flat = perWidth(bands) ? Object.entries(bands).flatMap(([, b]) => Object.entries(typeof b === "object" ? b : {})) : Object.entries(bands as Record<string, number>);
  if (perWidth(bands) && Object.values(bands).some((v) => typeof v !== "object")) return "bands are either label → top, or width → (label → top), not both";
  const bad = flat.find(([label, top]) => !label.trim() || !Number.isFinite(top) || top < 0);
  return bad ? `band "${bad[0]}" needs a name and a top of 0 or more px` : null;
}

/** The bands in force at one width, or null when there are none there (the page's headings cut it instead). */
export function bandsAt(bands: Bands, viewport: string): Heading[] | null {
  const at = perWidth(bands) ? (bands[viewport] ?? {}) : (bands as Record<string, number>);
  const out = Object.entries(at).map(([label, top]) => ({ label, top }));
  return out.length ? out : null;
}

export const rectAt = (r: Rect | Record<string, Rect> | undefined, viewport: string): Rect | null => (r === undefined ? null : Array.isArray(r) ? r : (r[viewport] ?? null));

/** A box clipped to the screenshot; null when none of it is inside. */
function clip([x, y, w, h]: Rect, size: { w: number; h: number }): Rect | null {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(size.w, Math.round(x + w));
  const y1 = Math.min(size.h, Math.round(y + h));
  return x1 - x0 < 1 || y1 - y0 < 1 ? null : [x0, y0, x1 - x0, y1 - y0];
}

/**
 * One source's regions at one width, in tree order. A region missing here (its element isn't on the page at this width,
 * or its rect is outside the picture) is left out, so the rail shows it as only in the sources that have it.
 * `boxes` are the selector boxes found when the shot was captured; a file source (a mockup) uses a region's rect when it
 * has one, every other source uses its selector.
 */
export function regionSections(flat: FlatRegion[], boxes: Record<string, Rect | null>, viewport: string, file: boolean, size: { w: number; h: number }): Section[] {
  const out: Section[] = [];
  for (const r of flat) {
    const byRect = r.rect !== undefined && (file || r.selector === undefined);
    const box = byRect ? rectAt(r.rect, viewport) : (boxes[r.key] ?? null);
    const c = box && clip(box, size);
    if (c) out.push({ key: r.key, label: r.label, top: c[1], height: c[3], x: c[0], w: c[2], depth: r.depth, parent: r.parent });
  }
  return out;
}

export type PageShot = { w: number; h: number; headings: Heading[]; boxes?: Record<string, Rect | null> };

/** A page's parts in one shot: its regions when it has any, else the bands for this width, else its headings. */
export function pageSections(page: { bands: Bands; regions: Region[] }, viewport: string, shot: PageShot, file: boolean, pairs: Record<string, string>): Section[] {
  if (page.regions.length) return regionSections(flatten(page.regions), shot.boxes ?? {}, viewport, file, shot);
  return toSections(bandsAt(page.bands, viewport) ?? shot.headings, shot.h, pairs);
}
