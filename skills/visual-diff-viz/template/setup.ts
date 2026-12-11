// The viewer's Setup: a form for everything compare.json holds (pages, sources, regions, bands, widths, headings, pairs,
// notes), a recapture button per source, and a picker that draws a region's box on a screenshot. app.ts loads this only
// when the visual-diff-viz API is up; the one-file copy never does. The pure parts (text forms, tree edits, renames) are edit.ts.
import { esc, need } from "@viz/kit";
import {
  addRegion,
  formatBands,
  formatRect,
  indentRegion,
  moveRegion,
  outdentRegion,
  parseBands,
  parseRect,
  regionAt,
  regionKeys,
  removePage,
  removeRegion,
  renameKey,
  renamePage,
  setCell,
  updateRegion,
  walk,
  type Path,
} from "./edit.js";
import { parseKey } from "./history.js";
import type { Bands, Region } from "./types.js";

export type Source = Record<string, string>; // page name -> URL or file
/** A source made of a git range (lib/commits.ts has the rules). */
export type Range = { repo: string; base: string; head: string; serve: string; cwd?: string; copy?: string[]; link?: string[]; worktree?: string; commitUrl?: string; only?: (string | number)[]; exclude?: string[]; baseline?: boolean; [k: string]: unknown };
type Page = { bands: Bands; regions: Region[]; [k: string]: unknown };
/** compare.json (lib/config.ts has the rules); keys this form doesn't know ride along untouched. */
export type Cfg = {
  pages: Record<string, Page>;
  sources: Record<string, Source>;
  widths: Record<string, string[]>;
  ranges?: Record<string, Range>;
  pairs: Record<string, string>;
  viewports: string[];
  headings: string;
  notes: Record<string, string>;
  open?: string[];
  [k: string]: unknown;
};
type Shot = { img: string; w: number; h: number; from: string; at: string; run: string };
type Box = { key: string; top: number; height: number; x?: number | undefined; w?: number | undefined };
export type SetupData = {
  name: string;
  pages: string[];
  shots: Record<string, Record<string, Record<string, Shot>>>; // item (`source@run`) -> page -> viewport
  sections: Record<string, Record<string, Record<string, Box[]>>>;
  config: Cfg;
  configFile?: string | undefined;
};
export type SetupCtx = {
  data: SetupData;
  api: string; // the API's base for this comparison, ending in "/"
  page: string; // the page the viewer is on: the form opens on it
  color: (source: string) => string;
  start: (body: unknown) => Promise<void>; // saves and runs, then the viewer reloads
};

const key = (p: Path): string => p.join(".");
const pathOf = (s: string | undefined): Path => (s ?? "").split(".").filter(Boolean).map(Number);
const omit = <T extends object>(o: T, k: keyof T): T => {
  const { [k]: _gone, ...rest } = o;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the rest of an object without one key is still a T for the keys callers read
  return rest as T;
};
const when = (iso: string | undefined): string => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "not captured");

