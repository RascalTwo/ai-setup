#!/usr/bin/env node
// page-compare-viz: screenshot one page from several sources, split it into sections, and build a viz page to compare them.
//   node compare.ts new <name> [--path /about-us/] <source>=<url-or-file> ...   write the comparison file
//   node compare.ts <name> [--all] [--section <heading>] [--no-open]   capture what's due and build the page
//   node compare.ts serve [--port 5190]                                         the API the viewer's Setup uses
// A comparison lives in ~/.agents/state/page-compare-viz/<name>/ (compare.json + shots/); its page is the viz page-compare-<name>.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { allowedOrigin, API_PORT, due, invalid, normalize, type Config } from "../lib/config.ts";
import { pairLoose, rows, toSections, type Heading, type Section } from "../lib/sections.ts";

const HOME = homedir();
const ROOT = join(HOME, ".agents/state/page-compare-viz");
const VIZ_LIB = join(HOME, ".agents/state/viz");
const VIZ_CLI = join(HOME, ".claude/skills/viz/viz.ts");
const TEMPLATE = join(import.meta.dirname, "../template");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WIDTH: Record<string, number> = { desktop: 1440, phone: 390 };
const vizRequire = createRequire(join(HOME, ".claude/skills/viz/package.json"));

type Shot = { img: string; w: number; h: number; headings: Heading[]; at: string; from: string };
type Manifest = Record<string, Record<string, Shot>>; // source -> viewport -> shot

// Errors throw, so a bad source fails one run of the server instead of the server; the CLI prints them and exits 1.
class Fail extends Error {}
const die = (msg: string): never => {
  throw new Fail(msg);
};
type Log = (line: string) => void;
const expand = (p: string) => (p.startsWith("~/") ? join(HOME, p.slice(2)) : p);
const isUrl = (s: string) => /^https?:\/\//.test(s);
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

/** Where a source points: a URL is a base the page path is added to; a file is used as it is. */
export function target(source: string, path: string): string {
  if (isUrl(source)) return source.replace(/\/+$/, "") + (path && !path.startsWith("/") ? "/" : "") + path;
  const file = resolve(expand(source));
  if (!existsSync(file)) die(`no such file: ${file}`);
  return pathToFileURL(file).href;
}

function cmdNew(name: string, args: string[], path: string): void {
  const dir = join(ROOT, name);
  if (existsSync(join(dir, "compare.json"))) die(`${dir}/compare.json already exists; edit it instead`);
  const sources: Record<string, string> = {};
  for (const a of args) {
    const i = a.indexOf("=");
    if (i < 1) die(`expected <source>=<url-or-file>, got "${a}"`);
    sources[a.slice(0, i)] = a.slice(i + 1);
  }
  if (Object.keys(sources).length < 2) die("a comparison needs at least two sources, e.g. mockup=<file> pr-42=<url>");
  const cfg = normalize({ path, sources });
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

// `browser` is untyped: puppeteer comes from the viz skill's node_modules, not this skill.
async function capture(browser: any, url: string, viewport: string, sel: string, file: string, log: Log): Promise<Omit<Shot, "at" | "from">> {
  const width = WIDTH[viewport] ?? die(`unknown viewport "${viewport}" (desktop or phone)`);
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
    const headings: Heading[] = await page.evaluate(FIND_HEADINGS(sel));
    // A preview whose build failed can still answer 200 with the site's not-found page.
    const title: string = await page.title();
    if ([title, ...headings.map((x) => x.label)].some((t) => /\b404\b|page not found/i.test(t)))
      log(`⚠ ${url} looks like a not-found page ("${title}"): is that deploy up?`);
    const h: number = await page.evaluate("document.documentElement.scrollHeight");
    await page.screenshot({ path: file, fullPage: true, type: "jpeg", quality: 82 });
    return { img: file, w: width, h, headings };
  } finally {
    await page.close();
  }
}

type RunOpts = {
  all?: boolean; // recapture every source; otherwise only new ones and ones whose URL changed are captured
  renames?: Record<string, string>; // old source name -> new, so a renamed source keeps its captures
  section?: string;
  open?: boolean;
  log?: Log;
};

