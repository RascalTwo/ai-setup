// Commit mode in the viewer: what a commit changed, as numbers. Pure: app.ts draws it, a test pins it.

/** A part counts as changed by a commit when more than this % of its pixels differ from the parent's. Below it is noise. */
export const CHANGED = 0.1;

export type Changed = { key: string; pct: number };

/**
 * A page with no parts at a width is judged as one part, the whole page, at this lower bar: a small change is diluted by a whole
 * page (a renamed menu item was 0.03% of a phone page), while a page's capture-to-capture noise stays near 0.005%.
 */
export const CHANGED_WHOLE = 0.01;

/** The parts a commit changed, most changed first. `stats` maps a part's key to its % different from the parent (null: not in both). */
export function ranked(stats: Record<string, number | null>, whole = "__page"): Changed[] {
  if (!Object.entries(stats).some(([key, pct]) => key !== whole && pct !== null)) {
    const pct = stats[whole];
    return pct !== null && pct !== undefined && pct >= CHANGED_WHOLE ? [{ key: whole, pct }] : [];
  }
  return Object.entries(stats)
    .flatMap(([key, pct]) => (key !== whole && pct !== null && pct >= CHANGED ? [{ key, pct }] : []))
    .toSorted((a, b) => b.pct - a.pct || a.key.localeCompare(b.key));
}

/** One line on a commit's entry: each part it changed with its %, most changed first; empty when nothing visible changed. */
export function summary(changed: Changed[], label: (key: string) => string, whole: number | null): string {
  if (changed.length === 0) return whole === null ? "not compared" : "";
  return changed.map((c) => `${label(c.key)} ${c.pct.toFixed(1)}%`).join(" · ");
}

/**
 * A commit's name in a picker: its place in the range and its message, shortened from the middle, since commits in a row
 * often share their opening words ("Call it Artificial Intelligence in the…" twice) and differ at the end. The baseline (0) is "base".
 */
export function commitName(index: number, subject: string, max = 44): string {
  const text = subject.replace(/^\(base\)\s*/u, "");
  const n = Math.ceil((max - 1) * 0.4);
  const cut = text.length - (max - 1 - n);
  const head = /\s/u.test(text[n] ?? " ") ? text.slice(0, n) : text.slice(0, n).replace(/\s+\S*$/u, "") || text.slice(0, n); // back to a word's end
  const tail = /\s/u.test(text[cut - 1] ?? " ") ? text.slice(cut) : text.slice(cut).replace(/^\S*\s+/u, "") || text.slice(cut); // on to a word's start
  return `${index === 0 ? "base" : `#${index}`} ${text.length > max ? `${head.trimEnd()}…${tail.trimStart()}` : text}`;
}

/** A link to a commit's code from a template with {sha} and {short}: a GitLab commit page, a review page. */
export const commitLink = (template: string | undefined, sha: string): string | null => (template ? template.replaceAll("{sha}", sha).replaceAll("{short}", sha.slice(0, 7)) : null);

/** What a commit was compared with, said plainly: a sample of far-apart commits is not a per-commit diff. */
export function comparedWith(index: number, parent: { index: number; name: string } | null, hasParent = parent !== null): string {
  if (!parent) return hasParent ? "against its parent" : "the baseline: nothing to compare with";
  if (parent.index === 0) return `against the base commit (${parent.name})`;
  if (index - parent.index === 1) return `against ${parent.name}, the commit right before it`;
  return `against ${parent.name}, the previous captured commit (the full run compares each commit with the one right before it)`;
}

export type Evidence = { pages: string[]; widths: string[]; differing: number; total: number; parts: number; matched: number; largest: number; threshold: number; shift: number };
/** The proof behind "no visible change", in one line: what was compared and what was found. */
export function evidenceLine(e: Evidence): string {
  const n = (x: number): string => x.toLocaleString("en-US");
  return `Checked ${e.pages.join(" + ")} at ${e.widths.join(" and ")}: ${n(e.differing)} of ${n(e.total)} pixels differ (threshold ${e.threshold} of 765, after aligning up to ${e.shift} px vertically); ${e.matched} of ${e.parts} parts match, the largest part difference ${e.largest.toFixed(1)}%.`;
}

