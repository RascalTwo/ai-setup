// A run's ETA as its pane's ETA file, which the herdr sidebar's ⏳ reads (tools/statusline/statusline-eta.sh).
// Outside herdr there is no pane, so no file, never an error.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export type Eta = { title: string; due: number };

const dir = () => process.env.PANE_ETA_DIR ?? join(homedir(), ".agents/state/eta");
const file = (pane: string) => join(dir(), `${pane.replace(/[^\w.-]/g, "_")}.json`);

export function read(pane = process.env.HERDR_PANE_ID): Eta | undefined {
  if (!pane) return;
  try { return JSON.parse(readFileSync(file(pane), "utf8")); } catch { return; }
}

/** Sets this pane's ETA to `secs` from now; false outside herdr. */
export function set(title: string, secs: number, now = Date.now()): boolean {
  const pane = process.env.HERDR_PANE_ID;
  if (!pane) return false;
  mkdirSync(dir(), { recursive: true });
  writeFileSync(file(pane), JSON.stringify({ title, due: now + secs * 1000 }));
  return true;
}

/** Clears this pane's ETA if it is this run's, so the ⏳ goes. */
export function clear(title: string): void {
  const pane = process.env.HERDR_PANE_ID;
  if (pane && read(pane)?.title === title) rmSync(file(pane), { force: true });
}

/** "90", "90s", "20m", "1h" → seconds. */
export function seconds(t: string): number {
  const m = t.trim().match(/^(\d+(?:\.\d+)?)([smh]?)$/);
  if (!m) throw new Error(`eta: can't read "${t}" (try 90s, 20m or 1h)`);
  return Number(m[1]) * { "": 1, s: 1, m: 60, h: 3600 }[m[2] as "" | "s" | "m" | "h"];
}

// As statusline-eta.sh writes it: time left rounds up, time passed rounds down; "1h05m" past an hour.
const fmt = (ms: number, up: boolean) => { const m = Math.floor((ms / 1000 + (up ? 59 : 0)) / 60); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m` : `${m}m`; };

/** The status Note for a working run: its own ETA when its pane has one. */
export function note(id: string, e: Eta | undefined, now = Date.now()): string {
  if (e?.title !== id) return "working";
  return `working · ${e.due >= now ? `⏳~${fmt(e.due - now, true)}` : `⏳+${fmt(now - e.due, false)}`}`;
}
