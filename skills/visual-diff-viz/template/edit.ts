// The pure half of the viewer's Setup editor: text forms for rects and bands, the region tree's edits, and renames that
// reach everything a name appears in. It lives in template/ so the viz server serves it beside the viewer as edit.js (the test
// imports it from here); it imports nothing but types, which are stripped.
import type { Bands, Rect, Region } from "./types.js";

export type RectValue = Rect | Record<string, Rect>;
/** Where a region sits in the tree: the index in the page's list, then in that region's children, and so on. */
export type Path = number[];

const num = (s: string): number => (s.trim() === "" ? Number.NaN : Number(s));

/** A region's rect as the text Setup shows: `x, y, w, h`, or `1920: x, y, w, h; 390: x, y, w, h` when it differs per width. */
export function formatRect(r: RectValue | undefined): string {
  if (r === undefined) return "";
  return Array.isArray(r) ? r.join(", ") : Object.entries(r).map(([w, x]) => `${w}: ${x.join(", ")}`).join("; ");
}

const rectOf = (text: string): Rect | null => {
  const n = text.split(/[\s,]+/u).filter(Boolean).map(num);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the length check above makes it four numbers
  return n.length === 4 && n.every(Number.isFinite) ? (n as Rect) : null;
};

/** The text back into a rect. Empty means none; anything else that isn't four numbers (or width: four numbers, separated by
 * `;` or a new line) is an error to show beside the field. */
export function parseRect(text: string): { value: RectValue | undefined } | { error: string } {
  const t = text.trim();
  if (!t) return { value: undefined };
  if (!/[:=]/u.test(t)) {
    const r = rectOf(t);
    return r ? { value: r } : { error: "a rect is four numbers: x, y, w, h" };
  }
  const out: Record<string, Rect> = {};
  for (const part of t.split(/[;\n]/u).map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\w+)\s*[:=]\s*(.*)$/u.exec(part);
    const r = m ? rectOf(m[2] ?? "") : null;
    if (!m || !r) return { error: `"${part}": write a width, a colon and four numbers, e.g. 1920: 0, 0, 1920, 114` };
    out[m[1] ?? ""] = r;
  }
  return { value: out };
}

/** Bands as the text Setup shows: a `label: top` line each, or `@1920` lines that open a block of them per width. */
export function formatBands(b: Bands): string {
  const per = Object.values(b).some((v) => typeof v === "object");
  const lines = (m: Record<string, number>) => Object.entries(m).map(([l, t]) => `${l}: ${t}`);
  /* oxlint-disable typescript/no-unsafe-type-assertion -- `per` says which of the two Bands shapes b is */
  return per
    ? Object.entries(b as Record<string, Record<string, number>>).flatMap(([w, m]) => [`@${w}`].concat(lines(m))).join("\n")
    : lines(b as Record<string, number>).join("\n");
  /* oxlint-enable typescript/no-unsafe-type-assertion */
}

/** The text back into bands. Every line is `label: top` (the last colon splits it) or `@width`; once any `@width` is used,
 * every band must sit under one. */
export function parseBands(text: string): { value: Bands } | { error: string } {
  const flat: Record<string, number> = {};
  const per: Record<string, Record<string, number>> = {};
  let at: string | null = null;
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const w = /^@(\w+)$/u.exec(line);
    if (w) {
      at = w[1] ?? "";
      per[at] ??= {};
      continue;
    }
    const k = line.lastIndexOf(":");
    const top = k < 0 ? Number.NaN : num(line.slice(k + 1));
    if (k < 1 || !Number.isFinite(top)) return { error: `line ${i + 1}: write "label: top in px" or "@width"` };
    (at === null ? flat : (per[at] ??= {}))[line.slice(0, k).trim()] = top;
  }
  const hasPer = Object.keys(per).length > 0;
  if (hasPer && Object.keys(flat).length > 0) return { error: "once a width is used (@1920), put every band under one" };
  return { value: hasPer ? per : flat };
}

// ---- the region tree. Every edit returns a new tree and leaves the old one alone.

const kids = (r: Region): Region[] => r.children ?? [];
/** A region with these children; none at all drops the key, so an emptied parent is written as it was before it had any. */
function withKids(r: Region, children: Region[]): Region {
  const { children: _old, ...rest } = r;
  return children.length > 0 ? { ...rest, children } : rest;
}

/** The list a path's last index lives in, and the region at the path. */
export function regionAt(tree: Region[], path: Path): Region | undefined {
  let list = tree;
  let r: Region | undefined;
  for (const i of path) {
    r = list[i];
    list = r ? kids(r) : [];
  }
  return r;
}

/** `list` with the siblings at `path` (down to its parent) rewritten by `edit`. */
function editList(tree: Region[], parent: Path, edit: (list: Region[]) => Region[]): Region[] {
  const [i, ...rest] = parent;
  if (i === undefined) return edit(tree);
  return tree.map((r, j) => (j === i ? withKids(r, editList(kids(r), rest, edit)) : r));
}

/** Changes the region at `path` (its name, selector, rect), leaving its children alone. */
export function updateRegion(tree: Region[], path: Path, patch: Partial<Region> | ((r: Region) => Region)): Region[] {
  const at = path.at(-1);
  return editList(tree, path.slice(0, -1), (l) => l.map((r, j) => (j === at ? (typeof patch === "function" ? patch(r) : { ...r, ...patch }) : r)));
}

