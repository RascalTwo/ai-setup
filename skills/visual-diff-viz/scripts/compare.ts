#!/usr/bin/env node
// visual-diff-viz: screenshot one page from several sources, split it into sections, and build a viz page to compare them.
//   node compare.ts new <name> <source>=<page url-or-file> ...   write the comparison file
//   node compare.ts <name> [--all | --recapture <source>] [--section <heading>] [--no-open]   capture what's due and build the page
//   node compare.ts <name> --prune <source> --before 30d      delete that source's captures older than that (the newest of each stays)
//   node compare.ts export <name> [--widths <w,w|all>] [--history <w,w|none>] [--trim] [--max-size <bytes> [--endpoint-quality <q> | --history-ratio <r>]] [--out <file>]
//                                                                the viewer's Export, headless; fitted under a size with WebP
//   node compare.ts export <name> --static [--max-size <bytes>] [--out <file>]
//                                                                one HTML file with no script and no URL, for a GitHub Pull Request Artifact
//   node compare.ts serve [--port 5190]                                         the API the viewer's Setup uses
// A comparison lives in ~/.agents/state/visual-diff-viz/<name>/ (compare.json + shots/); its page is the viz visual-diff-<name>.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, symlinkSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { isExcluded, parseLog, pick, type Commit, type Range } from "../lib/commits.ts";
import { commitName } from "../template/commits.ts";
import { grid, LAYOUT, packTiles, slotAt, type Tiles } from "../template/tiles.ts";
import { dataScript, driftOf, endpointImages, fitQuality, neutral, packImages, QUALITY, qualitiesAt, type Drift, type FitAsk, type Qualities } from "../lib/export.ts";
import { staticPage, type StaticGroup } from "../lib/static.ts";
import { allowedOrigin, API_PORT, DEFAULT_PAGE, due, invalid, normalize, sourceFrom, sourceViewports, viewportWidth, type Config } from "../lib/config.ts";
import { flatten, pageSections, type FlatRegion, type Rect } from "../lib/layout.ts";
import { boxesOf, commitItems, excludeCommits, exportBoxes, exportedCommits, exportedParent, keyOf, parseKey, latestShots, type CommitMeta, prune, runsOf, subsetData, upgradeManifest, type Manifest, type Prune, type Shot, type Subset, type ViewData } from "../lib/history.ts";
import { pairLoose, rows, type Heading, type Row, type Section } from "../lib/sections.ts";

const HOME = homedir();
const ROOT = join(HOME, ".agents/state/visual-diff-viz");
const VIZ_LIB = join(HOME, ".agents/state/viz");
const VIZ_CLI = join(HOME, ".claude/skills/viz/viz.ts");
const TEMPLATE = join(import.meta.dirname, "../template");
const CHROME = process.env["PUPPETEER_EXECUTABLE_PATH"]
  ?? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find(existsSync)
  ?? "google-chrome";