// oxlint-disable-next-line eslint/max-lines-per-function -- the editor is one closure over its draft state; splitting it is a rewrite
export function mountSetup(host: HTMLElement, ctx: SetupCtx): void {
  const { data } = ctx;
  let draft: Cfg = structuredClone(data.config);
  let renames: Record<string, string> = {}; // source: first name -> name now
  let pageRenames: Record<string, string> = {};
  let tab = ctx.page in draft.pages ? ctx.page : (Object.keys(draft.pages)[0] ?? "");
  let sel: Path | null = null; // the region row being shown on the picker
  let pickAt = ""; // "<source>|<viewport>"
  let thisWidth = false;
  const issues = new Map<string, string>(); // text the form couldn't read, by field
  let serverError = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  const page = (): Page => draft.pages[tab] ?? { bands: {}, regions: [] };
  const setPage = (patch: Partial<Page>): void => {
    draft = { ...draft, pages: { ...draft.pages, [tab]: { ...page(), ...patch } } };
  };
  /** The first name a renamed thing had, so the server can move its captures. */
  const trace = (map: Record<string, string>, now: string): string => Object.keys(map).find((k) => map[k] === now) ?? now;

  // ---- the form

  /** The grid: a row per source, a column per page, a URL or file in each cell; an empty cell means the source has no such page. */
  function sourcesHtml(): string {
    const pages = Object.keys(draft.pages);
    const head = pages
      .map((p) => `<th data-pg="${esc(p)}"><span class="pgh"><input data-f="pname" value="${esc(p)}" aria-label="Page name"><button type="button" data-act="premove" title="Remove this page" aria-label="Remove page ${esc(p)}">✕</button></span></th>`)
      .join("");
    const rows = Object.entries(draft.sources).map(([name, src]) => {
      const cells = pages.map((p) => `<td><input data-f="sfrom" data-page="${esc(p)}" class="from" value="${esc(src[p] ?? "")}" placeholder="not on this source" aria-label="${esc(name)}, ${esc(p)}: URL or file"></td>`).join("");
      const at = Object.entries(newest(name)).map(([v, c]) => `<span class="at">${esc(v)}: ${esc(when(c.shot.at))}</span>`).join("<br>");
      return `<tr data-src="${esc(name)}"><td><i class="sw" style="--sc:${ctx.color(name)}"></i><input data-f="sname" value="${esc(name)}" aria-label="Source name"></td>${cells}
        <td><input data-f="swidths" value="${esc((draft.widths[name] ?? []).join(", "))}" placeholder="every width" aria-label="Widths ${esc(name)} exists at"></td>
        <td>${at || '<span class="hint">not captured yet</span>'}</td>
        <td class="acts"><button type="button" data-act="sup" title="Move up: sources show in this order, each in its own colour" aria-label="Move ${esc(name)} up">↑</button><button type="button" data-act="sdown" title="Move down" aria-label="Move ${esc(name)} down">↓</button> <button type="button" data-act="srecapture" title="Capture this source again; the old captures stay in its history">Recapture</button> <button type="button" data-act="sremove">Remove</button></td></tr>`;
    });
    return `<h3>Sources and pages</h3>
      <p class="hint">One row per source, one column per page. Each cell is the URL or file that source has for that page; leave it empty if the source has no such page. Widths: empty for every width, or the ones the source exists at (a design made at 1920). Every capture of a source is kept: Recapture adds one to its history (see the viewer's History button), and the history below can be pruned.</p>
      <div class="gridwrap"><table class="grid"><thead><tr><th>Source</th>${head}<th>Widths</th><th>Captured (${esc(tab)})</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table></div>
      <button type="button" data-act="sadd">+ Add source</button> <button type="button" data-act="padd">+ Add page</button>`;
  }

  function regionsHtml(): string {
    const rows = walk(page().regions).map(({ region: r, path }) => {
      const k = key(path);
      const on = sel !== null && key(sel) === k;
      const bad = issues.get(`rect:${k}`);
      return `<div class="rrow${on ? " sel" : ""}" data-path="${k}" style="--depth:${path.length - 1}">
        <input data-f="rname" value="${esc(r.name)}" aria-label="Region name" placeholder="Name">
        <input data-f="rsel" class="mono" value="${esc(r.selector ?? "")}" aria-label="Selector" placeholder="CSS selector (live or HTML source)">
        <input data-f="rrect" class="mono" value="${esc(formatRect(r.rect))}" aria-label="Rect" placeholder="x, y, w, h (image source)">
        <span class="tools"><button type="button" data-act="rup" title="Move up" aria-label="Move up">↑</button><button type="button" data-act="rdown" title="Move down" aria-label="Move down">↓</button><button type="button" data-act="routdent" title="Outdent: make it a sibling of its parent" aria-label="Outdent">←</button><button type="button" data-act="rindent" title="Indent: make it a child of the region above" aria-label="Indent">→</button><button type="button" data-act="rchild" title="Add a child region">+ child</button><button type="button" data-act="rshow" title="Show it on a screenshot, and drag there to set its rect" aria-pressed="${on}">◎ pick</button><button type="button" data-act="rremove" title="Remove it and its children" aria-label="Remove region">✕</button></span>
        <div class="fieldmsg" data-msg="rect:${k}">${bad ? esc(bad) : ""}</div></div>`;
    });
    const bands = formatBands(page().bands);
    const badBands = issues.get("bands");
    return `<h3>Parts of <span class="group seg" id="setuptabs">${Object.keys(draft.pages).map((n) => `<button type="button" data-act="tab" data-v="${esc(n)}" aria-pressed="${n === tab}">${esc(n)}</button>`).join("")}</span></h3>
      <p class="hint">Regions are named, nested parts of the page; each is cropped from every source and compared on its own. A live or HTML source finds it by selector (a child's is looked up inside its parent's; <code>:scope &gt; nav</code> for a direct child); an image source uses the rect, <code>x, y, w, h</code> or <code>1920: x, y, w, h; 390: …</code> per width. A file source prefers the rect.</p>
      <div class="tree">${rows.join("") || '<p class="hint">No regions: this page is cut by the bands below, or by headings.</p>'}</div>
      <button type="button" data-act="radd">+ Add region</button>
      <div id="pickhost"></div>
      <h4>Bands</h4>
      <p class="hint">Used when the page has no regions: cut every source at these y offsets. One <code>label: top</code> per line; under <code>@1920</code> / <code>@390</code> lines they apply at that width only, and a width with none is cut by headings.</p>
      <textarea data-f="bands" rows="4" class="mono" aria-label="Bands" placeholder="Header: 0&#10;Footer: 1255">${esc(bands)}</textarea><div class="fieldmsg" data-msg="bands">${badBands ? esc(badBands) : ""}</div>`;
  }

  /** A source can be a git range, captured commit by commit (commit mode): where the repo is, what to serve, which commits. */
  function rangesHtml(): string {
    const field = (name: string, k: string, label: string, value: string, hint = ""): string =>
      `<label class="rgf"><span>${esc(label)}</span><input data-f="rg" data-k="${k}" class="mono" value="${esc(value)}" aria-label="${esc(`${name}: ${label}`)}"${hint ? ` placeholder="${esc(hint)}"` : ""}></label>`;
    const rows = Object.keys(draft.sources).map((name) => {
      const r = draft.ranges?.[name];
      if (!r) return `<tr data-src="${esc(name)}"><td>${esc(name)}</td><td><button type="button" data-act="rgadd">Make it a git range</button></td></tr>`;
      const only = (r.only ?? []).join("\n");
      return `<tr data-src="${esc(name)}"><td>${esc(name)}</td><td><div class="rg">
        ${field(name, "repo", "Repository", r.repo, "~/code/app")}${field(name, "base", "Base", r.base, "commit the range starts after")}${field(name, "head", "Head", r.head, "branch or commit")}
        ${field(name, "serve", "Serve with", r.serve, "npx vite --port 5201")}${field(name, "cwd", "Run in", r.cwd ?? "", "folder in the worktree")}
        ${field(name, "copy", "Copy in", (r.copy ?? []).join(", "), "untracked files the app needs, comma separated")}${field(name, "link", "Link in", (r.link ?? []).join(", "), "node_modules, a sibling service")}
        ${field(name, "worktree", "Worktree", r.worktree ?? "", "default: beside compare.json")}${field(name, "commitUrl", "Commit link", r.commitUrl ?? "", "https://gitlab…/-/commit/{sha}")}
        <label class="rgf"><span>Only</span><textarea data-f="rg" data-k="only" rows="3" class="mono" aria-label="${esc(name)}: only these commits" placeholder="one commit message, or its number from 1, per line; empty for all">${esc(only)}</textarea></label>
        <label class="rgf"><span>Exclude</span><textarea data-f="rg" data-k="exclude" rows="2" class="mono" aria-label="${esc(name)}: leave these commits out" placeholder="one SHA or commit message per line: left out, and the rest numbered without them">${esc((r.exclude ?? []).join("\n"))}</textarea></label>
        <label class="rgf"><span>Baseline</span><input type="checkbox" data-f="rg" data-k="baseline"${r.baseline === false ? "" : " checked"} aria-label="${esc(name)}: capture the base commit too"> capture the base commit too</label>
        <button type="button" data-act="rgremove">Not a range</button></div></td></tr>`;
    });
    return `<h3>Git ranges</h3><p class="hint">A source can be a git range: each commit is checked out in a worktree of its own, the app is served from it (its pages' URLs above must point at that server), and the pages are captured, one capture per commit. The viewer then lists the commits and compares each with its parent. Capturing is heavy, so it only runs when you press <b>Recapture</b> on the source.</p>
      <table><thead><tr><th>Source</th><th>Range</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }

  /** What each source has kept, and a way to drop the old: the newest capture of every page and width always stays. */
  function historyHtml(): string {
    const rows = Object.keys(draft.sources).map((name) => {
      const runs = [...new Set(Object.keys(data.shots).filter((k) => parseKey(k).source === name).map((k) => parseKey(k).run))].toSorted();
      const first = runs[0];
      return `<tr data-src="${esc(name)}"><td>${esc(name)}</td><td>${runs.length} capture${runs.length === 1 ? "" : "s"}${first ? `, since ${esc(new Date(first).toLocaleDateString([], { month: "short", day: "numeric" }))}` : ""}</td>
        <td class="acts"><label>older than <input data-f="pruned" type="number" min="0" value="30" style="width:64px" aria-label="Days"> days</label> <button type="button" data-act="sprune"${runs.length < 2 ? " disabled" : ""}>Prune</button></td></tr>`;
    });
    return `<h3>History</h3><p class="hint">Deleting is explicit: nothing is removed by a recapture. Pruning drops a source's captures that began more than that many days ago, on every page and width, except the newest of each. One capture at a time can be deleted from the viewer's History list.</p>
      <table><thead><tr><th>Source</th><th>Kept</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }

  function notesHtml(): string {
    const rows = Object.entries(draft.notes).map(
      ([k, v]) =>
        `<tr data-note="${esc(k)}"><td><input data-f="nkey" list="notekeys" value="${esc(k)}" aria-label="Note for"></td><td><input data-f="ntext" class="from" value="${esc(v)}" aria-label="Note text"></td><td class="acts"><button type="button" data-act="nremove">Remove</button></td></tr>`,
    );
    const names = Object.entries(draft.pages).flatMap(([p, pg]) => walk(pg.regions).flatMap(({ region }) => [`${p}/${region.name}`, region.name]));
    return `<h3>Notes</h3><p class="hint">A sentence shown under a part in the rail. The key is a part's name (every page) or <code>Page/name</code> (one page).</p>
      <table><thead><tr><th>Part</th><th>Note</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>
      <datalist id="notekeys">${[...new Set(names)].map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      <button type="button" data-act="nadd">+ Add note</button>`;
  }

  function otherHtml(): string {
    const pairs = Object.entries(draft.pairs).map(([a, b]) => `${a} = ${b}`).join("\n");
    return `<h3>Widths, headings, pairs</h3><dl>
      <dt><label for="f-vps">Viewports</label></dt><dd><input id="f-vps" data-f="viewports" value="${esc(draft.viewports.join(", "))}"><div class="hint">desktop, phone, or a width in px (320 to 3840), separated by commas.</div></dd>
      <dt><label for="f-head">Sections start at</label></dt><dd><input id="f-head" data-f="headings" value="${esc(draft.headings)}"><div class="hint">CSS selector for pages with neither regions nor bands. Takes effect for each source the next time it's captured.</div></dd>
      <dt><label for="f-open">Opens ticked</label></dt><dd><input id="f-open" data-f="open" value="${esc((draft.open ?? []).join(", "))}" placeholder="${esc(Object.keys(draft.sources).slice(0, 2).join(", "))}"><div class="hint">The captures ticked when the viewer opens with no link, in order: a source's newest (a git range's last commit, <b>proposed</b>), or <code>&lt;range&gt;:before</code> for a range's base. Empty: the first two sources. The rest stay in the source bar to tick.</div></dd>
      <dt><label for="f-pairs">Heading pairs</label></dt><dd><textarea id="f-pairs" data-f="pairs" rows="3" placeholder="Why us = Why Acme">${esc(pairs)}</textarea><div class="hint">One per line, for a section whose heading was renamed.</div></dd></dl>`;
  }

  function render(): void {
    const y = scrollY;
    host.innerHTML = `<form class="setup" id="setupform" novalidate>
      <h2>Setup</h2>
      <p class="hint">Edits everything in compare.json${data.configFile ? ` (${esc(data.configFile)})` : ""}. Save and rebuild writes it and captures what is new or changed; the rest is kept.</p>
      ${sourcesHtml()}${rangesHtml()}${regionsHtml()}${historyHtml()}${notesHtml()}${otherHtml()}
      <div class="err" id="seterr" role="alert"></div>
      <div class="actions"><button type="submit" class="primary" id="setsave">Save and rebuild</button><button type="button" data-act="revert">Revert changes</button><span class="hint" id="setdirty"></span></div>
      <details><summary>compare.json as it will be saved</summary><pre id="setjson"></pre></details></form>`;
    renderPick();
    status();
    scrollTo(0, y);
  }

  // ---- the picker: a screenshot with every region's box, and a drag that sets the selected one's rect

  /** A source's newest capture of this page at each width, with the item key its sections are under. */
  const newest = (source: string): Record<string, { key: string; shot: Shot }> => {
    const out: Record<string, { key: string; shot: Shot }> = {};
    for (const item of Object.keys(data.shots).toSorted((x, y) => parseKey(x).run.localeCompare(parseKey(y).run)))
      if (parseKey(item).source === source) for (const [vp, shot] of Object.entries(data.shots[item]?.[tab] ?? {})) out[vp] = { key: item, shot };
    return out;
  };
  const shotsHere = (): { at: string; src: string; key: string; vp: string; shot: Shot }[] =>
    Object.keys(draft.sources).flatMap((src) => Object.entries(newest(src)).map(([vp, c]) => ({ at: `${src}|${vp}`, src, key: c.key, vp, shot: c.shot })));

  const rectNow = (r: Region | undefined, vp: string): [number, number, number, number] | null => (!r?.rect ? null : Array.isArray(r.rect) ? r.rect : (r.rect[vp] ?? null));
  const px = (n: number, of: number): string => `${(100 * n) / of}%`;

  function renderPick(): void {
    const el = host.querySelector<HTMLElement>("#pickhost");
    if (!el) return;
    const region = sel ? regionAt(page().regions, sel) : undefined;
    if (!sel || !region) {
      el.innerHTML = "";
      return;
    }
    const all = shotsHere();
    const cur = all.find((x) => x.at === pickAt) ?? all[0];
    if (!cur) {
      el.innerHTML = `<p class="hint">Nothing captured for ${esc(tab)} yet: save to capture, then pick.</p>`;
      return;
    }
    pickAt = cur.at;
    const at = key(sel);
    const k = regionKeys(page().regions).find((x) => key(x.path) === at)?.key;
    const boxes = (data.sections[cur.key]?.[tab]?.[cur.vp] ?? []).map((b) => {
      const style = `left:${px(b.x ?? 0, cur.shot.w)};top:${px(b.top, cur.shot.h)};width:${px(b.w ?? cur.shot.w, cur.shot.w)};height:${px(b.height, cur.shot.h)}`;
      return `<i class="pbox${b.key === k ? " cur" : ""}" style="${style}" title="${esc(b.key)}"></i>`;
    });
    const mine = rectNow(region, cur.vp);
    const draftBox = mine ? `<i class="pbox draft" style="left:${px(mine[0], cur.shot.w)};top:${px(mine[1], cur.shot.h)};width:${px(mine[2], cur.shot.w)};height:${px(mine[3], cur.shot.h)}" title="rect"></i>` : "";
    el.innerHTML = `<div class="pick"><div class="pickbar2">Showing <b>${esc(region.name)}</b> on
        <select data-f="pickat" aria-label="Screenshot">${all.map((x) => `<option value="${esc(x.at)}"${x.at === cur.at ? " selected" : ""}>${esc(x.src)} · ${esc(x.vp)}</option>`).join("")}</select>
        <label><input type="checkbox" data-f="thiswidth"${thisWidth ? " checked" : ""}> a rect for this width only</label>
        <span class="hint">Grey: where each region was found on the last run. Dashed: this region's rect. Drag on the picture to set its rect (${cur.shot.w} × ${cur.shot.h} px).</span></div>
        <div class="pickwrap" data-w="${cur.shot.w}" data-h="${cur.shot.h}"><img src="${esc(cur.shot.img)}" alt="${esc(cur.src)} at ${esc(cur.vp)}" draggable="false">${boxes.join("")}${draftBox}<i class="pbox rub" hidden></i></div></div>`;
  }

  /** Writes a dragged rect into the selected region, and into its field. */
  function applyRect(vp: string, rect: [number, number, number, number]): void {
    if (!sel) return;
    const r = regionAt(page().regions, sel);
    if (!r) return;
    const per = thisWidth || (r.rect !== undefined && !Array.isArray(r.rect));
    const whole = r.rect;
    const base = Array.isArray(whole) ? Object.fromEntries(draft.viewports.map((v) => [v, whole])) : (whole ?? {});
    const value = per ? { ...base, [vp]: rect } : rect;
    setPage({ regions: updateRegion(page().regions, sel, (x) => ({ ...x, rect: value })) });
    const input = host.querySelector<HTMLInputElement>(`.rrow[data-path="${key(sel)}"] [data-f="rrect"]`);
    if (input) input.value = formatRect(value);
    issues.delete(`rect:${key(sel)}`);
    touch();
    renderPick();
  }

  // ---- saving and checking

  function touch(): void {
    status();
    clearTimeout(timer);
    timer = setTimeout(() => {
      // oxlint-disable-next-line eslint/no-void -- fire and forget: check() reports through status()
      void check();
    }, 250);
  }
  /** The viewer's validation is the server's: lib/config.ts's rules, asked as you type, nothing written. */
  async function check(): Promise<void> {
    try {
      const res = await fetch(`${ctx.api}check`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ config: draft }) });
      const out: unknown = await res.json();
      serverError = typeof out === "object" && out !== null && "error" in out && typeof out.error === "string" ? out.error : "";
    } catch {
      serverError = ""; // the save will say
    }
    status();
  }
  function status(): void {
    const err = host.querySelector<HTMLElement>("#seterr");
    if (!err) return;
    const first = [...issues.values()][0] ?? serverError;
    err.textContent = first;
    need<HTMLButtonElement>("#setsave", host).disabled = first !== "";
    const dirty = JSON.stringify(draft) !== JSON.stringify(data.config);
    need("#setdirty", host).textContent = dirty ? "Unsaved changes" : "";
    need("#setjson", host).textContent = JSON.stringify(draft, null, 2);
  }
  const msg = (id: string, text: string): void => {
    const el = host.querySelector<HTMLElement>(`[data-msg="${id}"]`);
    if (el) el.textContent = text;
    if (text) issues.set(id, text);
    else issues.delete(id);
  };

  // ---- edits

  const srcName = (el: Element): string => el.closest<HTMLElement>("[data-src]")?.dataset["src"] ?? "";
  const unique = (taken: Record<string, unknown>, base: string): string => {
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} ${n}`;
      if (!(name in taken)) return name;
    }
  };
  const regionRow = (el: Element): Path => pathOf(el.closest<HTMLElement>("[data-path]")?.dataset["path"]);

  // oxlint-disable-next-line eslint/complexity -- one handler routes every field of the form by its data-f; splitting it is a rewrite
  host.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
    const f = t.dataset["f"];
    const v = t.value;
    if (f === "sfrom") {
      const name = srcName(t);
      draft = { ...draft, sources: { ...draft.sources, [name]: setCell(draft.sources[name] ?? {}, t.dataset["page"] ?? "", v) } };
    } else if (f === "swidths") {
      const list = v.split(/[,\s]+/u).filter(Boolean);
      const { [srcName(t)]: _old, ...others } = draft.widths;
      draft = { ...draft, widths: list.length > 0 ? { ...others, [srcName(t)]: list } : others };
    }
    else if (f === "rg" && t.dataset["k"]) {
      const name = srcName(t);
      const k = t.dataset["k"];
      const cur = draft.ranges?.[name];
      if (!cur) return;
      const list = (x: string): string[] => x.split(",").map((y) => y.trim()).filter(Boolean);
      const { [k]: _old, ...rest } = cur;
      /* oxlint-disable typescript/no-unsafe-type-assertion -- each branch spreads the old range plus one optional field: still a Range */
      const next: Range =
        k === "baseline" && t instanceof HTMLInputElement ? { ...rest, ...(t.checked ? {} : { baseline: false }) } as Range
        : k === "only" ? { ...rest, ...(v.trim() ? { only: v.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => (/^\d+$/u.test(x) ? Number(x) : x)) } : {}) } as Range
        : k === "exclude" ? { ...rest, ...(v.trim() ? { exclude: v.split("\n").map((x) => x.trim()).filter(Boolean) } : {}) } as Range
        : k === "copy" || k === "link" ? { ...rest, ...(list(v).length > 0 ? { [k]: list(v) } : {}) } as Range
        : ["cwd", "worktree", "commitUrl"].includes(k) ? { ...rest, ...(v.trim() ? { [k]: v } : {}) } as Range
        : { ...rest, [k]: v } as Range;
      /* oxlint-enable typescript/no-unsafe-type-assertion */
      draft = { ...draft, ranges: { ...draft.ranges, [name]: next } };
    } else if (f === "rname") setPage({ regions: updateRegion(page().regions, regionRow(t), { name: v }) });
    else if (f === "rsel") setPage({ regions: updateRegion(page().regions, regionRow(t), (r) => (v.trim() ? { ...r, selector: v } : omit(r, "selector"))) });
    else if (f === "rrect") {
      const path = regionRow(t);
      const out = parseRect(v);
      msg(`rect:${key(path)}`, "error" in out ? out.error : "");
      if (!("error" in out)) setPage({ regions: updateRegion(page().regions, path, (r) => (out.value === undefined ? omit(r, "rect") : { ...r, rect: out.value })) });
      else {
        status();
        return;
      }
      renderPick();
    } else if (f === "bands") {
      const out = parseBands(v);
      msg("bands", "error" in out ? out.error : "");
      if ("error" in out) {
        status();
        return;
      }
      setPage({ bands: out.value });
    } else if (f === "viewports") draft = { ...draft, viewports: v.split(/[,\s]+/u).filter(Boolean) };
    else if (f === "headings") draft = { ...draft, headings: v };
    else if (f === "open") {
      const list = v.split(/[,\s]+/u).filter(Boolean);
      const { open: _o, ...rest } = draft;
      draft = list.length > 0 ? { ...rest, open: list } : rest;
    }
    else if (f === "pairs") {
      const pairs: Record<string, string> = {};
      for (const line of v.split("\n")) {
        const i = line.indexOf("=");
        if (i > 0 && line.slice(i + 1).trim()) pairs[line.slice(0, i).trim()] = line.slice(i + 1).trim();
      }
      draft = { ...draft, pairs };
    } else if (f === "ntext") draft = { ...draft, notes: { ...draft.notes, [t.closest<HTMLElement>("[data-note]")?.dataset["note"] ?? ""]: v } };
    else return;
    touch();
  });

  // oxlint-disable-next-line eslint/complexity -- one handler routes every select and file input by its data-f; splitting it is a rewrite
  host.addEventListener("change", (e) => {
    const t = e.target;
    const f = t instanceof HTMLElement ? t.dataset["f"] : undefined;
    if (t instanceof HTMLInputElement && f === "sname") {
      const old = srcName(t);
      const to = t.value.trim();
      if (to === old) return;
      if (!to || to in draft.sources) {
        issues.set("sname", to ? `there is already a source called "${to}"` : "a source needs a name");
        status();
        t.value = old;
        issues.delete("sname");
        return;
      }
      const first = trace(renames, old);
      renames = { ...renames, [first]: to };
      if (first === to) renames = omit(renames, first);
      draft = { ...draft, sources: renameKey(draft.sources, old, to), widths: renameKey(draft.widths, old, to), ...(draft.open && { open: draft.open.map((o) => (o === old || o.startsWith(`${old}:`) ? to + o.slice(old.length) : o)) }) };
    } else if (t instanceof HTMLInputElement && f === "pname") {
      const old = t.closest<HTMLElement>("[data-pg]")?.dataset["pg"] ?? "";
      const to = t.value.trim();
      if (to === old) return;
      if (!to || to in draft.pages) {
        t.value = old;
        return;
      }
      const first = trace(pageRenames, old);
      pageRenames = { ...pageRenames, [first]: to };
      if (first === to) pageRenames = omit(pageRenames, first);
      draft = renamePage(draft, old, to);
      if (tab === old) tab = to;
    } else if (t instanceof HTMLInputElement && f === "nkey") {
      const old = t.closest<HTMLElement>("[data-note]")?.dataset["note"] ?? "";
      const to = t.value.trim();
      if (to === old) return;
      if (!to || to in draft.notes) {
        t.value = old;
        return;
      }
      draft = { ...draft, notes: renameKey(draft.notes, old, to) };
    } else if (t instanceof HTMLSelectElement && f === "pickat") {
      pickAt = t.value;
      renderPick();
      return;
    } else if (t instanceof HTMLInputElement && f === "thiswidth") {
      thisWidth = t.checked;
      return;
    } else return;
    render();
    touch();
  });

  const treeEdit = (path: Path, op: (tree: Region[], p: Path) => { tree: Region[]; path: Path } | null): void => {
    const out = op(page().regions, path);
    if (!out) return;
    setPage({ regions: out.tree });
    if (sel && key(sel) === key(path)) sel = out.path;
    issues.delete(`rect:${key(path)}`);
    render();
    touch();
  };

  // oxlint-disable-next-line eslint/complexity -- one handler routes every button by its data-act; splitting it is a rewrite
  host.addEventListener("click", (e) => {
    const b = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-act]") : null;
    const act = b?.dataset["act"];
    if (!b || !act) return;
    const path = regionRow(b);
    if (act === "sadd") draft = { ...draft, sources: { ...draft.sources, [unique(draft.sources, "source")]: {} } };
    else if (act === "rgadd") draft = { ...draft, ranges: { ...draft.ranges, [srcName(b)]: { repo: "", base: "", head: "", serve: "" } } };
    else if (act === "rgremove") {
      const { [srcName(b)]: _gone, ...left } = draft.ranges ?? {};
      const { ranges: _r, ...rest } = draft;
      draft = Object.keys(left).length > 0 ? { ...rest, ranges: left } : rest;
    } else if (act === "sremove") {
      const { [srcName(b)]: _gone, ...rest } = draft.sources;
      const { [srcName(b)]: _w, ...widths } = draft.widths;
      const gone = srcName(b);
      draft = { ...draft, sources: rest, widths, ...(draft.open && { open: draft.open.filter((o) => o.split(":")[0] !== gone) }) };
    } else if (act === "sup" || act === "sdown") {
      const names = Object.keys(draft.sources);
      const i = names.indexOf(srcName(b));
      const j = i + (act === "sup" ? -1 : 1);
      if (i < 0 || j < 0 || j >= names.length) return;
      [names[i], names[j]] = [names[j] ?? "", names[i] ?? ""];
      draft = { ...draft, sources: Object.fromEntries(names.map((n) => [n, draft.sources[n] ?? {}])) };
    } else if (act === "srecapture") {
      const name = srcName(b);
      // oxlint-disable-next-line eslint/no-void -- fire and forget: the page reloads when the run ends
      void ctx.start({ config: draft, renames, pageRenames, recapture: name });
      return;
    } else if (act === "sprune") {
      const name = srcName(b);
      const days = Number(b.closest("tr")?.querySelector<HTMLInputElement>('[data-f="pruned"]')?.value ?? "30");
      // oxlint-disable-next-line eslint/no-void -- fire and forget: the page reloads when the run ends
      void ctx.start({ config: draft, renames, pageRenames, prune: { source: name, before: new Date(Date.now() - days * 86_400_000).toISOString() } });
      return;
    } else if (act === "padd") draft = { ...draft, pages: { ...draft.pages, [unique(draft.pages, "Page")]: { bands: {}, regions: [] } } };
    else if (act === "premove") {
      if (Object.keys(draft.pages).length < 2) return;
      const name = b.closest<HTMLElement>("[data-pg]")?.dataset["pg"] ?? "";
      draft = removePage(draft, name);
    } else if (act === "tab") {
      tab = b.dataset["v"] ?? tab;
      sel = null;
    } else if (act === "radd") {
      const out = addRegion(page().regions, null);
      setPage({ regions: out.tree });
    } else if (act === "rchild") setPage({ regions: addRegion(page().regions, path).tree });
    else if (act === "rremove") {
      setPage({ regions: removeRegion(page().regions, path) });
      sel = null;
    } else if (act === "rup") return treeEdit(path, (t, p) => moveRegion(t, p, -1));
    else if (act === "rdown") return treeEdit(path, (t, p) => moveRegion(t, p, 1));
    else if (act === "rindent") return treeEdit(path, indentRegion);
    else if (act === "routdent") return treeEdit(path, outdentRegion);
    else if (act === "rshow") sel = sel && key(sel) === key(path) ? null : path;
    else if (act === "nadd") draft = { ...draft, notes: { ...draft.notes, [unique(draft.notes, "New note")]: "" } };
    else if (act === "nremove") {
      const { [b.closest<HTMLElement>("[data-note]")?.dataset["note"] ?? ""]: _gone, ...rest } = draft.notes;
      draft = { ...draft, notes: rest };
    } else if (act === "revert") {
      draft = structuredClone(data.config);
      renames = {};
      pageRenames = {};
      issues.clear();
      sel = null;
    } else return;
    render();
    touch();
  });

  host.addEventListener("submit", (e) => {
    e.preventDefault();
    if (issues.size > 0 || serverError) return;
    // oxlint-disable-next-line eslint/no-void -- fire and forget: the page reloads when the run ends
    void ctx.start({ config: draft, renames, pageRenames });
  });

  // Dragging on the picture: the box follows the pointer, and on release the rect is the box in the screenshot's pixels.
  let drag: { x: number; y: number; wrap: HTMLElement } | null = null;
  const at = (wrap: HTMLElement, ev: PointerEvent): { x: number; y: number } => {
    const r = wrap.getBoundingClientRect();
    const w = Number(wrap.dataset["w"]);
    const h = Number(wrap.dataset["h"]);
    return { x: Math.max(0, Math.min(w, Math.round(((ev.clientX - r.left) / r.width) * w))), y: Math.max(0, Math.min(h, Math.round(((ev.clientY - r.top) / r.height) * h))) };
  };
  host.addEventListener("pointerdown", (e) => {
    const wrap = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>(".pickwrap") : null;
    if (!wrap) return;
    e.preventDefault();
    wrap.setPointerCapture(e.pointerId);
    drag = { ...at(wrap, e), wrap };
  });
  host.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = at(drag.wrap, e);
    const w = Number(drag.wrap.dataset["w"]);
    const h = Number(drag.wrap.dataset["h"]);
    const rub = need(".rub", drag.wrap);
    rub.hidden = false;
    rub.style.cssText = `left:${px(Math.min(p.x, drag.x), w)};top:${px(Math.min(p.y, drag.y), h)};width:${px(Math.abs(p.x - drag.x), w)};height:${px(Math.abs(p.y - drag.y), h)}`;
  });
  host.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const { x, y, wrap } = drag;
    drag = null;
    const p = at(wrap, e);
    const [vp = ""] = pickAt.split("|").slice(1);
    if (Math.abs(p.x - x) > 3 && Math.abs(p.y - y) > 3) applyRect(vp, [Math.min(x, p.x), Math.min(y, p.y), Math.abs(p.x - x), Math.abs(p.y - y)]);
    else renderPick();
  });

  // Enter in a field saves nothing by accident: a field's Enter would submit the form, so only the button does.
  host.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
  });

  render();
  // oxlint-disable-next-line eslint/no-void -- fire and forget: check() reports through status()
  void check();
}
