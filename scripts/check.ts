#!/usr/bin/env node
// Every check in this repo, in one table: which files a check covers and the command that runs it.
//
//   node scripts/check.ts --staged   the checks the staged files touch (what pre-commit runs)
//   node scripts/check.ts --all      every check, over every tracked file
//
// A row's `match` runs against repo-relative paths; its first capture group, when it has one, is the
// unit the command runs once per (a viz page, a skill). A tracked test file that no row matches fails
// the run, so a new suite cannot be silently left out. Add a row for it.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const REPO = join(import.meta.dirname, "..");
const VIZ_SERVER = process.env["VIZ_SERVER"] ?? "http://127.0.0.1:5180"; // a worktree commit points it at its own server

const FRONTMATTER = `import { parse } from "${join(REPO, "node_modules/yaml/dist/index.js")}"; import { readFileSync } from "node:fs";
const f = process.argv[1], m = readFileSync(f, "utf8").match(/^---\\n([\\s\\S]*?)\\n---/);
if (!m) throw new Error(f + ": no frontmatter"); parse(m[1]);`;

type Ctx = { root: string; staged: boolean };
type Row = {
  name: string;
  match: RegExp;
  cwd?: string;
  cmd: (unit: string, ctx: Ctx) => string[];
  warnOnly?: true; // reports, never fails the run
  vizServer?: true; // needs the viz server: skipped with a warning when staged, a failure under --all
  alone?: true; // timing-sensitive: runs after the parallel jobs, with nothing beside it
  skip?: (unit: string) => boolean;
};