const vizRequire = createRequire(join(HOME, ".claude/skills/viz/package.json"));
// `any`: puppeteer comes from the viz skill's node_modules, not this skill.
const launch = async (): Promise<any> => (await import(pathToFileURL(vizRequire.resolve("puppeteer-core")).href)).default.launch({ executablePath: CHROME, headless: true, args: ["--hide-scrollbars"] });
const mb = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MB`;


// Errors throw, so a bad source fails one run of the server instead of the server; the CLI prints them and exits 1.
class Fail extends Error {}
const die = (msg: string): never => {
  throw new Fail(msg);
};
type Log = (line: string) => void;
const expand = (p: string) => (p.startsWith("~/") ? join(HOME, p.slice(2)) : p);
const isUrl = (s: string) => /^https?:\/\//.test(s);
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

/** Where a source's page points: a URL as it is, or a file as a file URL. */
export function target(source: string): string {
  if (isUrl(source)) return source;
  const file = resolve(expand(source));
  if (!existsSync(file)) die(`no such file: ${file}`);
  return pathToFileURL(file).href;
}

function cmdNew(name: string, args: string[]): void {
  const dir = join(ROOT, name);
  if (existsSync(join(dir, "compare.json"))) die(`${dir}/compare.json already exists; edit it instead`);
  const sources: Record<string, string> = {};
  for (const a of args) {
    const i = a.indexOf("=");
    if (i < 1) die(`expected <source>=<url-or-file>, got "${a}"`);
    sources[a.slice(0, i)] = a.slice(i + 1);
  }
  if (Object.keys(sources).length < 2) die("a comparison needs at least two sources, e.g. mockup=<file> pr-42=<url>");
  // One page, named Page; more pages and the rest are set in the viewer's Setup.
  const cfg = normalize({ pages: { [DEFAULT_PAGE]: {} }, sources: Object.fromEntries(Object.entries(sources).map(([n, u]) => [n, { [DEFAULT_PAGE]: u }])) });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "compare.json"), JSON.stringify(cfg, null, 2) + "\n");
  console.log(`wrote ${join(dir, "compare.json")}\nrun it: node ${import.meta.filename} ${name}`);
}

// Runs in the page: every visible heading, at the top of the widest block that holds it and no other heading.
const FIND_HEADINGS = (sel: string) => `(() => {
  const hs = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((h) => h.getClientRects().length && h.textContent.trim());
  return hs.map((h) => {
    let band = h;
    for (let p = h.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (hs.some((o) => o !== h && p.contains(o))) break;
      band = p;
    }
    return { label: h.textContent.replace(/\\s+/g, " ").trim().slice(0, 80), top: Math.round(band.getBoundingClientRect().top + scrollY) };
  });
})()`;

// Runs in the page: each selector region's box (x, y, w, h in page px), or null when no visible element matches. A region
// inside another is looked up inside its parent's element, and is null when the parent isn't there. An element with no box
// of its own (display: contents, as a phone menu's list can be) is the box around its children's.
const FIND_BOXES = (regions: FlatRegion[]) => `((regions) => {
  const box = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
    const kids = [...e.children].map(box).filter(Boolean);
    if (!kids.length) return null;
    const left = Math.min(...kids.map((k) => k.left)), top = Math.min(...kids.map((k) => k.top));
    return { left, top, width: Math.max(...kids.map((k) => k.left + k.width)) - left, height: Math.max(...kids.map((k) => k.top + k.height)) - top };
  };
  const els = {}, out = {};
  for (const r of regions) {
    let el = null;
    const root = r.within ? els[r.within] : document;
    try { el = root ? [...root.querySelectorAll(r.selector)].find((e) => box(e)) ?? null : null; } catch {}
    els[r.key] = el;
    const b = el ? box(el) : null;
    out[r.key] = b ? [Math.round(b.left + scrollX), Math.round(b.top + scrollY), Math.round(b.width), Math.round(b.height)] : null;
  }
  return out;
})(${JSON.stringify(regions)})`;

// `browser` is untyped: puppeteer comes from the viz skill's node_modules, not this skill.
async function capture(browser: any, url: string, viewport: string, sel: string, regions: FlatRegion[], file: string, log: Log, script?: string): Promise<Pick<Shot, "img" | "w" | "h" | "headings" | "boxes">> {
  const width = viewportWidth(viewport) ?? die(`unknown viewport "${viewport}" (desktop, phone, or a width in px)`);
  const page = await browser.newPage();
  try {
    // A recapture must see what the server serves now; a cached copy also comes back as a 304, which isn't ok().
    await page.setCacheEnabled(false);
    await page.setViewport({ width, height: viewport === "phone" ? 844 : 900, deviceScaleFactor: 1 });
    // Same page, same picture: anything the page picks at random (a rotating quote, a shuffled grid) takes its first
    // option, which is also what the server's HTML shows before scripts run, and what a mockup usually copied.
    await page.evaluateOnNewDocument("Math.random = () => 0;");
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    if (res && !res.ok() && !url.startsWith("file:")) die(`${url} answered HTTP ${res.status()}`);
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 15000 }).catch(() => {});
    // Scroll to the bottom and back so lazy images load, then wait for fonts.
    await page.evaluate(`(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } scrollTo(0, 0); await document.fonts.ready; })()`);
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 10000 }).catch(() => {});
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
    if (script) {
      const AsyncFunction = (async () => {}).constructor as new (arg: string, body: string) => (page: unknown) => Promise<void>;
      await new AsyncFunction("page", script)(page).catch((e: Error) => die(`page script failed on ${url}: ${e.message}`));
      await page.waitForNetworkIdle({ idleTime: 300, timeout: 5000 }).catch(() => {});
    }
    const headings: Heading[] = await page.evaluate(FIND_HEADINGS(sel));
    const boxes: Record<string, Rect | null> = regions.length ? await page.evaluate(FIND_BOXES(regions)) : {};
    // A preview whose build failed can still answer 200 with the site's not-found page.
    const title: string = await page.title();
    if ([title, ...headings.map((x) => x.label)].some((t) => /\b404\b|page not found/i.test(t)))
      log(`⚠ ${url} looks like a not-found page ("${title}"): is that deploy up?`);
    const h: number = await page.evaluate("document.documentElement.scrollHeight");
    // A script's hover (an open menu) is dropped by the default full-page capture, which lays the page out again; this one keeps it.
    await page.screenshot({ path: file, fullPage: true, type: "jpeg", quality: 82, ...(script ? { captureBeyondViewport: false } : {}) });
    return { img: file, w: width, h, headings, boxes };
  } finally {
    await page.close();
  }
}

type RunOpts = {
  all?: boolean; // recapture every source; otherwise only new ones and ones whose URL changed are captured
  recapture?: string; // capture this source again (every capture is kept); for a git range, commit by commit
  again?: boolean; // with a range: capture commits already captured at the same SHA too
  prune?: Prune; // delete captures first: the only way one is ever deleted
  renames?: Record<string, string>; // old source name -> new, so a renamed source keeps its captures
  pageRenames?: Record<string, string>; // old page name -> new, likewise
  section?: string;
  open?: boolean;
  log?: Log;
};

/** Where `path` is, a leading ~ meaning home. */
const home = (p: string): string => expand(p);

/** Runs the range's serve command in the worktree, and resolves once `url` answers; `stop` ends it, whatever it started. */
async function serveRange(r: Range, wt: string, url: string, logFile: string, log: Log): Promise<{ stop: () => Promise<void> }> {
  if (await fetch(url).then(() => true, () => false)) die(`something already answers at ${url}: stop it, or give the range's serve command another port`);
  const out = openSync(logFile, "a");
  const child: ChildProcess = spawn("sh", ["-c", r.serve], { cwd: join(wt, r.cwd ?? ""), detached: true, stdio: ["ignore", out, out] });
  let gone = false;
  child.on("exit", () => {
    gone = true;
  });
  const stop = async (): Promise<void> => {
    if (gone || !child.pid) return;
    try {
      process.kill(-child.pid, "SIGTERM"); // the whole group: npx starts node starts vite
    } catch {
      /* already gone */
    }
    for (let i = 0; i < 50 && !gone; i++) await new Promise((r) => setTimeout(r, 100));
  };
  const t0 = Date.now();
  for (;;) {
    if (gone) die(`the serve command exited before ${url} answered (log: ${logFile})`);
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    if (Date.now() - t0 > 120_000) {
      await stop();
      die(`${url} didn't answer within 2 minutes (log: ${logFile})`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  log(`serving ${url} (${Math.round((Date.now() - t0) / 1000)} s)`);
  return { stop };
}

/**
 * Captures a git range commit by commit: each commit is checked out in a worktree of its own, the app is served from it,
 * and the comparison's pages are captured at its widths. The baseline (the range's base) comes first. A commit already
 * captured at the same SHA is kept as it is, so a later run only adds what is new.
 */
async function captureRange(name: string, source: string, cfg: Config, man: Manifest, shotsDir: string, save: () => void, opts: RunOpts, browser: any, log: Log): Promise<void> {
  const r = cfg.ranges?.[source] ?? die(`"${source}" is not a range`);
  const repo = home(r.repo);
  const git = (...a: string[]): string => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  const range = parseLog(git("log", "--reverse", "--format=%H%x09%s", `${r.base}..${r.head}`));
  const baseSha = git("rev-parse", r.base).trim();
  const commits: Commit[] = [...(r.baseline === false ? [] : [{ index: 0, sha: baseSha, subject: `(base) ${git("log", "-1", "--format=%s", r.base).trim()}` }]), ...pick(range, r.only).filter((c) => !isExcluded(c, r.exclude))];
  const pages = Object.keys(cfg.pages).filter((p) => sourceFrom(cfg.sources[source], p));
  const widths = sourceViewports(cfg, source);
  const have = (c: Commit): boolean => pages.every((p) => widths.every((v) => (man[source]?.[p]?.[v] ?? []).some((s) => s.commit?.sha === c.sha)));
  const todo = commits.filter((c) => opts.again || !have(c));
  log(`${source}: ${range.length} commits in ${r.base}..${r.head}; capturing ${todo.length} of ${commits.length} (${commits.length - todo.length} already captured at the same commit)`);
  if (todo.length === 0) return;
  const wt = home(r.worktree ?? join(ROOT, name, "worktree"));
  if (!existsSync(wt)) {
    execFileSync("git", ["-C", repo, "worktree", "add", "--detach", wt, todo[0]?.sha ?? baseSha], { stdio: "pipe" });
    log(`worktree: ${wt}`);
  }
  // The app's untracked files (git ignores them, so a checkout doesn't bring them): linked from the repo once, and copied
  // afresh every run, so a copy never goes stale (an .env.local's graph token expires within the hour).
  for (const [list, how] of [[r.copy ?? [], "copy"], [r.link ?? [], "link"]] as const) {
    for (const rel of list) {
      const to = join(wt, rel);
      if ((how === "link" && existsSync(to)) || !existsSync(join(repo, rel))) continue;
      mkdirSync(join(to, ".."), { recursive: true });
      if (how === "link") symlinkSync(join(repo, rel), to);
      else cpSync(join(repo, rel), to, { recursive: true });
    }
  }
  const first = pages.map((p) => sourceFrom(cfg.sources[source], p)).find(Boolean) ?? "";
  const firstUrl = target(first);
  for (const c of todo) {
    log(`commit ${c.index}: ${c.subject} (${c.sha.slice(0, 7)})`);
    execFileSync("git", ["-C", wt, "checkout", "--detach", "--force", c.sha], { stdio: "pipe" });
    const server = await serveRange(r, wt, firstUrl, join(ROOT, name, "serve-range.log"), log); // a fresh server for each commit: a checkout can change its own config
    try {
      // The first load compiles the app: take it once and throw it away, so the captures see the settled page.
      await capture(browser, firstUrl, widths[0] ?? "desktop", cfg.headings, [], join(shotsDir, ".warmup.jpg"), log).catch(() => undefined);
      const run = new Date().toISOString();
      const meta: CommitMeta = { index: c.index, sha: c.sha, subject: c.subject };
      for (const page of pages) {
        const url = target(sourceFrom(cfg.sources[source], page) ?? "");
        const regions = flatten(cfg.pages[page]?.regions ?? []).filter((x) => x.selector !== undefined);
        for (const vp of widths) {
          log(`capturing ${source} · ${page} · ${vp} · commit ${c.index}`);
          const at = new Date().toISOString();
          const file = join(shotsDir, `${slug(source)}-${slug(page)}-${vp}-${at.replace(/\D/gu, "")}.jpg`);
          // oxlint-disable-next-line no-await-in-loop -- one page at a time in one browser
          const shot = await capture(browser, url, vp, cfg.headings, regions, file, log, cfg.pages[page]?.script);
          (((man[source] ??= {})[page] ??= {})[vp] ??= []).push({ ...shot, at, run, from: url, commit: meta });
          save();
        }
      }
    } finally {
      await server.stop();
    }
  }
  rmSync(join(shotsDir, ".warmup.jpg"), { force: true });
}

async function cmdRun(name: string, opts: RunOpts = {}): Promise<void> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const dir = join(ROOT, name);
  const cfgFile = join(dir, "compare.json");
  if (!existsSync(cfgFile)) die(`no comparison "${name}": make one with  node ${import.meta.filename} new ${name} mockup=<file> pr-42=<url>`);
  const cfg = normalize(JSON.parse(readFileSync(cfgFile, "utf8")));
  if (opts.recapture && !(opts.recapture in cfg.sources)) die(`--recapture: no source "${opts.recapture}" (sources: ${Object.keys(cfg.sources).join(", ")})`);
  const pageNames = Object.keys(cfg.pages);
  const shotsDir = join(dir, "shots");
  mkdirSync(shotsDir, { recursive: true });
  const manFile = join(shotsDir, "manifest.json");
  let man: Manifest = upgradeManifest(existsSync(manFile) ? JSON.parse(readFileSync(manFile, "utf8")) : {}, pageNames[0] ?? "");
  const save = (): void => writeFileSync(manFile, JSON.stringify(man, null, 2) + "\n");
  // Images are found by name in this comparison's shots/, so a comparison folder can be moved or renamed.
  for (const byPage of Object.values(man)) for (const byVp of Object.values(byPage)) for (const list of Object.values(byVp)) for (const shot of list) shot.img = join(shotsDir, basename(shot.img));
  for (const [from, to] of Object.entries(opts.renames ?? {})) {
    if (!man[from] || from === to) continue;
    man[to] = man[from];
    delete man[from];
  }
  for (const [from, to] of Object.entries(opts.pageRenames ?? {})) {
    if (from === to) continue;
    for (const byPage of Object.values(man)) {
      if (!byPage[from]) continue;
      byPage[to] = byPage[from];
      delete byPage[from];
    }
  }
  // A source or a page removed from compare.json drops out of the view (its files stay).
  for (const k of Object.keys(man)) {
    if (!(k in cfg.sources)) delete man[k];
    else for (const p of Object.keys(man[k] ?? {})) if (!(p in cfg.pages)) delete man[k]?.[p];
  }
  if (opts.prune) {
    const out = prune(man, opts.prune);
    man = out.man;
    for (const s of out.removed) rmSync(s.img, { force: true });
    log(`pruned ${out.removed.length} capture(s) of ${opts.prune.source}`);
  }

  const todo = due(cfg, latestShots(man), target, { all: opts.all, source: opts.recapture }).filter((j) => !cfg.ranges?.[j.source]);
  const ranged = opts.recapture !== undefined && cfg.ranges?.[opts.recapture] !== undefined; // a range is captured commit by commit
  const browser = todo.length || ranged ? await launch() : null;
  const run = new Date().toISOString(); // every capture of this run shares it: it is what the viewer's history lists
  try {
    for (const j of todo) {
      log(`capturing ${j.source} · ${j.page} · ${j.viewport} · ${j.url}`);
      const at = new Date().toISOString();
      const file = join(shotsDir, `${slug(j.source)}-${slug(j.page)}-${j.viewport}-${at.replace(/\D/gu, "")}.jpg`);
      const regions = flatten(cfg.pages[j.page]?.regions ?? []).filter((r) => r.selector !== undefined);
      // oxlint-disable-next-line no-await-in-loop -- one page at a time in one browser
      const shot = await capture(browser, j.url, j.viewport, cfg.headings, regions, file, log, cfg.pages[j.page]?.script);
      (((man[j.source] ??= {})[j.page] ??= {})[j.viewport] ??= []).push({ ...shot, at, run, from: j.url }); // never replaces: the old capture stays in the history
      save(); // after each, so a later failure keeps what is done
    }
    if (ranged && opts.recapture) await captureRange(name, opts.recapture, cfg, man, shotsDir, save, opts, browser, log);
  } finally {
    await browser?.close();
  }
  save();
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + "\n"); // today's shape

  // Every capture is an item, `source@run`. Sections: per page and width, cut each, then pair what exact matching missed.
  const order = Object.keys(cfg.sources).filter((k) => man[k]);
  type Item = { key: string; source: string; page: string; vp: string; shot: Shot };
  const view = excludeCommits(man, Object.fromEntries(Object.entries(cfg.ranges ?? {}).map(([s, r]) => [s, r.exclude]))); // their captures stay in the manifest
  const items: Item[] = order.flatMap((source) =>
    pageNames.flatMap((page) => cfg.viewports.flatMap((vp) => (view[source]?.[page]?.[vp] ?? []).map((shot) => ({ key: keyOf(source, shot.run), source, page, vp, shot })))),
  );
  const sections: Record<string, Record<string, Record<string, Section[]>>> = {}; // item -> page -> viewport
  const rowsBy: Record<string, Record<string, Row[]>> = {}; // page -> viewport
  for (const [page, p] of Object.entries(cfg.pages)) {
    for (const v of cfg.viewports) {
      const es = items.filter((i) => i.page === page && i.vp === v);
      const cut = es.map((e) => pageSections(p, v, e.shot, !isUrl(sourceFrom(cfg.sources[e.source], page) ?? ""), cfg.pairs));
      if (!p.regions.length) pairLoose(cut);
      es.forEach((e, i) => (((sections[e.key] ??= {})[page] ??= {})[v] = cut[i] ?? []));
      (rowsBy[page] ??= {})[v] = rows(cut);
    }
  }

  // The viz page: made from the template once, then refreshed with images and data.js every run.
  const vizName = `visual-diff-${name}`;
  const vizDir = join(VIZ_LIB, vizName);
  if (!existsSync(vizDir)) {
    try {
      execFileSync("node", [VIZ_CLI, "create", vizName, "--from", TEMPLATE], { stdio: "pipe" });
    } catch (e) {
      die(`viz create ${vizName} failed: ${String((e as { stderr?: Buffer }).stderr ?? e).trim()}`);
    }
  }
  // The viewer is the skill's, not the comparison's: refresh it so a page made by an older version gets the current one.
  for (const f of VIEWER_FILES) copyFileSync(join(TEMPLATE, f), join(vizDir, f));
  const imgDir = join(vizDir, "img");
  rmSync(imgDir, { recursive: true, force: true });
  mkdirSync(imgDir);
  const shots: ViewData["shots"] = {};
  for (const i of items) {
    const file = basename(i.shot.img);
    try {
      linkSync(i.shot.img, join(imgDir, file)); // the whole history, without copying it again
    } catch {
      copyFileSync(i.shot.img, join(imgDir, file));
    }
    (((shots[i.key] ??= {})[i.page] ??= {})[i.vp] = { img: `img/${file}`, w: i.shot.w, h: i.shot.h, from: i.shot.from, at: i.shot.at, run: i.shot.run, ...(i.shot.commit ? { commit: { ...i.shot.commit } } : {}) });
  }
  // A commit is compared with its parent: the nearest earlier commit captured at this page and width (the newest capture of it).
  for (const i of items) {
    const meta = shots[i.key]?.[i.page]?.[i.vp]?.commit;
    if (!meta) continue;
    // One capture stands for each commit message (the newest: a rebuilt branch has the same messages at new places).
    const newest = new Map<string, Item>();
    for (const o of items)
      if (o.source === i.source && o.page === i.page && o.vp === i.vp && o.shot.commit && (!newest.has(o.shot.commit.subject) || o.shot.run > (newest.get(o.shot.commit.subject)?.shot.run ?? ""))) newest.set(o.shot.commit.subject, o);
    const before = [...newest.values()].filter((o) => (o.shot.commit?.index ?? Infinity) < meta.index);
    const parent = before.toSorted((a, b) => (a.shot.commit?.index ?? 0) - (b.shot.commit?.index ?? 0)).at(-1);
    if (parent) {
      meta.parent = parent.key;
      meta.parentIndex = parent.shot.commit?.index ?? 0;
    }
  }
  const data: ViewData = { name, tool: import.meta.filename, pages: pageNames, sources: order, viewports: cfg.viewports, shots, sections, rows: rowsBy, runs: runsOf(shots), notes: cfg.notes, focus: opts.section ?? null, config: cfg, configFile: cfgFile };
  writeFileSync(join(vizDir, "data.js"), `// Written by visual-diff-viz on every run; edits are overwritten.\nwindow.VISUAL_DIFF = ${JSON.stringify(data)};\n`);

  const url = vizUrl(vizDir);
  await report(url, dir, cfg, rowsBy, sections, log);
  // The default copy holds the newest capture of every source; the viewer's Export chooses more.
  const out = join(dir, `${name}.html`);
  const { html } = await buildCopy(vizDir, subsetData(data, {}));
  writeFileSync(out, html);
  log(`file:  ${out} (${mb(Buffer.byteLength(html))}, opens with no server; Slack previews up to 10 MB)`);
  if (opts.open) execFileSync("open", [url]);
}

