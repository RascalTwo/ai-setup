#!/usr/bin/env node
// Check overlays against docs/overlays.md: identity (overlay.json), README, the overlay's own poster, and
// every skill's manifest, requires and poster (the same checks as `check-posters.ts --overlays`).
//
//   node scripts/check-overlays.ts                  every overlay in ~/.agents/overlays.json
//   node scripts/check-overlays.ts --overlay <dir>  just this one (repeatable)
//   node scripts/check-overlays.ts --in <repo>      the overlays in a git repo: those listed in overlays.json under it,
//                                                   plus any folder in it with an overlay.json (what an overlay repo's pre-commit runs)
//
// Exit 1 on any problem. No overlays to check is a pass.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { REPO, owned } from "./manifest.ts";
import { checkRoot, overlayRoots, structureProblems } from "./posters.ts";

const git = (dir: string, ...args: string[]) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** What is wrong with one overlay folder, as lines; `known` is every skill a `requires` may name. */
function overlayProblems(dir: string, known: ReturnType<typeof owned>, sources: Map<string, string[]>): string[] {
  const out: string[] = [];
  const name = basename(dir);
  const bad = (msg: string) => out.push(`✗ ${msg}`);

  const idPath = join(dir, "overlay.json");
  if (!existsSync(idPath)) bad("overlay.json is missing (name, description, audience, repo)");
  else {
    let id: Record<string, unknown> | undefined;
    try { id = JSON.parse(readFileSync(idPath, "utf8")); } catch (e) { bad(`overlay.json does not parse: ${(e as Error).message}`); }
    if (id && (typeof id !== "object" || id === null || Array.isArray(id))) { bad("overlay.json must be an object"); id = undefined; }
    if (id) {
      if (id.name !== name) bad(`overlay.json name is ${JSON.stringify(id.name)}; it must match the folder name, ${name}`);
      if (!nonEmpty(id.description)) bad("overlay.json has no description");
      if (!nonEmpty(id.audience)) bad("overlay.json has no audience (who may read it)");
      // repo is optional only while the overlay is not committed anywhere: a git repo with a remote is committed somewhere.
      const remotes = git(dir, "remote").stdout.trim();
      if (!nonEmpty(id.repo) && remotes) bad("overlay.json has no repo, and this folder is in a git repo with a remote");
    }
  }

  if (!existsSync(join(dir, "README.md"))) bad("README.md is missing (what it is for, who may read it, why it is separate)");

  const poster = join(dir, "viz-pages", `overlay-${name}`, "index.html");
  if (!existsSync(poster)) bad(`overlay poster is missing: viz-pages/overlay-${name}/index.html`);
  else for (const msg of structureProblems(readFileSync(poster, "utf8"), name)) bad(`overlay poster ${msg}`);

  // A skill name lives in one source only: install.ts links the core, then each overlay, and a later one silently replaces an earlier.
  for (const o of owned(dir)) {
    const elsewhere = (sources.get(o.name) ?? []).filter((r) => r !== resolve(dir));
    if (elsewhere.length) bad(`${o.name} — the same skill name is also in ${elsewhere.join(", ")}; skill names must be unique`);
  }

  // Skills: manifest, requires, poster. checkRoot words them `  ✗ <skill> — <problem>`.
  out.push(...checkRoot(dir, { core: false, known, live: new Set() }).problems.map((l) => l.trim()));
  return out;
}

/** The overlay folders of a git repo: listed in overlays.json under it, or holding an overlay.json. */
function overlaysIn(repo: string): string[] {
  const top = resolve(git(repo, "rev-parse", "--show-toplevel").stdout.trim() || repo);
  const inside = (d: string) => !relative(top, d).startsWith("..");
  const marked = git(top, "ls-files", "--cached", "--others", "--exclude-standard", "--", "overlay.json", "*/overlay.json").stdout.split("\n").filter(Boolean).map((f) => join(top, dirname(f)));
  return [...new Set([...overlayRoots().map((d) => resolve(d)).filter(inside), ...marked])];
}

function main(argv: string[]): number {
  const flag = (f: string) => argv.flatMap((a, i) => (a === f && argv[i + 1] ? [resolve(argv[i + 1])] : []));
  const dirs = argv.includes("--overlay") || argv.includes("--in")
    ? [...flag("--overlay"), ...flag("--in").flatMap(overlaysIn)]
    : overlayRoots();
  if (dirs.length === 0) { console.log("no overlays to check"); return 0; }
  // A folder being checked stands in for the listed overlay of the same name (another checkout of it, e.g. a worktree).
  const checked = new Set(dirs.map((d) => basename(d)));
  const listed = overlayRoots().filter((r) => !checked.has(basename(r)) || dirs.some((d) => resolve(d) === resolve(r)));
  const roots = [...new Set([REPO, ...listed, ...dirs].map((r) => resolve(r)))];
  const known = roots.flatMap((r) => owned(r));
  const sources = new Map<string, string[]>();
  for (const r of roots) for (const o of owned(r)) sources.set(o.name, [...(sources.get(o.name) ?? []), r]);
  let failed = false;
  for (const dir of dirs) {
    const problems = overlayProblems(dir, known, sources);
    console.log(problems.length ? `overlay ${basename(dir)} (${dir})` : `✓ overlay ${basename(dir)}`);
    for (const p of problems) console.log(`  ${p}`);
    failed ||= problems.length > 0;
  }
  return failed ? 1 : 0;
}

process.exit(main(process.argv.slice(2)));
