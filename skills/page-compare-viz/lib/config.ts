// A comparison's compare.json and the rules for what a run captures. Pure: compare.ts does the files and the browser.

/** Every source is captured once and kept; a new capture of the same page is another source. */
export type Config = {
  path: string;
  sources: Record<string, string>; // name -> URL base or file
  pairs: Record<string, string>;
  viewports: string[];
  headings: string;
  notes: Record<string, string>;
};

export const VIEWPORTS = ["desktop", "phone"];
export const API_PORT = 5190;
// The viz server's origins: the only pages allowed to change a comparison through the API.
const ORIGINS = new Set(["http://127.0.0.1:5180", "http://localhost:5180"]);
export const allowedOrigin = (origin: string | undefined): boolean => origin !== undefined && ORIGINS.has(origin);

/** compare.json as written by any version, in today's shape: an old snapshot becomes a source of its own, and the
 * live list (what the removed Recapture button refreshed) is dropped. */
export function normalize(raw: Record<string, unknown>): Config {
  const r = raw as Partial<Config> & { snapshots?: Record<string, { of: string }> };
  const sources = { ...r.sources };
  for (const [name, snap] of Object.entries(r.snapshots ?? {})) sources[name] = r.sources?.[snap.of] ?? "";
  return {
    path: r.path ?? "",
    sources,
    pairs: r.pairs ?? {},
    viewports: r.viewports ?? [...VIEWPORTS],
    headings: r.headings ?? "h1, h2",
    notes: r.notes ?? {},
  };
}

/** Why a config can't be used, or null when it can. */
export function invalid(cfg: Config): string | null {
  const names = Object.keys(cfg.sources);
  if (names.length < 2) return "a comparison needs at least two sources";
  if (names.some((n) => !n.trim())) return "every source needs a name";
  if (new Set(names).size !== names.length) return "two sources share a name";
  const empty = Object.entries(cfg.sources).find(([, v]) => !v.trim());
  if (empty) return `source "${empty[0]}" needs a URL or a file`;
  if (cfg.viewports.length === 0) return "pick at least one viewport";
  const bad = cfg.viewports.find((v) => !VIEWPORTS.includes(v));
  if (bad) return `unknown viewport "${bad}" (desktop or phone)`;
  if (!cfg.headings.trim()) return "sections need a heading selector, e.g. h1, h2";
  return null;
}

type Shots = Record<string, Record<string, { from: string }>>;

/** The sources a run captures: each one missing a viewport or whose URL changed since its capture (everything with all).
 * `target` turns a source into the URL it is captured from. */
export function due(cfg: Config, have: Shots, target: (from: string) => string, all = false): string[] {
  return Object.keys(cfg.sources).filter(
    (s) => all || cfg.viewports.some((v) => have[s]?.[v]?.from !== target(cfg.sources[s] ?? "")),
  );
}