async function cmdRun(name: string, opts: RunOpts = {}): Promise<void> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const dir = join(ROOT, name);
  const cfgFile = join(dir, "compare.json");
  if (!existsSync(cfgFile)) die(`no comparison "${name}": make one with  node ${import.meta.filename} new ${name} mockup=<file> pr-42=<url>`);
  const cfg = normalize(JSON.parse(readFileSync(cfgFile, "utf8")));
  const shotsDir = join(dir, "shots");
  mkdirSync(shotsDir, { recursive: true });
  const manFile = join(shotsDir, "manifest.json");
  const man: Manifest = existsSync(manFile) ? JSON.parse(readFileSync(manFile, "utf8")) : {};
  // Images are found by name in this comparison's shots/, so a comparison folder can be moved or renamed.
  for (const byVp of Object.values(man)) for (const shot of Object.values(byVp)) shot.img = join(shotsDir, basename(shot.img));
  for (const [from, to] of Object.entries(opts.renames ?? {})) {
    if (!man[from] || from === to) continue;
    man[to] = man[from];
    delete man[from];
  }
  // A source removed from compare.json drops out.
  for (const k of Object.keys(man)) if (!(k in cfg.sources)) delete man[k];

  const todo = due(cfg, man, (from) => target(from, cfg.path), opts.all);
  const puppeteer = (await import(pathToFileURL(vizRequire.resolve("puppeteer-core")).href)).default;
  const browser = todo.length ? await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--hide-scrollbars"] }) : null;
  try {
    for (const s of todo) {
      const url = target(cfg.sources[s] ?? "", cfg.path);
      const fresh: Record<string, Shot> = {};
      for (const v of cfg.viewports) {
        log(`capturing ${s} · ${v} · ${url}`);
        // oxlint-disable-next-line no-await-in-loop -- one page at a time in one browser
        const shot = await capture(browser, url, v, cfg.headings, join(shotsDir, `${slug(s)}-${v}.jpg`), log);
        fresh[v] = { ...shot, at: new Date().toISOString(), from: url };
      }
      man[s] = fresh;
    }
  } finally {
    await browser?.close();
  }
  writeFileSync(manFile, JSON.stringify(man, null, 2) + "\n");
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + "\n"); // today's shape

  // Sections: per viewport, key every page's headings, then pair what exact matching missed.
  const order = Object.keys(cfg.sources).filter((k) => man[k]);
  const sections: Record<string, Record<string, Section[]>> = {};
  const rowsBy: Record<string, ReturnType<typeof rows>> = {};
  for (const v of cfg.viewports) {
    const pages = order.map((s) => {
      const shot = man[s]?.[v];
      return shot ? toSections(shot.headings, shot.h, cfg.pairs) : [];
    });
    pairLoose(pages);
    order.forEach((s, i) => ((sections[s] ??= {})[v] = pages[i] ?? []));
    rowsBy[v] = rows(pages);
  }

  // The viz page: made from the template once, then refreshed with images and data.js every run.
  const vizName = `page-compare-${name}`;
  const vizDir = join(VIZ_LIB, vizName);
  if (!existsSync(vizDir)) {
    try {
      execFileSync("node", [VIZ_CLI, "create", vizName, "--from", TEMPLATE], { stdio: "pipe" });
    } catch (e) {
      die(`viz create ${vizName} failed: ${String((e as { stderr?: Buffer }).stderr ?? e).trim()}`);
    }
  }
  // The viewer is the skill's, not the comparison's: refresh it so a page made by an older version gets the current one.
  for (const f of ["index.html", "app.ts"]) copyFileSync(join(TEMPLATE, f), join(vizDir, f));
  const imgDir = join(vizDir, "img");
  rmSync(imgDir, { recursive: true, force: true });
  mkdirSync(imgDir);
  const shots: Record<string, Record<string, { img: string; w: number; h: number; from: string; at: string }>> = {};
  for (const s of order) {
    for (const [v, shot] of Object.entries(man[s] ?? {})) {
      const file = `${slug(s)}-${v}.jpg`;
      copyFileSync(shot.img, join(imgDir, file));
      (shots[s] ??= {})[v] = { img: `img/${file}`, w: shot.w, h: shot.h, from: shot.from, at: shot.at };
    }
  }
  const data = { name, path: cfg.path, sources: order, viewports: cfg.viewports, shots, sections, rows: rowsBy, notes: cfg.notes, focus: opts.section ?? null, config: cfg, configFile: cfgFile };
  writeFileSync(join(vizDir, "data.js"), `// Written by page-compare-viz on every run; edits are overwritten.\nwindow.PAGE_COMPARE = ${JSON.stringify(data)};\n`);

  const url = `http://127.0.0.1:5180/${vizDir.slice(HOME.length + 1)}/`;
  await report(url, dir, cfg, rowsBy, sections, order, log);
  await exportFile(vizDir, url, data, join(dir, `${name}.html`), log);
  if (opts.open) execFileSync("open", [url]);
}

/**
 * One HTML file that works with no server (for Haley, over Slack): the kit, the viewer's code and every screenshot inlined.
 * `viz export` can't do this: it refuses local-posture pages and can't see images the page names only from JavaScript.
 */
