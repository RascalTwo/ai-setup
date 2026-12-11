// The one-file copy's data, as it leaves this machine. Pure: compare.ts reads the images, runs the encoder and writes the file.
import type { Config } from "./config.ts";
import type { Tiles } from "../template/tiles.ts";
import { commitItems, type ViewData } from "./history.ts";

/**
 * The data with nothing personal or local in it, only what the viewer needs. Decided field by field:
 * - kept: name, pages, sources, viewports, shots, sections, rows, runs, notes, focus, start, historyWidths (what the reader sees);
 * - dropped: tool and configFile (where this tool and the comparison live on this machine), and any field not listed here;
 * - neutralised: a shot's `from` and a source's page that is a local file become just the file's name (`file:///mockup.html`),
 *   and a git range keeps only `commitUrl` (its repo, worktree, serve command and copied files are this machine's).
 */
export function neutral(data: ViewData): ViewData {
  const { name, pages, sources, viewports, shots, sections, rows, runs, notes, focus, start, historyWidths, config } = data;
  const clean: ViewData["shots"] = {};
  for (const [key, byPage] of Object.entries(shots))
    for (const [page, byVp] of Object.entries(byPage)) for (const [vp, shot] of Object.entries(byVp)) ((clean[key] ??= {})[page] ??= {})[vp] = { ...shot, from: fileName(shot.from) };
  return { name, pages, sources, viewports, shots: clean, sections, rows, runs, notes, focus, ...(start === undefined ? {} : { start }), ...(historyWidths === undefined ? {} : { historyWidths }), ...(config ? { config: neutralConfig(config as Config) } : {}) };
}