const VIEWER_FILES = ["index.html", "app.ts", "setup.ts", "edit.ts", "history.ts", "commits.ts", "tiles.ts", "types.ts"]; // setup.ts and edit.ts: the Setup editor
const vizUrl = (vizDir: string): string => `http://127.0.0.1:5180/${vizDir.slice(HOME.length + 1)}/`;

/**
 * The one-file copy's page, waiting for its data script: the kit and the viewer's code inlined. `viz export` can't do this:
 * it refuses local-posture pages and can't see images the page names only from JavaScript.
 */
async function shell(vizDir: string, url: string): Promise<(data: string) => string> {
  const modules: Record<string, string> = {}; // the viewer's own imports, as the server strips them
  for (const m of ["app", "history", "commits", "tiles"]) {
    const res = await fetch(`${url}${m}.js`);
    if (!res.ok) die(`couldn't fetch ${url}${m}.js for the export: HTTP ${res.status}`);
    modules[m] = await res.text();
  }
  const kitDir = join(HOME, ".claude/skills/viz/kit");
  const b64 = (t: string | Buffer): string => Buffer.from(t).toString("base64");
  const map = { "@viz/kit": `data:text/javascript;base64,${b64(readFileSync(join(kitDir, "viz.js")))}`, "@viz/kit/image-diff.js": `data:text/javascript;base64,${b64(readFileSync(join(kitDir, "image-diff.js")))}`, "@viz/kit/view-math.js": `data:text/javascript;base64,${b64(readFileSync(join(kitDir, "view-math.js")))}`, "./history.js": `data:text/javascript;base64,${b64(modules["history"] ?? "")}`, "./commits.js": `data:text/javascript;base64,${b64(modules["commits"] ?? "")}`, "./tiles.js": `data:text/javascript;base64,${b64(modules["tiles"] ?? "")}` };
  const script = (s: string) => s.replaceAll("</script", "<\\/script");
  const DATA = "\u0000DATA\u0000"; // marked before the viewer's code goes in, so nothing in that code can be mistaken for it
  const page = readFileSync(join(vizDir, "index.html"), "utf8")
    .replace(/<script src="data.js"[^>]*><\/script>/, DATA)
    .replace(/<link rel="stylesheet" href="\/_kit\/viz-kit.css" \/>/, () => `<style>${readFileSync(join(kitDir, "viz-kit.css"), "utf8")}</style>`)
    .replace(/<script type="module" src="\.\/app.js"><\/script>/, () => `<script type="importmap">${JSON.stringify({ imports: map })}</script>\n<script type="module">${script(modules["app"] ?? "")}</script>`);
  return (data) => page.replace(DATA, () => `<script>${data}</script>`);
}