async function exportFile(vizDir: string, url: string, data: { shots: Record<string, Record<string, { img: string }>> }, out: string, log: Log): Promise<void> {
  const res = await fetch(`${url}app.js`); // the server strips app.ts's types
  if (!res.ok) die(`couldn't fetch ${url}app.js for the export: HTTP ${res.status}`);
  const app = await res.text();
  const kitDir = join(HOME, ".claude/skills/viz/kit");
  const kitJs = Buffer.from(readFileSync(join(kitDir, "viz.js"))).toString("base64");
  const inlined = structuredClone(data);
  for (const byVp of Object.values(inlined.shots))
    for (const shot of Object.values(byVp)) shot.img = `data:image/jpeg;base64,${readFileSync(join(vizDir, shot.img)).toString("base64")}`;
  const script = (s: string) => s.replaceAll("</script", "<\\/script");
  const html = readFileSync(join(vizDir, "index.html"), "utf8")
    .replace(/<link rel="stylesheet" href="\/_kit\/viz-kit.css" \/>/, () => `<style>${readFileSync(join(kitDir, "viz-kit.css"), "utf8")}</style>`)
    .replace(/<script src="data.js"[^>]*><\/script>/, () => `<script>window.PAGE_COMPARE = ${script(JSON.stringify(inlined))};</script>`)
    .replace(/<script type="module" src="\.\/app.js"><\/script>/, () => `<script type="importmap">{"imports":{"@viz/kit":"data:text/javascript;base64,${kitJs}"}}</script>\n<script type="module">${script(app)}</script>`);
  writeFileSync(out, html);
  log(`file:  ${out} (${(Buffer.byteLength(html) / 1048576).toFixed(1)} MB, opens with no server; Slack previews up to 10 MB)`);
}

/** Loads the built page headless, reads the % different it computed for before → after, and saves the PR still. */
async function report(url: string, dir: string, cfg: Config, rowsBy: Record<string, { key: string; label: string }[]>, sections: Record<string, Record<string, Section[]>>, order: string[], log: Log): Promise<void> {
  const puppeteer = (await import(pathToFileURL(vizRequire.resolve("puppeteer-core")).href)).default;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
    await page.goto(url, { waitUntil: "load", timeout: 30000 });
    await page.waitForFunction("window.PAGE_COMPARE_STATS !== undefined", { timeout: 60000 });
    const stats: Record<string, number | null> = await page.evaluate("window.PAGE_COMPARE_STATS");
    await page.addStyleTag({ content: "#viz-feedback,#viz-presence{display:none!important}" });
    await page.screenshot({ path: join(dir, "still.png") });
    writeFileSync(join(dir, "stats.json"), JSON.stringify(stats, null, 2) + "\n");
    const [a = "", b = ""] = order;
    const v = cfg.viewports[0] ?? "desktop";
    log(`\n${a} → ${b} · ${v} · % of pixels different per section:`);
    for (const r of rowsBy[v] ?? []) {
      const pct = stats[r.key];
      const has = order.filter((s) => sections[s]?.[v]?.some((x) => x.key === r.key));
      const tag = pct == null ? `only in ${has.join(", ")}` : `${pct.toFixed(1)}%`;
      log(`  ${r.label.slice(0, 48).padEnd(48)} ${tag}`);
    }
    const paired = (rowsBy[v] ?? []).filter((r) => [a, b].every((s) => sections[s]?.[v]?.some((x) => x.key === r.key))).length;
    log(`\n${paired} of ${(rowsBy[v] ?? []).length} sections are on both ${a} and ${b}.`);
    log(`page:  ${url}\nstill: ${join(dir, "still.png")}\nstats: ${join(dir, "stats.json")}`);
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
      ? { "access-control-allow-origin": origin ?? "", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "Origin" }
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
    const m = /^\/api\/([\w-][\w.-]*)(\/run)?$/u.exec(req.url ?? "");
    const name = m?.[1];
    if (!name || !existsSync(join(ROOT, name, "compare.json"))) return reply(404, { error: "no such comparison" });
    if (req.method === "GET" && !m[2]) return reply(200, { job: job?.name === name ? job : null, busy: job !== null && !job.done });
    if (req.method !== "POST" || !m[2]) return reply(405, { error: "GET /api/<name> or POST /api/<name>/run" });
    if (!allowedOrigin(origin)) return reply(403, { error: "only the page-compare viewer may run captures" });
    if (job && !job.done) return reply(409, { error: `busy with ${job.name}` });
    let raw = "";
    req.on("data", (c: Buffer) => {
      raw += c;
      if (raw.length > 1_000_000) req.destroy();
    });
    req.on("end", () => {
      let body: { config?: Record<string, unknown>; renames?: Record<string, string> };
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return reply(400, { error: "body is not JSON" });
      }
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
      cmdRun(name, { renames: body.renames, log }).then(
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
  server.listen(port, "127.0.0.1", () => console.log(`page-compare-viz API on http://127.0.0.1:${port}/api/<name>`));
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
      path: { type: "string", default: "" },
      all: { type: "boolean", default: false },
      section: { type: "string" },
      "no-open": { type: "boolean", default: false },
      port: { type: "string", default: String(API_PORT) },
    },
  });
  const [first, ...rest] = positionals;
  try {
    if (!first) die("usage: compare.ts new <name> [--path /p/] <source>=<url-or-file>...   |   compare.ts <name> [--all] [--section <heading>] [--no-open]   |   compare.ts serve");
    else if (first === "new") cmdNew(rest[0] ?? die("new needs a name"), rest.slice(1), values.path);
    else if (first === "serve") cmdServe(Number(values.port));
    else {
      await cmdRun(first, { all: values.all, section: values.section, open: !values["no-open"] });
      await ensureServer((l) => console.log(l));
    }
  } catch (e) {
    if (!(e instanceof Fail)) throw e;
    console.error(`page-compare-viz: ${e.message}`);
    process.exit(1);
  }
}