/** What to run to capture a width nothing has been captured at: one line per source that should be there. */
export function captureCommands(tool: string, name: string, missing: { source: string; ranged: boolean }[]): string[] {
  const lines = missing.filter((m) => m.ranged).map((m) => `node ${tool} ${name} --recapture ${m.source}`);
  return missing.some((m) => !m.ranged) ? [`node ${tool} ${name}`, ...lines] : lines;
}

type Box = { key: string; top: number; height: number; x?: number; w?: number };

/**
 * Whether a commit changed most of the page (a font, a colour): then a zoomed-in view would only cut the change short. It
 * takes two parts or more: a page with one part (a menu page's submenu) is zoomed to it when it changes.
 */
export const mostOfPage = (changed: number, parts: number): boolean => parts > 1 && changed > parts / 2;

/**
 * Where a commit opens: the rectangle [x, y, w, h] around the parts it changed (in both its picture and its parent's), with a
 * margin, inside a page of `full` size. null for the whole page: nothing changed, most of the page did, or the box is all of it.
 */
export function focusOn(changed: string[], parts: number, boxes: Box[], full: { w: number; h: number }, margin = 24): [number, number, number, number] | null {
  if (changed.length === 0 || mostOfPage(changed.length, parts)) return null;
  const hit = boxes.filter((b) => changed.includes(b.key));
  if (hit.length === 0) return null;
  const x0 = Math.max(0, Math.min(...hit.map((b) => b.x ?? 0)) - margin);
  const y0 = Math.max(0, Math.min(...hit.map((b) => b.top)) - margin);
  const x1 = Math.min(full.w, Math.max(...hit.map((b) => (b.x ?? 0) + (b.w ?? full.w))) + margin);
  const y1 = Math.min(full.h, Math.max(...hit.map((b) => b.top + b.height)) + margin);
  if (x0 <= 0 && y0 <= 0 && x1 >= full.w && y1 >= full.h) return null;
  return [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)];
}

/**
 * Which page a commit opens on: the one it changes. This one when it changes this one, or nothing changes. A page judged only
 * whole (`whole`: it has no parts at this width) gives way to a page whose parts changed, which can be zoomed to the change.
 */
export function openOn(changed: string[], current: string, whole: string[] = []): string {
  const parts = changed.filter((p) => !whole.includes(p));
  const pick = parts.length > 0 ? parts : changed;
  return pick.length === 0 || pick.includes(current) ? current : (pick[0] ?? current);
}

export type PageChange = { page: string; changed: Changed[]; whole: number | null; label: (key: string) => string };
/** A commit's line across pages: the pages it changes, then its parts changed on all of them (a page's % only when it is one). */
export function pagesSummary(per: PageChange[]): { pages: string[]; text: string } {
  const hit = per.filter((p) => p.changed.length > 0);
  const pages = hit.map((p) => p.page);
  const [one] = hit;
  if (one && hit.length === 1) return { pages, text: summary(one.changed, one.label, one.whole) };
  const sep = "\u0000"; // page and part key, apart: two pages can have a part of the same name
  const all = hit.flatMap((p) => p.changed.map((c) => ({ key: `${p.page}${sep}${c.key}`, pct: c.pct }))).toSorted((a, b) => b.pct - a.pct || a.key.localeCompare(b.key));
  const label = (k: string): string => {
    const [page = "", key = ""] = k.split(sep);
    return `${page} ${hit.find((p) => p.page === page)?.label(key) ?? key}`; // "Home Footer", "Profile Footer"
  };
  return { pages, text: hit.length === 0 ? "" : summary(all, label, null) };
}
