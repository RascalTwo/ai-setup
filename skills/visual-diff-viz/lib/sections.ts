// Turns the headings found on each captured page into sections, and lines up the same section across sources.
// Pure: no browser, no files, so the test can pin every rule.

export type Heading = { label: string; top: number };
// A region (lib/layout.ts) also has a column (x, w) and a place in the tree; a heading or band section spans the full width.
export type Section = { key: string; label: string; top: number; height: number; x?: number; w?: number; depth?: number; parent?: string | null };
export type Row = { key: string; label: string; depth?: number; parent?: string | null };

export const TOP_KEY = "top-of-page";
const SMALL = new Set(["a", "an", "and", "the", "of", "our", "your", "we", "us", "to", "for", "with", "at", "in", "on"]);

/** The words that identify a heading: lowercase, punctuation and small words dropped, sorted. */
export function words(label: string): string[] {
  const all = label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
  const kept = all.filter((w) => !SMALL.has(w));
  return [...new Set(kept.length ? kept : all)].sort();
}

/** A heading's key. `pairs` maps one heading to another ("Why us": "Why Acme"), and both get the first one's key. */
export function keyOf(label: string, pairs: Record<string, string> = {}): string {
  const k = words(label).join("-");
  for (const [a, b] of Object.entries(pairs)) {
    const ka = words(a).join("-");
    if (k === ka || k === words(b).join("-")) return ka;
  }
  return k;
}

/** One page's headings (any order) into contiguous sections that cover the whole page from 0 to `pageHeight`. */
export function toSections(headings: Heading[], pageHeight: number, pairs: Record<string, string> = {}): Section[] {
  const sorted = [...headings].filter((h) => h.top >= 0 && h.top < pageHeight).sort((a, b) => a.top - b.top);
  const starts: Heading[] = [];
  for (const h of sorted) {
    // Two headings in one band (a heading and its subtitle heading) make one section, named by the first.
    if (starts.length && h.top - (starts.at(-1)?.top ?? 0) < 8) continue;
    starts.push(h);
  }
  if (!starts.length || (starts[0]?.top ?? 0) > 0) starts.unshift({ label: "Top of page", top: 0 });
  const seen = new Map<string, number>();
  return starts.map((h, i) => {
    let key = h.top === 0 && h.label === "Top of page" ? TOP_KEY : keyOf(h.label, pairs);
    // The same heading twice on one page ("Learn more") gets -2, -3 so every key is unique per page.
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n > 1) key = `${key}-${n}`;
    const end = starts[i + 1]?.top ?? pageHeight;
    return { key, label: h.label, top: h.top, height: end - h.top };
  });
}

/**
 * The rows of the section rail: every key any source has, in page order.
 * Keys a later source adds slot in after the last key they follow on that page, so a new section shows where it sits.
 */
export function rows(pages: Section[][]): Row[] {
  const out: Row[] = [];
  for (const page of pages) {
    let at = -1;
    for (const s of page) {
      const i = out.findIndex((r) => r.key === s.key);
      if (i >= 0) at = i;
      else out.splice(++at, 0, { key: s.key, label: s.label, ...(s.depth !== undefined && { depth: s.depth, parent: s.parent ?? null }) });
    }
  }
  return out;
}

/**
 * Fuzzy fallback: a heading with no exact match pairs with another source's unmatched heading when one's words
 * contain all of the other's ("Partners" ↔ "Technology partners"). Rewrites keys in place; returns how many it paired.
 */
export function pairLoose(pages: Section[][]): number {
  let paired = 0;
  const counts = (key: string) => pages.filter((p) => p.some((s) => s.key === key)).length;
  for (const [pi, page] of pages.entries()) {
    for (const s of page) {
      if (counts(s.key) > 1 || s.key === TOP_KEY) continue;
      const mine = words(s.label);
      for (const [qi, other] of pages.entries()) {
        if (qi === pi) continue;
        const hit = other.find((o) => {
          if (counts(o.key) > 1 || o.key === TOP_KEY) return false;
          const theirs = words(o.label);
          const [small, big] = mine.length <= theirs.length ? [mine, theirs] : [theirs, mine];
          return small.length > 0 && small.every((w) => big.includes(w));
        });
        // The later page takes the earlier page's key, so the rail keeps the first source's names.
        const [keep, change, into] = pi < qi ? [s, hit, other] : [hit, s, page];
        if (keep && change && !into.some((x) => x.key === keep.key)) {
          change.key = keep.key;
          paired++;
          break;
        }
      }
    }
  }
  return paired;
}