/** A name no sibling has: "Region", "Region 2", … */
function freshName(siblings: Region[]): string {
  const taken = new Set(siblings.map((r) => r.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? "Region" : `Region ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/** A new region at the end of `parent`'s children (the page's list when `parent` is null), with the selector still to fill in. */
export function addRegion(tree: Region[], parent: Path | null): { tree: Region[]; path: Path } {
  const list = parent ? kids(regionAt(tree, parent) ?? { name: "" }) : tree;
  const made: Region = { name: freshName(list), selector: "" };
  return { tree: editList(tree, parent ?? [], (l) => [...l, made]), path: [...(parent ?? []), list.length] };
}

export const removeRegion = (tree: Region[], path: Path): Region[] => editList(tree, path.slice(0, -1), (l) => l.filter((_, j) => j !== path.at(-1)));

/** One place up or down among its siblings; the path it ends at, or null when it's already at that end. */
export function moveRegion(tree: Region[], path: Path, by: -1 | 1): { tree: Region[]; path: Path } | null {
  const i = path.at(-1) ?? 0;
  const parent = path.slice(0, -1);
  const size = parent.length > 0 ? kids(regionAt(tree, parent) ?? { name: "" }).length : tree.length;
  if (i + by < 0 || i + by >= size) return null;
  const swap = (l: Region[]) => l.map((r, j) => (j === i ? (l[i + by] ?? r) : j === i + by ? (l[i] ?? r) : r));
  return { tree: editList(tree, parent, swap), path: [...parent, i + by] };
}

/** Makes the region the last child of the sibling above it; null when it has none. */
export function indentRegion(tree: Region[], path: Path): { tree: Region[]; path: Path } | null {
  const i = path.at(-1) ?? 0;
  const parent = path.slice(0, -1);
  const me = regionAt(tree, path);
  const above = i > 0 ? regionAt(tree, [...parent, i - 1]) : undefined;
  if (!me || !above) return null;
  const moved = editList(tree, parent, (l) => l.filter((_, j) => j !== i).map((r, j) => (j === i - 1 ? withKids(r, [...kids(r), me]) : r)));
  return { tree: moved, path: [...parent, i - 1, kids(above).length] };
}

/** Takes the region out of its parent and puts it just after it; null when it's already at the top level. */
export function outdentRegion(tree: Region[], path: Path): { tree: Region[]; path: Path } | null {
  if (path.length < 2) return null;
  const me = regionAt(tree, path);
  if (!me) return null;
  const parent = path.slice(0, -1);
  const grand = parent.slice(0, -1);
  const pi = parent.at(-1) ?? 0;
  const without = removeRegion(tree, path);
  const placed = editList(without, grand, (l) => [...l.slice(0, pi + 1), me, ...l.slice(pi + 1)]);
  return { tree: placed, path: [...grand, pi + 1] };
}

/** Every region with its path, depth first: the rows of the tree editor. */
export function walk(tree: Region[], under: Path = []): { region: Region; path: Path }[] {
  return tree.flatMap((region, i) => [{ region, path: [...under, i] }, ...walk(kids(region), [...under, i])]);
}

// ---- names that appear in more than one place

/** `obj` with the key `from` called `to`, in the same position. */
export function renameKey<T>(obj: Record<string, T>, from: string, to: string): Record<string, T> {
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k === from ? to : k, v]));
}

type Named = {
  pages: Record<string, unknown>;
  sources: Record<string, Record<string, string>>;
  notes: Record<string, string>;
};

/** A page renamed everywhere it is named: the pages, each source's entry for it, and the notes written for it (`<page>/…`). */
export function renamePage<T extends Named>(cfg: T, from: string, to: string): T {
  if (from === to) return cfg;
  const sources = Object.fromEntries(Object.entries(cfg.sources).map(([n, s]) => [n, renameKey(s, from, to)]));
  const notes = Object.fromEntries(Object.entries(cfg.notes).map(([k, v]) => [k.startsWith(`${from}/`) ? `${to}/${k.slice(from.length + 1)}` : k, v]));
  return { ...cfg, pages: renameKey(cfg.pages, from, to), sources, notes };
}

/** A page removed, with each source's entry for it and its notes. */
export function removePage<T extends Named>(cfg: T, name: string): T {
  const { [name]: _gone, ...pages } = cfg.pages;
  const sources = Object.fromEntries(
    Object.entries(cfg.sources).map(([n, s]) => {
      const { [name]: _f, ...rest } = s;
      return [n, rest];
    }),
  );
  const notes = Object.fromEntries(Object.entries(cfg.notes).filter(([k]) => !k.startsWith(`${name}/`)));
  return { ...cfg, pages, sources, notes };
}

/** A source with its entry for a page set; an empty value removes the entry (the source has no such page). */
export function setCell(s: Record<string, string>, page: string, value: string): Record<string, string> {
  if (value.trim()) return { ...s, [page]: value };
  const { [page]: _gone, ...rest } = s;
  return rest;
}

/** The key each region gets in compare.ts's data (lib/layout.ts's flatten), by path: names slugged and joined by "/". */
export function regionKeys(tree: Region[], under = ""): { path: Path; key: string }[] {
  const slug = (n: string) => n.replaceAll(/[^\p{L}\p{N}]+/gu, "-").replaceAll(/^-|-$/gu, "").toLowerCase() || "region";
  return tree.flatMap((r, i) => {
    const key = under ? `${under}/${slug(r.name)}` : slug(r.name);
    return [{ path: [i], key }, ...regionKeys(kids(r), key).map((x) => ({ path: [i, ...x.path], key: x.key }))];
  });
}