type Copy = { html: string; images: number; quality: Qualities | null; drift: Drift[] };

/**
 * One HTML file that works with no server (for Haley over Slack, or a merge request): every image stored once, and the data
 * neutral (lib/export.ts). Over `maxSize`, every image is re-encoded as WebP, never scaled (parts are placed by pixel): the
 * endpoints (design, before, proposed) and the history (each commit's parts) each at their own quality, the highest that fits
 * as `ask` says (lib/export.ts), and `drift` is how far that moved each part's % different. When even the lowest quality is
 * over, it fails with the size it reached rather than hand back a file that doesn't fit.
 */
async function buildCopy(vizDir: string, data: ViewData, { maxSize, dry = false, ask = {} }: { maxSize?: number | undefined; dry?: boolean; ask?: FitAsk } = {}): Promise<Copy> {
  const wrap = await shell(vizDir, vizUrl(vizDir));
  const { data: packed, images } = packImages(neutral(data), (img) => (img.startsWith("data:") ? img : `data:image/jpeg;base64,${readFileSync(join(vizDir, img)).toString("base64")}`));
  const at = (imgs: string[]): string => wrap(dataScript(packed, imgs));
  const html = at(images);
  if (maxSize === undefined || Buffer.byteLength(html) <= maxSize) return { html, images: images.length, quality: null, drift: [] };
  // Fitting: every screenshot as exact tiles, each distinct tile stored once (template/tiles.ts), and the sheets re-encoded.
  const tiled = await tileImages(images, endpointImages(packed));
  const encode = async (q: number): Promise<string> => {
    const qs = qualitiesAt(q, ask);
    const sheets = await webpAll(tiled.sheets, (i) => (i < tiled.endpointSheets ? qs.endpoint : qs.history));
    return wrap(dataScript(packed, images, { ...tiled.tiles, sheets }));
  };
  const fit = await fitQuality(async (q) => Buffer.byteLength(await encode(q)), maxSize);
  if (fit.quality === null) throw new Fail(`even with ${qualityText(qualitiesAt(QUALITY.floor, ask))} the copy is ${fit.bytes} bytes (${mb(fit.bytes)}), over the ${maxSize} asked for: export fewer widths or pages, or keep history at fewer widths`);
  const fitted = await encode(fit.quality);
  return { html: fitted, images: images.length, quality: qualitiesAt(fit.quality, ask), drift: dry ? [] : await measureDrift(packed, html, fitted) };
}

const qualityText = (q: Qualities): string => (q.endpoint === q.history ? `WebP quality ${q.endpoint}` : `endpoints at WebP quality ${q.endpoint} and history at ${q.history}`);

const webpCache = new Map<string, Map<number, string>>(); // image -> quality -> WebP: a size shown and the download after it encode once

/** Every image as WebP at its quality `q(i)`, encoded by cwebp on every core. No deblocking filter (-f 0): it smears unrelated neighbours into each other at a sheet's tile edges (edge error 27.9 → 14.4 on a test sheet at q72, same size). */
async function webpAll(images: string[], q: (i: number) => number): Promise<string[]> {
  const now = new Set(images);
  for (const k of webpCache.keys()) if (!now.has(k)) webpCache.delete(k); // only the export being worked on stays in memory
  const out: string[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    // oxlint-disable-next-line no-await-in-loop -- each worker encodes one image at a time
    for (let i = next++; i < images.length; i = next++) out[i] = await webp(images[i] ?? "", q(i));
  };
  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  return out;
}

function webp(uri: string, q: number): Promise<string> {
  const have = webpCache.get(uri)?.get(q);
  if (!uri || have) return Promise.resolve(have ?? uri);
  return new Promise((ok, fail) => {
    const child = spawn("cwebp", ["-quiet", "-q", String(q), "-m", "6", "-sharp_yuv", "-f", "0", "-o", "-", "--", "-"]);
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => (err += c));
    child.stdin.on("error", () => {}); // cwebp failing early closes its input; the exit code says why
    child.on("error", (e: NodeJS.ErrnoException) => fail(e.code === "ENOENT" ? new Fail("fitting a size re-encodes as WebP with cwebp, which isn't installed: brew install webp") : e));
    child.on("close", (code) => {
      if (code !== 0) return fail(new Fail(`cwebp failed (exit ${code}): ${err.trim()}`));
      const url = `data:image/webp;base64,${Buffer.concat(out).toString("base64")}`;
      (webpCache.get(uri) ?? webpCache.set(uri, new Map()).get(uri))?.set(q, url);
      ok(url);
    });
    child.stdin.end(Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64"));
  });
}

let tileCache: { key: string; value: Promise<TiledCopy> } | undefined; // a size shown and the download after it tile once

type TiledCopy = { tiles: Omit<Tiles, "sheets">; sheets: string[]; endpointSheets: number };
/**
 * The images cut into exact tiles, each distinct tile stored once (template/tiles.ts): the maps, and the sheets as lossless
 * PNG for cwebp. Tiles an endpoint uses get sheets of their own. Decoding and hashing happen in Chrome, which has the decoder.
 */
function tileImages(images: string[], ends: Set<number>): Promise<TiledCopy> {
  const key = createHash("sha1").update(images.join("\n")).update([...ends].join()).digest("hex");
  if (tileCache?.key !== key) tileCache = { key, value: buildTiles(images, ends) };
  return tileCache.value;
}

