// A comparison's compare.json and the rules for what a run captures. Pure: compare.ts does the files and the browser.
import { rangeError, type Range } from "./commits.ts";
import { bandsError, regionsError, type Bands, type Region } from "./layout.ts";

/** One page of the comparison: how it is cut. With `regions` it is cut by them; else by `bands` (at the widths that have
 * some); else by headings. Where the page lives is in each source. */
/** `script`, when set, is the body of an async function given puppeteer's `page`, run after load and before the
 * capture, to put the page in a state a load doesn't show (a menu opened, a tab picked). */
export type Page = { bands: Bands; regions: Region[]; script?: string };
/** One source: the URL or file it has for each page, by page name. A page it has no entry for isn't on this source. */
export type Source = Record<string, string>;
/** Every source is captured once and kept; a new capture of the same page is another source. */
export type Config = {
  pages: Record<string, Page>;
  sources: Record<string, Source>;
  widths: Record<string, string[]>; // source -> the viewports it exists at, when not all of them (a design made at 1920)
  ranges?: Record<string, Range>; // source -> the git range it is captured from, commit by commit (the source's pages say where each is served)
  pairs: Record<string, string>;
  viewports: string[];
  headings: string;
  notes: Record<string, string>; // by section label or key; "<page>/<label>" for one page only
  open?: string[]; // what is ticked when the viewer opens: a source's newest (a range's last commit), or "<range>:before" for its base; default the first two sources
};

export const VIEWPORTS = ["desktop", "phone"];
export const DEFAULT_PAGE = "Page";
export const API_PORT = 5190;
// The viz server's origins: the only pages allowed to change a comparison through the API.
const ORIGINS = new Set(["http://127.0.0.1:5180", "http://localhost:5180"]);
export const allowedOrigin = (origin: string | undefined): boolean => origin !== undefined && ORIGINS.has(origin);

const isUrl = (s: string): boolean => /^https?:\/\//u.test(s);
/** What an older file meant by a source's base and a page's path: a URL gets the path added, a file is used as it is. */
const joined = (base: string, path: string): string => (isUrl(base) ? base.replace(/\/+$/u, "") + (path && !path.startsWith("/") ? "/" : "") + path : base);
type OldSource = string | { from: string | Record<string, string>; viewports?: string[] };
const isOld = (v: unknown): v is OldSource => typeof v === "string" || (typeof v === "object" && v !== null && "from" in v && Object.keys(v).every((k) => k === "from" || k === "viewports"));

/** compare.json as written by any version, in today's shape. A source that was a base URL or file (or `{from, viewports}`)
 * becomes an explicit URL or file for every page, with each page's old `path` added; the widths a source was limited to
 * move to `widths`. An old snapshot becomes a source of its own, the live list is dropped, and a single `path` and `bands`
 * become the one page. Keys it doesn't know are kept (after the known ones), so a file edited by hand or by a newer version
 * isn't trimmed. Running it on its own output changes nothing. */
export function normalize(raw: Record<string, unknown>): Config {
  const { path, bands, snapshots, live: _live, ...rest } = raw as Partial<Config> & { path?: string; bands?: Bands; snapshots?: Record<string, { of: string }>; live?: unknown };
  const sources: Record<string, unknown> = { ...rest.sources };
  for (const [name, snap] of Object.entries(snapshots ?? {})) sources[name] = rest.sources?.[snap.of] ?? "";
  const oldPages: Record<string, Partial<Page> & { path?: string }> = rest.pages ?? { [DEFAULT_PAGE]: { path: path ?? "", bands: bands ?? {} } };
  const widths: Record<string, string[]> = { ...rest.widths };
  const out: Record<string, Source> = {};
  for (const [name, v] of Object.entries(sources)) {
    if (!isOld(v)) {
      out[name] = v as Source;
      continue;
    }
    const from = typeof v === "string" ? v : v.from;
    const at = (page: string): string | null => (typeof from === "string" ? from : (from[page] ?? null));
    out[name] = Object.fromEntries(Object.keys(oldPages).flatMap((pg) => (at(pg) === null ? [] : [[pg, joined(at(pg) ?? "", oldPages[pg]?.path ?? "")]])));
    if (typeof v === "object" && v.viewports?.length) widths[name] = v.viewports;
  }
  const { pages: _p, sources: _s, widths: _w, ranges, pairs, viewports, headings, notes, ...unknown } = rest;
  return {
    pages: Object.fromEntries(Object.entries(oldPages).map(([n, { path: _path, ...p }]) => [n, { ...p, bands: p.bands ?? {}, regions: p.regions ?? [] }])),
    sources: out,
    widths,
    ...(ranges ? { ranges } : {}),
    pairs: pairs ?? {},
    viewports: viewports ?? [...VIEWPORTS],
    headings: headings ?? "h1, h2",
    notes: notes ?? {},
    ...unknown,
  };
}