const ROWS: Row[] = [
  {
    name: "viz verify",
    match: /^((?:skills\/viz\/)?viz-pages\/[^_/][^/]*)\//,
    cwd: "skills/viz",
    cmd: (page) => ["node", "viz.ts", "verify", `${VIZ_SERVER}/${relative(process.env.HOME!, REPO)}/${page}/`],
    vizServer: true,
    // A mirror is a copy of a viz kept elsewhere; its origin is what gets verified (viz ADR 0006). Its
    // smoke render calls the origin's api/, which nothing serves at the mirror's path.
    skip: (page) => existsSync(join(REPO, page, ".mirror.json")),
  },
  {
    name: "viz suite",
    match: /^skills\/viz\//,
    cwd: "skills/viz",
    cmd: () => ["npm", "run", "coverage", "--silent"], // the suite, then its line and branch floor
    alone: true, // its browser-driven tests slow to a crawl beside four browser verifies
  },
  {
    name: "skills check",
    match: /^(skills\/[^/]+)\//,
    cmd: (skill) => ["python3", "scripts/skills-check.py", skill],
    warnOnly: true,
  },
  {
    // Judges what the commit will contain: under --staged it runs on the index exported to a temp dir.
    name: "posters",
    match: /^(?:skills\/[^/]+\/SKILL\.md|tools\/[^/]+\/README\.md|viz-pages\/(?:skill|tool)-[^/]+\/|scripts\/(?:check-posters|posters|manifest|install-strip)\.ts)/,
    cmd: (_, { root }) => ["node", join(root, "scripts/check-posters.ts")],
  },
  {
    // Every overlay on this machine against docs/overlays.md, with the commit's own checker. Strict: an overlay that
    // fails blocks the commit (docs/adr/2026-12-10-make-overlays-first-class-and-check-them-strictly.md).
    name: "overlay contract",
    match: /^(?:docs\/overlays\.md|viz-pages\/POSTER-STANDARD\.md|install\.ts|scripts\/(?:check-overlays|check-posters|posters|manifest|install-strip)\.ts|scripts\/overlay-pre-commit\.sh)$/,
    cmd: (_, { root }) => ["node", join(root, "scripts/check-overlays.ts")],
  },
  { name: "check-overlays tests", match: /^(?:tests\/check-overlays\.sh|scripts\/(?:check-overlays|posters)\.ts|scripts\/overlay-pre-commit\.sh)$/, cmd: () => ["bash", "tests/check-overlays.sh"] },
  {
    // Ruler rejects a source whose frontmatter isn't valid YAML (an unquoted ": " in a description).
    name: "reviewer frontmatter",
    match: /^(subagents\/\.ruler\/agents\/[^/]+\.md)$/,
    cmd: (file, { root }) => ["node", "--input-type=module", "-e", FRONTMATTER, join(root, file)],
  },
  { name: "ai-tidemark", match: /^(?:tools|viz-pages)\/ai-tidemark\//, cwd: "tools/ai-tidemark", cmd: () => ["npm", "test", "--silent"] },
  { name: "kelpie", match: /^tools\/kelpie\//, cwd: "tools/kelpie", cmd: () => ["npm", "test", "--silent"] },
  { name: "chrome-reaper", match: /^tools\/chrome-reaper\//, cmd: () => ["sh", "tools/chrome-reaper/reap.test.sh"] },
  { name: "r2-test-kit", match: /^tools\/r2-test-kit\//, cwd: "tools/r2-test-kit", cmd: () => ["npx", "vitest", "run", "--coverage"] }, // example/'s browser check is run by hand: see its README
  { name: "cdp-relay", match: /^tools\/cdp-relay\//, cwd: "tools/cdp-relay", cmd: () => ["npm", "test", "--silent"] },
  { name: "json-capture", match: /^tools\/json-capture\//, cmd: () => ["node", "--test", "tools/json-capture/json-capture.test.mjs"] },
  { name: "openlive-herdr", match: /^tools\/openlive-herdr\//, cmd: () => ["node", "--test", "tools/openlive-herdr/openlive-herdr.test.mjs"] },
  { name: "sed-inplace", match: /^tools\/sed-inplace\//, cmd: () => ["node", "--test", "tools/sed-inplace/sed-inplace.test.mjs"] },
  { name: "speedbump", match: /^tools\/speedbump\/|^tools\/statusline\/statusline-load\.sh$/, cmd: () => ["sh", "tools/speedbump/speedbump.test.sh"] },
  { name: "watch-for", match: /^tools\/watch-for\//, cwd: "tools/watch-for", cmd: () => ["uv", "run", "--quiet", "--with", "pillow", "python", "test_watch_for.py"] },
  { name: "squire", match: /^skills\/squire\/sensor\.py$/, cwd: "skills/squire", cmd: () => ["python3", "-B", "sensor.py", "selftest"] },
  { name: "grocy", match: /^skills\/grocy\//, cwd: "skills/grocy", cmd: () => ["python3", "-m", "unittest", "test_grocy.py"] },
  { name: "upgrade-ai-setup queue", match: /^skills\/upgrade-ai-setup\/scripts\//, cwd: "skills/upgrade-ai-setup/scripts", cmd: () => ["node", "--test", "queue.test.ts"] },
  { name: "ai-sync", match: /^tools\/ai-sync\//, cwd: "tools/ai-sync", cmd: () => ["node", "--test", "ai-sync.test.ts"] },
  { name: "r2-tts", match: /^skills\/r2-tts\//, cwd: "skills/r2-tts", cmd: () => ["bash", "-c", "python3 -B test_r2_tts.py && cd ming && python3 -B test_ming_tts.py"] },
  { name: "delegate-to-local", match: /^skills\/delegate-to-local\//, cwd: "skills/delegate-to-local/scripts", cmd: () => ["python3", "-B", "test_delegate_local.py"] },
  {
    name: "timeline-studio outbox and plan",
    match: /^skills\/timeline-studio-tasks\//,
    cwd: "skills/timeline-studio-tasks",
    cmd: () => ["bash", "-c", "python3 test_outbox.py && node plan.test.mjs"],
  },
  { name: "agent-skill-to-gemini-skill", match: /^tools\/agent-skill-to-gemini-skill\//, cmd: () => ["sh", "tools/agent-skill-to-gemini-skill/agent-skill-to-gemini-skill.test.sh"] },
  {
    name: "pr-shape",
    match: /^skills\/(?:pr-shape|hunk-review-viz)\//,
    cwd: "skills/pr-shape",
    cmd: () => ["npm", "test", "--silent"],
  },
  {
    name: "hunk-review-viz",
    match: /^skills\/hunk-review-viz\//,
    cwd: "skills/hunk-review-viz",
    cmd: () => ["npm", "test", "--silent"],
  },
  {
    name: "auto-handoff extract",
    match: /^(?:tests\/auto-handoff-extract\.test\.ts|skills\/r2-handoff\/scripts\/|tools\/auto-handoff\/)/,
    cmd: () => ["npx", "vitest", "run", "tests/auto-handoff-extract.test.ts"],
  },
  { name: "r2-pr", match: /^skills\/r2-pr\//, cwd: "skills/r2-pr", cmd: () => ["npm", "test", "--silent"] },
  {
    name: "r2-app-stack explorer",
    match: /^(?:skills\/r2-app-stack\/|viz-pages\/skill-r2-app-stack\/)/,
    cwd: "skills/r2-app-stack",
    cmd: () => ["npm", "test", "--silent"],
  },
  {
    // tests/ imports only these two scripts in-process; the rest of scripts/ and install.ts are driven by the shell tests below.
    name: "repo suite",
    match: /^(?:tests\/(?:manifest|install-strip|auto-handoff-extract)\.test\.ts|scripts\/(?:manifest|install-strip)\.ts|vitest\.config\.mjs|r2-test-kit\.config\.mjs|coverage-floor\.json|package-lock\.json)$/,
    cmd: () => ["npm", "run", "coverage", "--silent"],
  },
  { name: "overlays", match: /^(?:tests\/overlays\.sh|install\.ts)$/, cmd: () => ["bash", "tests/overlays.sh"] },
  { name: "check index", match: /^(?:tests\/check-index\.sh|scripts\/check\.ts)$/, cmd: () => ["bash", "tests/check-index.sh"] },
  { name: "dream notify", match: /^(?:tests\/dream-notify\.sh|skills\/dream\/scripts\/notify\.sh)$/, cmd: () => ["bash", "tests/dream-notify.sh"] },
  { name: "dream memory", match: /^(?:tests\/dream-memory\.sh|skills\/dream\/scripts\/(?:tend-memory|write-memory|queue_feed)\.py)$/, cmd: () => ["bash", "tests/dream-memory.sh"] },
  { name: "dream queue feed", match: /^skills\/dream\/scripts\/(?:test_[a-z_]+|queue_feed|synthesize|cluster|lookups|prefilter|did_it_help)\.py$/, cwd: "skills/dream/scripts", cmd: () => ["bash", "-c", "python3 -B test_lookups.py && python3 -B test_queue_feed.py && python3 -B test_did_it_help.py"] },
  {
    name: "ttyimgspool",
    match: /^(?:tools\/ttyimgspool\/|tests\/ttyimgspool-[a-z]+\.sh)/,
    cmd: () => ["bash", "-c", "for t in tests/ttyimgspool-*.sh; do bash \"$t\" || exit 1; done"],
    alone: true, // drives a real pty with fixed waits; under parallel load a keypress lands late
  },
  {
    name: "r2-adr",
    match: /^(?:skills\/r2-adr\/|docs\/adr\/)/,
    cwd: "skills/r2-adr",
    cmd: () => ["bash", "-c", "node scripts/adr-lint.ts ../../docs/adr && npm test --silent"],
  },
  { name: "demo-viz", match: /^skills\/(?:demo-viz|product-tour)\//, cwd: "skills/demo-viz", cmd: () => ["node", "../viz/node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs"] },
  { name: "visual-diff-viz", match: /^skills\/visual-diff-viz\//, cwd: "skills/visual-diff-viz", cmd: () => ["node", "../viz/node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs"] },
  { name: "wayfinder-viz", match: /^skills\/(?:wayfinder-viz|grill-me-viz)\//, cwd: "skills/wayfinder-viz", cmd: () => ["node", "../viz/node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs"] },
  { name: "grill-me-viz", match: /^skills\/grill-me-viz\//, cwd: "skills/grill-me-viz", cmd: () => ["node", "../viz/node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.mjs"] },
  { name: "visual-critic-loop", match: /^skills\/visual-critic-loop\//, cwd: "skills/visual-critic-loop", cmd: () => ["npm", "test", "--silent"] },
  {
    name: "transcribe-media",
    match: /^skills\/transcribe-media\//,
    cmd: () => ["bash", "skills/transcribe-media/tests/run-tests.sh"],
  },
];

const TEST_FILE = /(?:\.test\.[jt]s|\/test_[^/]+\.py|^tests\/[^/]+\.sh)$/;
const JOBS = 4;

const git = (...args: string[]) =>
  spawnSync("git", ["-C", REPO, ...args], { env: indexEnv(), encoding: "utf8", maxBuffer: 1 << 28 }).stdout.split("\n").filter(Boolean);

// The git calls that read the commit keep GIT_INDEX_FILE: `git commit -- <paths>` stages into a temporary index and
// points this at it, so dropping it judged the normal index ("nothing to check") and the commit went in unchecked.
function indexEnv() {
  const env = cleanEnv();
  if (process.env.GIT_INDEX_FILE) env.GIT_INDEX_FILE = resolve(process.env.GIT_INDEX_FILE);
  return env;
}

// git exports GIT_DIR / GIT_INDEX_FILE to hooks; a suite that makes throwaway repos would inherit them
// and run its git against THIS repo's index.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_PREFIX"]) delete env[k];
  return env;
}

const mode = process.argv[2];
if (mode !== "--staged" && mode !== "--all") {
  console.error("usage: node scripts/check.ts --staged | --all");
  process.exit(2);
}
const staged = mode === "--staged";
// git holds index.lock while the pre-commit gate runs, so a hung test blocks every session sharing the checkout.
// A worker thread, so the limit still fires while the main thread is stuck in a synchronous call. It kills only
// this script and the processes below it, never git, so git sees a failed hook and releases its own lock.
if (staged) {
  const { Worker } = await import("node:worker_threads");
  const limit = Number(process.env["GATE_LIMIT_MS"] ?? 10 * 60 * 1000);
  new Worker(
    `const { workerData: limit } = require("node:worker_threads");
    setTimeout(() => {
      require("node:fs").writeSync(2, "check: gate passed its " + limit / 1000 + "s limit, killing it to free the git index lock. Find the hung test before retrying.\\n");
      // Every process below this one (a test runner's own workers too), deepest first; never git above it.
      const { execFileSync } = require("node:child_process");
      const below = (pid) => { try { return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).split("\\n").filter(Boolean).flatMap((c) => [...below(c), c]); } catch { return []; } };
      for (const pid of below(process.pid)) try { process.kill(Number(pid), "SIGKILL"); } catch {}
      process.kill(process.pid, "SIGKILL");
    }, limit);`,
    { eval: true, workerData: limit },
  ).unref();
}
const files = staged ? git("diff", "--cached", "--name-only", "--diff-filter=d") : git("ls-files");

const orphans = files.filter((f) => TEST_FILE.test(f) && !ROWS.some((r) => r.match.test(f)));
const jobs = ROWS.flatMap((row) => {
  const units = new Set(files.flatMap((f) => row.match.exec(f)?.[1] ?? (row.match.test(f) ? [row.name] : [])));
  return [...units].filter((unit) => !row.skip?.(unit)).map((unit) => ({ row, unit }));
});

let root = REPO;
if (staged && jobs.some((j) => j.row.name === "posters" || j.row.name === "overlay contract")) {
  root = mkdtempSync(join(tmpdir(), "check-index-"));
  // autocrlf off: on Windows (autocrlf=true) the export came out CRLF and every frontmatter and ADR check failed.
  spawnSync("git", ["-C", REPO, "-c", "core.autocrlf=false", "checkout-index", "-a", "-f", `--prefix=${root}/`], { env: indexEnv() });
  // The export has no installed packages; the checker needs the ones the working tree has.
  // "junction": Windows links a folder that way without Developer Mode; macOS and Linux ignore the type.
  for (const dir of ["", "skills/viz"]) if (existsSync(join(REPO, dir, "node_modules"))) symlinkSync(join(REPO, dir, "node_modules"), join(root, dir, "node_modules"), "junction");
}
const vizUp = !jobs.some((j) => j.row.vizServer) || (await fetch(VIZ_SERVER, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false));

let failed = orphans.length > 0;
for (const f of orphans) console.error(`✗ unchecked test file: ${f} — add a row for it in scripts/check.ts`);

async function run({ row, unit }: (typeof jobs)[number]) {
  const label = unit === row.name ? row.name : `${row.name}: ${unit}`;
  if (row.vizServer && !vizUp) {
    if (staged) return console.error(`⚠ ${label} SKIPPED — the viz server is not answering on :5180 (not a pass)`);
    failed = true;
    return console.error(`✗ ${label} — the viz server is not answering on :5180`);
  }
  // One file for both streams, so the output keeps its order; printed whole when the job ends.
  const log = join(mkdtempSync(join(tmpdir(), "check-")), "out");
  const fd = openSync(log, "w");
  const start = Date.now();
  const [cmd, ...args] = row.cmd(unit, { root, staged });
  // Windows: npm and npx are .cmd files, which Node only starts through a shell (as in install.ts).
  const shell = process.platform === "win32" && (cmd === "npm" || cmd === "npx");
  const proc = spawn(cmd, args, { cwd: join(REPO, row.cwd ?? ""), env: cleanEnv(), stdio: ["ignore", fd, fd], shell });
  const code = await new Promise<number | null>((done) => {
    proc.on("error", () => done(127)); // the command is not on PATH
    proc.on("close", done);
  });
  closeSync(fd);
  const ok = code === 0;
  if (!ok && !row.warnOnly) failed = true;
  const mark = ok ? "✓" : row.warnOnly ? "⚠" : "✗";
  const out = readFileSync(log, "utf8").trimEnd();
  rmSync(join(log, ".."), { recursive: true });
  console.error(`${mark} ${label} (${((Date.now() - start) / 1000).toFixed(0)}s)`);
  if (!ok && out) console.error(out.replace(/^/gm, "    "));
}

const queue = jobs.filter((j) => !j.row.alone);
await Promise.all(Array.from({ length: JOBS }, async () => {
  while (queue.length > 0) await run(queue.shift()!);
}));
for (const j of jobs.filter((j) => j.row.alone)) await run(j);
if (root !== REPO) rmSync(root, { recursive: true });
if (jobs.length === 0 && orphans.length === 0) console.error("· nothing to check");
process.exit(failed ? 1 : 0);