async function buildTiles(images: string[], ends: Set<number>): Promise<TiledCopy> {
  const { size, perRow, perSheet } = LAYOUT;
  const browser = await launch();
  const dir = mkdtempSync(join(tmpdir(), "visual-diff-tiles-"));
  try {
    const page = await browser.newPage();
    writeFileSync(join(dir, "blank.html"), "<!doctype html>");
    await page.goto(pathToFileURL(join(dir, "blank.html")).href); // a file: page is a secure context, which crypto.subtle needs
    await page.evaluate(`window.grid = ${grid.toString()}; window.decode = async (uri) => { const img = new Image(); img.src = uri; await img.decode(); return img; };`);
    const hashed: { w: number; h: number; hashes: string[] }[] = [];
    for (const uri of images)
      // oxlint-disable-next-line no-await-in-loop -- one image decoded at a time keeps the page's memory to one screenshot
      hashed.push(await page.evaluate(
        `(async (uri, size) => {
          const img = await decode(uri);
          const w = img.naturalWidth, h = img.naturalHeight, c = document.createElement("canvas");
          c.width = w; c.height = h;
          const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
          const px = x.getImageData(0, 0, w, h).data;
          const hashes = await Promise.all(grid(w, h, size).map(async ([tx, ty, tw, th]) => {
            const buf = new Uint8Array(tw * th * 4 + 8);
            for (let r = 0; r < th; r++) buf.set(px.subarray(((ty + r) * w + tx) * 4, ((ty + r) * w + tx + tw) * 4), r * tw * 4);
            const u32 = new Uint32Array(buf.buffer, 0, tw * th);
            if (u32.every((v) => v === u32[0])) return "fill:" + ((buf[0] << 16) | (buf[1] << 8) | buf[2]); // one colour: filled, not stored
            new DataView(buf.buffer).setUint32(tw * th * 4, tw); new DataView(buf.buffer).setUint32(tw * th * 4 + 4, th);
            return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
          }));
          return { w, h, hashes };
        })(${JSON.stringify(uri)}, ${size})`,
      ));
    const packed = packTiles(hashed.map((x, i) => ({ hashes: x.hashes, endpoint: ends.has(i), cols: Math.ceil(x.w / size) })), LAYOUT);
    // Each sheet as tall as its last row of tiles, white behind the short tiles at the edges so it has no alpha.
    const heights = Array.from({ length: packed.sheets }, () => size);
    packed.first.forEach((_, slot) => {
      const at = slotAt(slot, LAYOUT);
      heights[at.sheet] = Math.max(heights[at.sheet] ?? size, at.y + size);
    });
    await page.evaluate(`window.sheets = ${JSON.stringify(heights)}.map((h) => { const c = document.createElement("canvas"); c.width = ${perRow * size}; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, h); return c; });`);
    const byImage = new Map<number, [number, number][]>(); // image -> [tile, slot] to copy from it
    packed.first.forEach((f, slot) => {
      (byImage.get(f.image) ?? byImage.set(f.image, []).get(f.image))?.push([f.tile, slot]);
    });
    for (const [image, ops] of byImage) {
      const g = grid(hashed[image]?.w ?? 0, hashed[image]?.h ?? 0, size);
      const at = ops.map(([tile, slot]) => [g[tile], slotAt(slot, LAYOUT)]);
      // oxlint-disable-next-line no-await-in-loop -- one image at a time, as above
      await page.evaluate(`(async (uri, at) => { const img = await decode(uri); for (const [[x, y, w, h], s] of at) sheets[s.sheet].getContext("2d").drawImage(img, x, y, w, h, s.x, s.y, w, h); })(${JSON.stringify(images[image])}, ${JSON.stringify(at)})`);
    }
    const sheets: string[] = [];
    // oxlint-disable-next-line no-await-in-loop -- one sheet's PNG at a time through the protocol
    for (let s = 0; s < packed.sheets; s++) sheets.push(await page.evaluate(`sheets[${s}].toDataURL("image/png")`));
    return { tiles: { size, perRow, perSheet, maps: hashed.map((x, i) => ({ w: x.w, h: x.h, slots: packed.slots[i] ?? [] })) }, sheets, endpointSheets: packed.endpointSheets };
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The % different the viewer shows for each part at each page and width of the copy, at its original quality and as fitted. */
async function measureDrift(data: ViewData, original: string, fitted: string): Promise<Drift[]> {
  const dir = mkdtempSync(join(tmpdir(), "visual-diff-fit-"));
  const browser = await launch();
  try {
    const statsOf = async (html: string, file: string): Promise<Record<string, Record<string, Record<string, number | null>>>> => {
      writeFileSync(join(dir, file), html);
      const out: Record<string, Record<string, Record<string, number | null>>> = {};
      for (const page of data.pages)
        for (const vp of data.viewports) {
          if (!Object.values(data.shots).some((byPage) => byPage[page]?.[vp])) continue;
          // oxlint-disable-next-line no-await-in-loop -- one page at a time in one browser
          const tab = await browser.newPage();
          await tab.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
          await tab.goto(`${pathToFileURL(join(dir, file)).href}#${encodeURIComponent(JSON.stringify({ page, vp }))}`, { waitUntil: "load", timeout: 120_000 });
          await tab.waitForFunction("window.VISUAL_DIFF_STATS !== undefined", { timeout: 300_000 });
          (out[page] ??= {})[vp] = await tab.evaluate("window.VISUAL_DIFF_STATS");
          await tab.close();
        }
      return out;
    };
    return driftOf(data.rows, await statsOf(original, "original.html"), await statsOf(fitted, "fitted.html"));
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What a fitted copy reports: its quality and the part whose % different moved most. */
function fitLine(c: Copy): string {
  const worst = c.drift[0];
  const d = worst ? worst.after - worst.before : 0;
  const moved = worst ? `; the % different that moved most: ${worst.page} · ${worst.vp} · ${worst.label}, ${worst.before.toFixed(1)}% → ${worst.after.toFixed(1)}% (${d >= 0 ? "+" : ""}${d.toFixed(1)} points)` : "; no pair of captures in it to measure a % different on";
  return `fitted with ${c.quality ? qualityText(c.quality) : "-"}${moved}`;
}

const maskCache = new Map<string, string>(); // image + boxes -> the masked image, so the size shown before a download doesn't redo the work

/** Each image with everything outside its boxes painted white (the same size, so a part keeps its place): small, and only what changed. */
async function maskImages(jobs: { file: string; w: number; h: number; boxes: Rect[] }[]): Promise<string[]> {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const out: string[] = [];
    for (const j of jobs) {
      const id = `${j.file}|${JSON.stringify(j.boxes)}`;
      let url = maskCache.get(id);
      if (!url) {
        // oxlint-disable-next-line no-await-in-loop -- one image at a time in one page
        url = (await page.evaluate(
          `(async (b64, w, h, boxes) => { const img = new Image(); img.src = "data:image/jpeg;base64," + b64; await img.decode(); const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); for (const [bx, by, bw, bh] of boxes) x.drawImage(img, bx, by, bw, bh, bx, by, bw, bh); return c.toDataURL("image/jpeg", 0.82); })(${JSON.stringify(readFileSync(j.file).toString("base64"))}, ${j.w}, ${j.h}, ${JSON.stringify(j.boxes)})`,
        )) as string;
        maskCache.set(id, url);
      }
      out.push(url);
    }
    return out;
  } finally {
    await browser.close();
  }
}

/** parts a commit changed, by "<page>|<viewport>" and the commit's place in the range (what the viewer worked out). */
type Changes = Record<string, Record<string, string[]>>;

/**
 * A commit range cut down for a merge request: at the chosen pages and widths, each commit as its whole page and its parent
 * beside it (the previous commit's picture, so stored once). With trim, each commit keeps only the parts it changed and its
 * parent the same parts; a commit that changed nothing is blank, except the base and the last ("before" and "proposed").
 */
async function commitCopy(data: ViewData, vizDir: string, want: Subset & { commits: Changes; historyWidths?: string[] | undefined; trim?: boolean | undefined; start?: { [k: string]: unknown } }): Promise<ViewData> {
  const pages = data.pages.filter((p) => !want.pages || want.pages.includes(p));
  const viewports = data.viewports.filter((v) => !want.viewports || want.viewports.includes(v));
  const ranged = new Set(Object.keys(data.shots).filter((k) => Object.values(data.shots[k] ?? {}).some((byVp) => Object.values(byVp).some((x) => x.commit))));
  const base = subsetData({ ...data, shots: Object.fromEntries(Object.entries(data.shots).filter(([k]) => !ranged.has(k))) }, { pages, viewports, ...(want.keys ? { keys: want.keys } : {}), ...(want.history ? { history: true } : {}) });
  const shots = structuredClone(base.shots);
  const sections = structuredClone(base.sections);
  const jobs: { file: string; w: number; h: number; boxes: Rect[]; set: (url: string) => void }[] = [];
  for (const page of pages) {
    for (const vp of viewports) {
      const items = commitItems(data, page, vp);
      // A width without history keeps only the endpoints: before and proposed, whole, and nothing to compare proposed with.
      const history = !want.historyWidths || want.historyWidths.includes(vp);
      for (const c of exportedCommits(items, history)) {
        const mine = data.shots[c.key]?.[page]?.[vp];
        if (!mine) continue;
        const keys = want.commits[`${page}|${vp}`]?.[String(c.index)] ?? [];
        const parent = c.parent ? data.shots[c.parent]?.[page]?.[vp] : undefined;
        const parentKey = c.parent && history ? exportedParent(c.key) : undefined;
        const put = (key: string, shot: typeof mine, secs: Section[], meta: boolean): void => {
          const { commit: own, ...plain } = shot;
          const { parent: _real, ...cm } = own ?? { index: 0, sha: "", subject: "" };
          const entry = meta ? { ...plain, commit: { ...cm, ...(parentKey ? { parent: parentKey } : {}) } } : { ...plain, label: commitName(cm.index, cm.subject) }; // a parent is an image only, not a commit of the list
          (((shots[key] ??= {})[page] ??= {})[vp] = entry);
          (((sections[key] ??= {})[page] ??= {})[vp] = secs);
          // Whole by default: the page as captured, so a parent is the previous commit's image again and is stored once. trim: only the changed parts.
          const boxes: Rect[] = !want.trim ? [[0, 0, shot.w, shot.h]] : meta ? exportBoxes(items, c.key, secs, keys, shot) : boxesOf(secs, keys, shot);
          jobs.push({ file: join(vizDir, shot.img), w: shot.w, h: shot.h, boxes, set: (url) => void (entry.img = url) });
        };
        put(c.key, mine, data.sections[c.key]?.[page]?.[vp] ?? [], true);
        if (parent && parentKey && c.parent) put(parentKey, parent, data.sections[c.parent]?.[page]?.[vp] ?? [], false);
      }
    }
  }
  const urls = await maskImages(jobs);
  jobs.forEach((j, i) => j.set(urls[i] ?? ""));
  const rowsBy: ViewData["rows"] = {};
  for (const page of pages) for (const vp of viewports) (rowsBy[page] ??= {})[vp] = rows(Object.keys(shots).filter((k) => shots[k]?.[page]?.[vp]).map((k) => sections[k]?.[page]?.[vp] ?? []));
  return { ...base, shots, sections, rows: rowsBy, runs: runsOf(shots), sources: data.sources.filter((src) => Object.keys(shots).some((k) => k === src || k.startsWith(`${src}@`))), ...(want.historyWidths ? { historyWidths: viewports.filter((v) => want.historyWidths?.includes(v)) } : {}) };
}

/** A comparison's viz page folder and the data the viewer was built with. */
function loadData(name: string): { vizDir: string; data: ViewData } {
  const vizDir = join(VIZ_LIB, `visual-diff-${name}`);
  if (!existsSync(join(vizDir, "data.js"))) die(`no viz page for "${name}": build it first with  node ${import.meta.filename} ${name}`);
  const text = readFileSync(join(vizDir, "data.js"), "utf8");
  return { vizDir, data: JSON.parse(text.slice(text.indexOf("window.VISUAL_DIFF = ") + "window.VISUAL_DIFF = ".length, text.lastIndexOf(";"))) as ViewData };
}

/** What the viewer's Export asks for: the copy of this comparison's viz page cut to the chosen pages, widths and captures. */
type ExportAsk = Subset & { start?: { [k: string]: unknown }; dry?: boolean; commits?: Changes; historyWidths?: string[]; trim?: boolean; maxSize?: number; endpointQuality?: number; historyRatio?: number };
async function exportCopy(name: string, want: ExportAsk): Promise<Copy & { bytes: number }> {
  const { vizDir, data } = loadData(name);
  const historyWidths = Array.isArray(want.historyWidths) ? want.historyWidths.map(String) : undefined;
  const cut = want.commits ? await commitCopy(data, vizDir, { ...want, commits: want.commits, historyWidths, trim: want.trim === true }) : subsetData(data, want);
  // `start` is the view to open on: the state the user was looking at (a commit's parent is its own image in a commit copy).
  const start = want.start && want.commits && typeof want.start["commit"] === "number" && typeof want.start["b"] === "string" ? { ...want.start, a: exportedParent(want.start["b"]), picks: [exportedParent(want.start["b"]), want.start["b"]] } : want.start;
  const sub = { ...cut, ...(start ? { start } : {}) } as ViewData;
  // The size target comes from the viewer or the CLI: anything but a positive number means none.
  const maxSize = typeof want.maxSize === "number" && want.maxSize > 0 ? want.maxSize : undefined;
  const q = want.endpointQuality;
  if (q !== undefined && !(Number.isInteger(q) && q >= QUALITY.floor && q <= QUALITY.ceiling)) throw new Fail(`the endpoint quality is a whole number from ${QUALITY.floor} to ${QUALITY.ceiling}, not ${String(q)}`);
  const r = want.historyRatio;
  if (r !== undefined && !(typeof r === "number" && r > 0 && r <= 1)) throw new Fail(`the history ratio is a number above 0 and at most 1, not ${String(r)}`);
  const copy = await buildCopy(vizDir, sub, { maxSize, dry: want.dry === true, ask: { endpoint: q, ratio: r } });
  return { ...copy, bytes: Buffer.byteLength(copy.html) };
}

const STALL_MS = 10 * 60_000; // the viewer's Export working out commits with no new count for this long has stopped

type CliExport = { maxSize?: number | undefined; widths?: string[] | "all" | undefined; history?: string[] | undefined; trim?: boolean | undefined; endpointQuality?: number | undefined; historyRatio?: number | undefined };
/**
 * `compare.ts export <name>`: the viewer's Export, done headless, with the options it opens with (every page; 1920 and 390 for a
 * git range, each commit whole) or the widths and history widths given. The viewer works out what each
 * commit changed, as the button does; its request is caught on the way out and built here.
 */
async function cmdExport(name: string, ask: CliExport, out: string, log: Log): Promise<void> {
  const { maxSize } = ask;
  const vizDir = join(VIZ_LIB, `visual-diff-${name}`);
  if (!existsSync(join(vizDir, "data.js"))) die(`no viz page for "${name}": build it first with  node ${import.meta.filename} ${name}`);
  await ensureServer(log); // the Export button waits for the API
  const browser = await launch();
  let body: Record<string, unknown>;
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    const asked = new Promise<Record<string, unknown>>((ok) =>
      page.on("request", (req: any) => {
        if (req.method() !== "POST" || !req.url().endsWith("/export")) return void req.continue();
        ok(JSON.parse(req.postData() ?? "{}"));
        void req.respond({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"bytes":0,"images":0}' });
      }),
    );
    await page.goto(vizUrl(vizDir), { waitUntil: "load", timeout: 60_000 });
    await page.waitForSelector("#exportbtn:not([disabled])", { timeout: 60_000 });
    // Opened and set in one task, so the popover's first request (a quarter second later) already carries the choices.
    await page.evaluate(
      `((widths, history) => {
        document.querySelector("#exportbtn").click();
        const tick = (name, on) => { if (on) for (const x of document.querySelectorAll('#pop input[data-ex="' + name + '"]')) x.checked = on === "all" || on.includes(x.value); };
        tick("vp", widths);
        tick("hist", history);
        document.querySelector('#pop input[data-ex="vp"]')?.dispatchEvent(new Event("change", { bubbles: true }));
      })(${JSON.stringify(ask.widths ?? null)}, ${JSON.stringify(ask.history ?? null)})`,
    );
    log("working out what each commit changed, in the viewer…");
    // The popover counts the commits it has worked out: say each new count, and give up only when it stops moving.
    let said = "";
    let moved = Date.now();
    const stalled = new Promise<never>((_, no) => {
      timer = setInterval(() => {
        page.evaluate(`document.querySelector("#exsize")?.textContent ?? ""`).then(
          (t: string) => {
            if (t !== said) {
              [said, moved] = [t, Date.now()];
              log(`  ${t}`);
            } else if (Date.now() - moved > STALL_MS) no(new Fail(`the viewer's Export made no progress for ${STALL_MS / 60_000} minutes (last: "${said}")`));
          },
          () => undefined,
        );
      }, 30_000);
    });
    body = await Promise.race([asked, stalled]);
  } finally {
    clearInterval(timer); // or it keeps the process alive after the copy is written
    await browser.close();
  }
  const got = { widths: (body["viewports"] ?? []) as string[], history: (body["historyWidths"] ?? []) as string[] };
  const lost = [...(ask.widths === "all" ? [] : (ask.widths ?? [])).filter((w) => !got.widths.includes(w)), ...(ask.history ?? []).filter((w) => !got.history.includes(w))];
  if (lost.length) die(`no width ${[...new Set(lost)].join(", ")} to export (widths: ${got.widths.join(", ") || "none"}); a history width must be one of the widths, in a comparison with a git range`);
  log(`widths ${got.widths.join(", ")}${body["commits"] ? `; each commit's changes at ${got.history.join(", ") || "none"}` : ""}`);
  if (maxSize !== undefined) log(`fitting under ${mb(maxSize)}…`);
  const copy = await exportCopy(name, { ...body, dry: false, ...(ask.trim ? { trim: true } : {}), ...(maxSize === undefined ? {} : { maxSize }), ...(ask.endpointQuality === undefined ? {} : { endpointQuality: ask.endpointQuality }), ...(ask.historyRatio === undefined ? {} : { historyRatio: ask.historyRatio }) });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, copy.html);
  log(`file:  ${out} (${copy.bytes} bytes, ${mb(copy.bytes)}; ${copy.images} distinct screenshots)`);
  if (copy.quality === null) return;
  log(fitLine(copy));
  const moved = copy.drift.filter((x) => Math.abs(x.after - x.before) >= 0.05);
  log(moved.length ? `% different per part, at the original quality → as fitted (${moved.length} of ${copy.drift.length} moved):` : `no part's % different moved (${copy.drift.length} measured)`);
  for (const x of moved) log(`  ${`${x.page} · ${x.vp} · ${x.label}`.slice(0, 60).padEnd(60)} ${x.before.toFixed(1)}% → ${x.after.toFixed(1)}%`);
}

const STATIC_MAX = 12 * 1048576; // well under the ~15 MiB a GitHub Pull Request Artifact takes (15 passed, 16 failed)

/** `compare.ts export <name> --static`: see lib/static.ts. Every page and width, each source's newest capture, the % different per part and the heatmaps worked out here in Chrome, the pictures as JPEG shrunk until the file fits `maxSize`. */
async function cmdStatic(name: string, maxSize: number, out: string, log: Log): Promise<void> {
  const { vizDir, data } = loadData(name);
  const sub = subsetData(data);
  const { data: packed, images } = packImages(sub, (img) => `data:image/jpeg;base64,${readFileSync(join(vizDir, img)).toString("base64")}`);
  const index = (key: string, page: string, vp: string): number => Number(/^#I(\d+)$/u.exec(packed.shots[key]?.[page]?.[vp]?.img ?? "")?.[1]);
  const box = (key: string, page: string, vp: string, part: string): { top: number; height: number; x?: number | undefined; w?: number | undefined } | null => {
    if (part === "__page") return { top: 0, height: packed.shots[key]?.[page]?.[vp]?.h ?? 0 };
    const s = packed.sections[key]?.[page]?.[vp]?.find((x) => x.key === part);
    return s ? { top: s.top, height: s.height, x: s.x, w: s.w } : null;
  };
  type Pair = { page: string; vp: string; source: string; a: number; b: number; parts: [string, unknown, unknown][]; names: [string, string] };
  const pairs: Pair[] = [];
  const groups: StaticGroup[] = [];
  for (const page of packed.pages)
    for (const vp of packed.viewports) {
      const keys = Object.keys(packed.shots).filter((k) => packed.shots[k]?.[page]?.[vp]).toSorted((x, y) => packed.sources.indexOf(parseKey(x).source) - packed.sources.indexOf(parseKey(y).source));
      const [first] = keys;
      if (!first) continue;
      const rowsHere = packed.rows[page]?.[vp] ?? [];
      groups.push({ page, vp, rows: rowsHere, shots: keys.map((k) => ({ source: parseKey(k).source, img: `#I${index(k, page, vp)}`, w: packed.shots[k]?.[page]?.[vp]?.w ?? 0, h: packed.shots[k]?.[page]?.[vp]?.h ?? 0, pct: {} })) });
      for (const k of keys.slice(1))
        pairs.push({ page, vp, source: parseKey(k).source, a: index(first, page, vp), b: index(k, page, vp), names: [parseKey(first).source, parseKey(k).source], parts: ["__page", ...rowsHere.map((r) => r.key)].map((part) => [part, box(first, page, vp, part), box(k, page, vp, part)]) });
    }
  const browser = await launch();
  const dir = mkdtempSync(join(tmpdir(), "visual-diff-static-"));
  try {
    const tab = await browser.newPage();
    writeFileSync(join(dir, "blank.html"), "<!doctype html>");
    await tab.goto(pathToFileURL(join(dir, "blank.html")).href);
    // The viewer's own pixel rules (the kit's image-diff.js), run on the full-size captures.
    await tab.addScriptTag({ type: "module", content: `${readFileSync(join(HOME, ".claude/skills/viz/kit/image-diff.js"), "utf8")}\nwindow.ID = { diff };` });
    await tab.waitForFunction("window.ID !== undefined");
    await tab.evaluate(
      `window.heats = []; window.pix = {};
       window.canvasOf = (px) => { const c = document.createElement("canvas"); c.width = px.width; c.height = px.height; c.getContext("2d").putImageData(px, 0, 0); return c; };
       window.pixels = async (uri) => { if (!pix[uri]) { const i = new Image(); i.src = uri; await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0); pix[uri] = x.getImageData(0, 0, c.width, c.height); } return pix[uri]; };
       window.crop = (px, r) => { const top = Math.max(0, Math.min(r.top, px.height)), h = Math.max(1, Math.min(r.height, px.height - top)), x = Math.max(0, Math.min(r.x ?? 0, px.width - 1)), w = Math.max(1, Math.min(r.w ?? px.width, px.width - x)); const out = new ImageData(w, h); for (let y = 0; y < h; y++) out.data.set(px.data.subarray(((top + y) * px.width + x) * 4, ((top + y) * px.width + x + w) * 4), y * w * 4); return out; };
       window.pair = async (uriA, uriB, parts) => { const A = await pixels(uriA), B = await pixels(uriB), pct = {}; for (const [part, ra, rb] of parts) if (part !== "__page") pct[part] = ra && rb ? ID.diff(crop(A, ra), crop(B, rb)).pct : null; const d = ID.diff(A, B); pct.__page = d.pct; heats.push(canvasOf(d.heat)); delete pix[uriA]; delete pix[uriB]; return { pct, heat: heats.length - 1 }; };
       window.jpeg = (src, scale, q) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(src.width * scale)); c.height = Math.max(1, Math.round(src.height * scale)); const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", q); };
       window.shot = async (uri) => { const i = new Image(); i.src = uri; await i.decode(); return i; };`,
    );
    const heatOf: number[] = [];
    for (const [i, p] of pairs.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one pair at a time: two full-page captures and a heatmap in memory
      const r = (await tab.evaluate(`pair(${JSON.stringify(images[p.a])}, ${JSON.stringify(images[p.b])}, ${JSON.stringify(p.parts)})`)) as { pct: Record<string, number | null>; heat: number };
      heatOf[i] = r.heat;
      const g = groups.find((x) => x.page === p.page && x.vp === p.vp);
      const s = g?.shots.find((x) => x.source === p.source);
      if (!s) continue;
      for (const [part, ra, rb] of p.parts) s.pct[part] = r.pct[part] ?? (ra ? `only in ${p.names[0]}` : rb ? `only in ${p.names[1]}` : "in neither");
      log(`${p.page} · ${p.vp} · ${p.source} vs ${p.names[0]}: ${(r.pct["__page"] ?? 0).toFixed(1)}% of the page different`);
    }
    // JPEG at 0.8, shrunk until it fits: every distinct screenshot and heatmap once (the heatmaps are flat red and grey, so a lower quality costs them nothing).
    await tab.evaluate(`window.srcs = Promise.all(${JSON.stringify(images)}.map(shot))`);
    let scale = 1;
    for (let tries = 0; ; tries++) {
      const shots = (await tab.evaluate(`srcs.then((all) => all.map((i) => jpeg(i, ${scale}, 0.8)))`)) as string[];
      const heats = (await tab.evaluate(`heats.map((c) => jpeg(c, ${scale}, 0.7))`)) as string[];
      const html = staticPage(name, groups.map((g) => ({ ...g, shots: g.shots.map((s) => ({ ...s, img: shots[Number(s.img.slice(2))] ?? "" })).map((s, j) => { const n = pairs.findIndex((p) => p.page === g.page && p.vp === g.vp && p.source === s.source); return n < 0 || j === 0 ? s : { ...s, heat: heats[heatOf[n] ?? -1] ?? "" }; }) })));
      const bytes = Buffer.byteLength(html);
      if (bytes <= maxSize) {
        if (/<script/iu.test(html) || /https?:\/\//iu.test(html)) throw new Fail("the static copy holds a <script or an http(s):// URL: it must have neither");
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, html);
        log(`file:  ${out} (${bytes} bytes, ${mb(bytes)}; JPEG at ${Math.round(scale * 100)}% size; ${images.length} screenshots, ${heats.length} heatmaps)`);
        return;
      }
      if (tries >= 4 || scale < 0.2) throw new Fail(`even at ${Math.round(scale * 100)}% size the static copy is ${bytes} bytes (${mb(bytes)}), over the ${maxSize} asked for: export fewer pages or widths`);
      scale *= Math.min(0.9, Math.sqrt(maxSize / bytes) * 0.95);
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Loads the built page headless for each page at its first width, reads the % different the viewer computed for each part
 * (two captures, or a source and its previous capture where only one exists), and saves the PR still of the first page. */
async function report(url: string, dir: string, cfg: Config, rowsBy: Record<string, Record<string, Row[]>>, sections: Record<string, Record<string, Record<string, Section[]>>>, log: Log): Promise<void> {
  const browser = await launch();
  const v = cfg.viewports[0] ?? "desktop";
  const all: Record<string, Record<string, number | null>> = {};
  try {
    for (const [i, pageName] of Object.keys(cfg.pages).entries()) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
      await page.goto(`${url}#${encodeURIComponent(JSON.stringify({ page: pageName, vp: v }))}`, { waitUntil: "load", timeout: 30000 });
      await page.waitForFunction("window.VISUAL_DIFF_STATS !== undefined", { timeout: 120000 });
      const stats: Record<string, number | null> = await page.evaluate("window.VISUAL_DIFF_STATS");
      const pair: [string, string] | null = await page.evaluate("window.VISUAL_DIFF_PAIR ?? null");
      const names: [string, string] | null = await page.evaluate("window.VISUAL_DIFF_NAMES ?? null");
      if (i === 0) {
        await page.addStyleTag({ content: "#viz-feedback,#viz-presence{display:none!important}" });
        await page.screenshot({ path: join(dir, "still.png") });
      }
      await page.close();
      all[pageName] = stats;
      const rs = rowsBy[pageName]?.[v] ?? [];
      log(`\n${pageName} · ${names ? `${names[0]} → ${names[1]}` : "no pair to compare"} · ${v} · % of pixels different per part:`);
      const line = (label: string, tag: string, depth = 0) => log(`  ${"  ".repeat(depth)}${label.slice(0, 48).padEnd(48 - depth * 2)} ${tag}`);
      if (stats["__page"] != null) line("Whole page", `${stats["__page"].toFixed(1)}%`);
      for (const r of rs) {
        const pct = stats[r.key];
        const has = (pair ?? []).filter((s) => sections[s]?.[pageName]?.[v]?.some((x) => x.key === r.key));
        line(r.label, pct == null ? (has.length ? `only in ${has.join(", ")}` : "in neither") : `${pct.toFixed(1)}%`, r.depth ?? 0);
      }
      const both = rs.filter((r) => pair && stats[r.key] != null).length;
      log(`${both} of ${rs.length} parts are on both.`);
    }
    writeFileSync(join(dir, "stats.json"), JSON.stringify(all, null, 2) + "\n");
    log(`\npage:  ${url}\nstill: ${join(dir, "still.png")}\nstats: ${join(dir, "stats.json")}`);
  } finally {
    await browser.close();
  }
}

type Job = { name: string; lines: string[]; done: boolean; error: string | null };

/**
 * The viewer's backend: Setup saves compare.json through it and runs the captures that are due. Local only, one run at a time,
 * and only the viz server's pages may call it (any other site you visit could otherwise make this machine capture URLs).
 */
function cmdServe(port: number): void {
  let job: Job | null = null;
  const server = createServer((req, res) => {
    const origin = req.headers.origin;
    const cors: Record<string, string> = allowedOrigin(origin)
      ? { "access-control-allow-origin": origin ?? "", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-expose-headers": "x-visual-diff-fit", vary: "Origin" }
      : {};
    const reply = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json", ...cors });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(allowedOrigin(origin) ? 204 : 403, cors);
      res.end();
      return;
    }
    const m = /^\/api\/([\w-][\w.-]*)(\/run|\/check|\/export)?$/u.exec(req.url ?? "");
    const name = m?.[1];
    if (!name || !existsSync(join(ROOT, name, "compare.json"))) return reply(404, { error: "no such comparison" });
    if (req.method === "GET" && !m[2]) return reply(200, { job: job?.name === name ? job : null, busy: job !== null && !job.done });
    if (req.method !== "POST" || !m[2]) return reply(405, { error: "GET /api/<name>, POST /api/<name>/run or /check" });
    if (!allowedOrigin(origin)) return reply(403, { error: "only the visual diff viewer may run captures" });
    let raw = "";
    req.on("data", (c: Buffer) => {
      raw += c;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      let body: { config?: Record<string, unknown>; renames?: Record<string, string>; pageRenames?: Record<string, string>; recapture?: string; prune?: Prune } & ExportAsk;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return reply(400, { error: "body is not JSON" });
      }
      // /check is what the viewer's Setup asks as you type: the same rules a save applies, with nothing written.
      if (m[2] === "/check") return reply(200, { error: body.config ? invalid(normalize(body.config)) : null });
      if (m[2] === "/export") {
        // The viewer's Export: the size for the options as chosen (dry), or the HTML itself; a fitted copy says how in a header.
        exportCopy(name, body).then(
          (out) => {
            if (body.dry === true) return reply(200, { bytes: out.bytes, images: out.images, quality: out.quality });
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...cors, ...(out.quality === null ? {} : { "x-visual-diff-fit": encodeURIComponent(fitLine(out)) }) });
            res.end(out.html);
          },
          (e: unknown) => reply(500, { error: e instanceof Error ? e.message : String(e) }),
        );
        return;
      }
      if (job && !job.done) return reply(409, { error: `busy with ${job.name}` });
      if (body.config) {
        const cfg = normalize(body.config);
        const why = invalid(cfg);
        if (why) return reply(400, { error: why });
        writeFileSync(join(ROOT, name, "compare.json"), JSON.stringify(cfg, null, 2) + "\n");
      }
      const run: Job = { name, lines: [], done: false, error: null };
      job = run;
      const log: Log = (l) => {
        run.lines.push(l);
        console.log(`[${name}] ${l}`);
      };
      cmdRun(name, { renames: body.renames, pageRenames: body.pageRenames, recapture: body.recapture, prune: body.prune, log }).then(
        () => {
          run.done = true;
        },
        (e: unknown) => {
          run.error = e instanceof Error ? e.message : String(e);
          run.done = true;
          console.error(`[${name}] failed: ${run.error}`);
        },
      );
      return reply(202, { job: run });
    });
  });
  server.listen(port, "127.0.0.1", () => console.log(`visual-diff-viz API on http://127.0.0.1:${port}/api/<name>`));
}

/** `--before 30d` (days ago) or a date, as the ISO time captures started earlier than which are pruned. */
function before(text: string | undefined): string {
  const days = /^(\d+)d$/u.exec(text ?? "");
  const at = days ? new Date(Date.now() - Number(days[1]) * 86_400_000) : new Date(text ?? "");
  return Number.isNaN(at.getTime()) ? die(`--prune needs --before <days>d or a date, not "${text ?? ""}"`) : at.toISOString();
}

/** Starts the API in the background when nothing answers on its port, so the viewer's Setup works. */
async function ensureServer(log: Log): Promise<void> {
  const up = await fetch(`http://127.0.0.1:${API_PORT}/api/-`).then(() => true, () => false);
  if (up) return;
  const out = openSync(join(ROOT, "serve.log"), "a");
  spawn(process.execPath, [import.meta.filename, "serve"], { detached: true, stdio: ["ignore", out, out] }).unref();
  log(`api:   started on 127.0.0.1:${API_PORT} (log: ${join(ROOT, "serve.log")})`);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      all: { type: "boolean", default: false },
      recapture: { type: "string" },
      again: { type: "boolean", default: false },
      prune: { type: "string" },
      before: { type: "string" },
      section: { type: "string" },
      "no-open": { type: "boolean", default: false },
      port: { type: "string", default: String(API_PORT) },
      "max-size": { type: "string" },
      widths: { type: "string" },
      history: { type: "string" },
      trim: { type: "boolean", default: false },
      "endpoint-quality": { type: "string" },
      "history-ratio": { type: "string" },
      out: { type: "string" },
      static: { type: "boolean", default: false },
    },
  });
  const [first, ...rest] = positionals;
  try {
    if (!first) die("usage: compare.ts new <name> <source>=<url-or-file>...   |   compare.ts <name> [--all | --recapture <source> [--again] | --prune <source> --before <7d | date>] [--section <heading>] [--no-open]   |   compare.ts export <name> [--widths <w,w|all>] [--history <w,w|none>] [--trim] [--max-size <bytes> [--endpoint-quality <q> | --history-ratio <r>]] [--out <file>]   |   compare.ts export <name> --static [--max-size <bytes>] [--out <file>]   |   compare.ts serve");
    else if (first === "new") cmdNew(rest[0] ?? die("new needs a name"), rest.slice(1));
    else if (first === "serve") cmdServe(Number(values.port));
    else if (first === "export") {
      const name = rest[0] ?? die("export needs a name");
      if (values.static) {
        if (values.widths || values.history || values.trim || values["endpoint-quality"] || values["history-ratio"]) die("--static exports every page and width, newest capture of each source, as JPEG: only --max-size and --out go with it");
        const cap = values["max-size"] === undefined ? STATIC_MAX : Number(values["max-size"]);
        if (!(Number.isInteger(cap) && cap > 0)) die(`--max-size takes a size in bytes, not "${values["max-size"]}"`);
        await cmdStatic(name, cap, resolve(expand(values.out ?? join(ROOT, name, "export", `${name}-static.html`))), (l) => console.log(l));
        process.exit(0);
      }
      const max = values["max-size"] === undefined ? undefined : Number(values["max-size"]);
      if (max !== undefined && !(Number.isInteger(max) && max > 0)) die(`--max-size takes a size in bytes (10 MiB is 10485760), not "${values["max-size"]}"`);
      const num = (flag: string): number | undefined => (values[flag as "max-size"] === undefined ? undefined : Number(values[flag as "max-size"]));
      const endpointQuality = num("endpoint-quality");
      const historyRatio = num("history-ratio");
      if ((endpointQuality !== undefined || historyRatio !== undefined) && max === undefined) die("--endpoint-quality and --history-ratio set how a copy is fitted: give --max-size too");
      if (endpointQuality !== undefined && historyRatio !== undefined) die("give --endpoint-quality or --history-ratio, not both: one fixes the endpoints' quality, the other ties the history's to it");
      const list = (v: string | undefined, none: string): string[] | undefined => (v === undefined ? undefined : v === none ? [] : v.split(",").map((x) => x.trim()).filter(Boolean));
      const widths = values.widths === "all" ? "all" : list(values.widths, "");
      await cmdExport(name, { maxSize: max, widths, history: list(values.history, "none"), trim: values.trim, endpointQuality, historyRatio }, resolve(expand(values.out ?? join(ROOT, name, "export", `${name}.html`))), (l) => console.log(l));
    }
    else {
      await cmdRun(first, { all: values.all, recapture: values.recapture, again: values.again, ...(values.prune ? { prune: { source: values.prune, before: before(values.before) } } : {}), section: values.section, open: !values["no-open"] });
      await ensureServer((l) => console.log(l));
    }
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    console.error(`visual-diff-viz: ${e.message}`);
    process.exit(1);
  }
}