/** Where a source is for one page: its URL or file, or null when the source doesn't have that page. */
export const sourceFrom = (s: Source | undefined, page: string): string | null => (s?.[page]?.trim() ? s[page] : null) ?? null;
/** The widths a source exists at, out of the comparison's. */
export const sourceViewports = (cfg: Config, source: string): string[] => {
  const only = cfg.widths[source];
  return only?.length ? cfg.viewports.filter((v) => only.includes(v)) : cfg.viewports;
};

/** Why a config can't be used, or null when it can. */
export function invalid(cfg: Config): string | null {
  const names = Object.keys(cfg.sources);
  if (names.length < 2) return "a comparison needs at least two sources";
  if (names.some((n) => !n.trim())) return "every source needs a name";
  if (new Set(names).size !== names.length) return "two sources share a name";
  const pages = Object.entries(cfg.pages);
  if (pages.length === 0) return "a comparison needs at least one page";
  if (pages.some(([n]) => !n.trim())) return "every page needs a name";
  if (cfg.viewports.length === 0) return "pick at least one viewport";
  const bad = cfg.viewports.find((v) => viewportWidth(v) === null);
  if (bad) return `unknown viewport "${bad}" (desktop, phone, or a width in px such as 1920)`;
  for (const [name, src] of Object.entries(cfg.sources)) {
    if (!Object.values(src).some((u) => u.trim())) return `source "${name}" needs a URL or a file for at least one page`;
    const stray = Object.keys(src).find((p) => !(p in cfg.pages));
    if (stray) return `source "${name}" names page "${stray}", which isn't one of the pages`;
  }
  for (const [name, r] of Object.entries(cfg.ranges ?? {})) {
    if (!(name in cfg.sources)) return `range "${name}" isn't a source`;
    const why = rangeError(name, r);
    if (why) return why;
  }
  for (const [name, list] of Object.entries(cfg.widths)) {
    if (!(name in cfg.sources)) return `widths are given for "${name}", which isn't a source`;
    const vp = list.find((v) => !cfg.viewports.includes(v));
    if (vp) return `source "${name}" lists viewport "${vp}", which the comparison doesn't capture`;
  }
  for (const [name, p] of pages) {
    const why = bandsError(p.bands) ?? regionsError(p.regions);
    if (why) return `page "${name}": ${why}`;
  }
  for (const o of cfg.open ?? []) {
    const [src = "", part] = o.split(":");
    if (!(src in cfg.sources)) return `"${o}" in what opens ticked isn't a source`;
    if (part !== undefined && (part !== "before" || !cfg.ranges?.[src])) return `"${o}": only a git range has a before ("${src}:before")`;
  }
  const cutByHeadings = pages.some(([, p]) => p.regions.length === 0 && Object.keys(p.bands).length === 0);
  if (cutByHeadings && !cfg.headings.trim()) return "sections need a heading selector, e.g. h1, h2";
  return null;
}

/** One capture: a source's page at a width, from `url`. */
export type Job = { source: string; page: string; viewport: string; url: string };
type Shots = Record<string, Record<string, Record<string, { from: string }>>>; // source -> page -> viewport

/**
 * The captures a run makes: each page of each source, at each of its widths, that is missing or was taken from another URL
 * (every one with `all`; every one of `source` with `source`). A range source is never due: it is captured commit by commit, by name. `target` turns what a source says for a page (a URL or a file
 * path) into the URL captured.
 */
export function due(cfg: Config, have: Shots, target: (from: string) => string, opts: { all?: boolean; source?: string } = {}): Job[] {
  const jobs: Job[] = [];
  for (const [source, src] of Object.entries(cfg.sources)) {
    if (cfg.ranges?.[source] && opts.source !== source) continue; // a range is captured commit by commit, only when asked for
    for (const page of Object.keys(cfg.pages)) {
      const from = sourceFrom(src, page);
      if (from === null) continue;
      const url = target(from);
      for (const viewport of sourceViewports(cfg, source))
        if (opts.all || opts.source === source || have[source]?.[page]?.[viewport]?.from !== url) jobs.push({ source, page, viewport, url });
    }
  }
  return jobs;
}

const NAMED: Record<string, number> = { desktop: 1440, phone: 390 };
/** A viewport is `desktop` (1440), `phone` (390) or a width in px from 320 to 3840, such as `1920` for a 1920-wide design frame. */
export function viewportWidth(v: string): number | null {
  if (v in NAMED) return NAMED[v] ?? null;
  const n = /^\d{3,4}$/u.test(v) ? Number(v) : NaN;
  return n >= 320 && n <= 3840 ? n : null;
}