/** A URL as it is; a local file (a path or a file: URL) as just its name, still a file: URL so the viewer shows it as a file. */
export const fileName = (from: string): string => (/^https?:\/\//u.test(from) || !from ? from : `file:///${encodeURIComponent(decodeURIComponent(from.split(/[\\/]/u).pop() ?? ""))}`);

function neutralConfig(cfg: Config): Config {
  const { pages, sources, widths, ranges, pairs, viewports, headings, notes, open } = cfg;
  return {
    pages,
    sources: Object.fromEntries(Object.entries(sources).map(([s, byPage]) => [s, Object.fromEntries(Object.entries(byPage).map(([p, where]) => [p, fileName(where)]))])),
    widths,
    // The viewer only asks whether a source is a range, and for its commit links.
    ...(ranges ? { ranges: Object.fromEntries(Object.entries(ranges).map(([s, r]) => [s, (r.commitUrl ? { commitUrl: r.commitUrl } : {}) as typeof r])) } : {}),
    pairs,
    viewports,
    headings,
    notes,
    ...(open ? { open } : {}),
  };
}

/** Every shot's image stored once: a commit that doesn't change a page captures the same picture again, and a repeat says nothing. */
export function packImages(data: ViewData, read: (img: string) => string): { data: ViewData; images: string[] } {
  const images: string[] = [];
  const index = new Map<string, number>();
  const shots: ViewData["shots"] = {};
  for (const [key, byPage] of Object.entries(data.shots))
    for (const [page, byVp] of Object.entries(byPage))
      for (const [vp, shot] of Object.entries(byVp)) {
        const uri = shot.img ? read(shot.img) : "";
        let n = index.get(uri);
        if (n === undefined) {
          n = images.push(uri) - 1;
          index.set(uri, n);
        }
        ((shots[key] ??= {})[page] ??= {})[vp] = { ...shot, img: `#I${n}` };
      }
  return { data: { ...data, shots }, images };
}

/**
 * The script that gives the viewer its data: the images once, in `I`, and each shot's `img` pointing into it. With `tiles`
 * (a fitted copy), each image is `tiles:<n>`, rebuilt by the viewer from `window.VISUAL_DIFF_TILES` (template/tiles.ts).
 */
export const dataScript = (data: ViewData, images: string[], tiles?: Tiles): string =>
  `(() => {\nconst I = ${JSON.stringify(tiles ? tiles.maps.map((_, n) => `tiles:${n}`) : images)};\n${tiles ? `window.VISUAL_DIFF_TILES = ${JSON.stringify(tiles)};\n` : ""}window.VISUAL_DIFF = ${JSON.stringify(data).replace(/"img":"#I(\d+)"/gu, '"img":I[$1]')};\n})();`.replaceAll("</script", "<\\/script");

export const QUALITY = { floor: 20, ceiling: 90 };

/**
 * The highest quality from floor to ceiling whose copy is at most `max` bytes (size grows with quality), or null with the
 * size at the floor when even that is over. Only qualities that were measured to fit are ever returned.
 */
export async function fitQuality(sizeAt: (q: number) => Promise<number>, max: number, { floor, ceiling } = QUALITY): Promise<{ quality: number; bytes: number } | { quality: null; bytes: number }> {
  const low = await sizeAt(floor);
  if (low > max) return { quality: null, bytes: low };
  let fits = { quality: floor, bytes: low };
  let over = ceiling + 1;
  while (over - fits.quality > 1) {
    const q = Math.floor((fits.quality + over) / 2);
    // oxlint-disable-next-line no-await-in-loop -- a binary search: each step depends on the last
    const bytes = await sizeAt(q);
    if (bytes <= max) fits = { quality: q, bytes };
    else over = q;
  }
  return fits;
}

/**
 * The images (by their place in `images`, from packImages) that are endpoints: the design and any other plain source, and a
 * git range's base and last commit ("before" and "proposed"), whole. The rest are history: each commit's changed parts and
 * its parent's. An image both use is an endpoint.
 */
export function endpointImages(packed: ViewData): Set<number> {
  const out = new Set<number>();
  for (const page of packed.pages)
    for (const vp of packed.viewports) {
      const items = commitItems(packed, page, vp);
      const ends = new Set([items.find((c) => c.index === 0)?.key, items.at(-1)?.key]);
      for (const [key, byPage] of Object.entries(packed.shots)) {
        const shot = byPage[page]?.[vp];
        if (shot && ((!shot.commit && !shot.label) || ends.has(key))) out.add(Number(/^#I(\d+)$/u.exec(shot.img)?.[1] ?? -1));
      }
    }
  out.delete(-1);
  return out;
}

/** The WebP qualities of the two kinds of image: endpoints (design, before, proposed) and history (each commit's parts). */
export type Qualities = { endpoint: number; history: number };
/** How a fit is asked for: a fixed endpoint quality (the history's is searched), or history at `ratio` of the endpoints' (1: one quality for both). */
export type FitAsk = { endpoint?: number | undefined; ratio?: number | undefined };

/** The two qualities one step `q` of the search stands for. */
export const qualitiesAt = (q: number, ask: FitAsk = {}, { floor, ceiling } = QUALITY): Qualities =>
  ask.endpoint !== undefined ? { endpoint: ask.endpoint, history: q } : { endpoint: q, history: Math.max(floor, Math.min(ceiling, Math.round(q * (ask.ratio ?? 1)))) };

/** One part's % different in the copy at its original quality and as fitted. */
export type Drift = { page: string; vp: string; label: string; before: number; after: number };

/** The parts whose % different moved, biggest move first, from the viewer's stats for each page and width (`__page` is the whole page). */
export function driftOf(rows: ViewData["rows"], before: Record<string, Record<string, Record<string, number | null>>>, after: typeof before): Drift[] {
  const out: Drift[] = [];
  for (const [page, byVp] of Object.entries(before))
    for (const [vp, stats] of Object.entries(byVp)) {
      const label = (key: string): string => (key === "__page" ? "Whole page" : (rows[page]?.[vp]?.find((r) => r.key === key)?.label ?? key));
      for (const [key, b] of Object.entries(stats)) {
        const a = after[page]?.[vp]?.[key];
        if (b != null && a != null) out.push({ page, vp, label: label(key), before: b, after: a });
      }
    }
  return out.toSorted((x, y) => Math.abs(y.after - y.before) - Math.abs(x.after - x.before));
}
