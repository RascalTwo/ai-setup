// api.ts — the map page's backend. Reads the effort through the skill's lib/map.ts (its path is in
// wayfinder.json). For tickets with no Timeline line it also notes the status changes it sees.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Handlers } from "@viz/kit/api.js";
import type { MapView, PageConfig, Routes, TurnEvent } from "./contract.ts";

type Turns = Record<string, TurnEvent[]>;

interface Lib {
  readMap(effort: string, extra: Turns): MapView;
  extraTurns(page: string): Turns;
  readLinked(effort: string, rel: string): string | null;
}

const DIR = import.meta.dirname;
const DATA = path.join(DIR, ".viz-data");
const read = <T>(file: string, none: T): T =>
  existsSync(file)
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON boundary: this skill writes these files
      (JSON.parse(readFileSync(file, "utf8")) as T)
    : none;

/** Re-imported when it changes: Node caches an import by URL and the server outlives an edit. */
async function lib(skillDir: string): Promise<Lib> {
  const file = path.join(skillDir, "lib", "map.ts");
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the skill's lib lives outside this page; Lib names what it exports
  return (await import(`${file}?v=${statSync(file).mtimeMs}`)) as Lib;
}

/** A status that changed since the last look becomes a turn, stamped when the page saw it. */
function observe(view: MapView, seenFile: string, observedFile: string): void {
  const seen = read<Record<string, string>>(seenFile, {});
  const observed = read<Turns>(observedFile, {});
  let changed = false;
  for (const t of view.tickets) {
    const was = seen[t.id];
    const is = t.state === "now" || t.state === "done" ? t.state : "open";
    if (was === is) continue;
    seen[t.id] = is;
    changed = true;
    if (was === undefined) continue; // first sight: when it changed isn't known
    const turn = is === "done" ? "done" : is === "now" ? t.who : "idle";
    (observed[t.id] ??= []).push({ at: new Date(view.now).toISOString(), turn });
  }
  if (!changed) return;
  mkdirSync(DATA, { recursive: true });
  writeFileSync(seenFile, JSON.stringify(seen));
  writeFileSync(observedFile, JSON.stringify(observed));
}

export default {
  "/map": async (req) => {
    const cfg = read<PageConfig | null>(path.join(DIR, "wayfinder.json"), null);
    if (!cfg) return new Response("no wayfinder.json: run wayfinder.ts open", { status: 500 });
    const maps = await lib(cfg.skillDir);
    const seenFile = path.join(DATA, "seen.json");
    const observedFile = path.join(DATA, "observed.json");
    const view = maps.readMap(cfg.effort, maps.extraTurns(DIR));
    // A check or screenshot must not count as someone seeing a change.
    if (req.headers.get("user-agent")?.includes("VizAutomation")) return view;
    observe(view, seenFile, observedFile);
    return maps.readMap(cfg.effort, maps.extraTurns(DIR));
  },
  "/file": async (req) => {
    const cfg = read<PageConfig | null>(path.join(DIR, "wayfinder.json"), null);
    const rel = new URL(req.url).searchParams.get("path") ?? "";
    const text = cfg ? (await lib(cfg.skillDir)).readLinked(cfg.effort, rel) : null;
    return text === null
      ? new Response("not a readable file in this effort", { status: 404 })
      : { text };
  },
} satisfies Handlers<Routes>;
