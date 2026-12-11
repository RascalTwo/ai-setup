#!/usr/bin/env node
// Check every owned tool and skill against viz-pages/POSTER-STANDARD.md.
//
// The standard is five beats in a fixed order, marked with data-beat rather than by
// heading text — headings are the voice of the page and the checker has no business
// reading them.
import { spawnSync } from "node:child_process";
import { REPO, owned } from "./manifest.ts";
import { checkRoot, overlayRoots } from "./posters.ts";

// Every overlay's skills need posters too, kept in that overlay's own viz-pages/.
// --overlays checks each repo listed in ~/.agents/overlays.json instead of this one.
const roots = process.argv.includes("--overlays") ? overlayRoots() : [REPO];
// A skill may require skills from any of these repos (an overlay's skills lean on core ones).
const known = [REPO, ...overlayRoots()].flatMap((r) => owned(r));

const listOnly = process.argv.includes("--fix-list");

// --deployed: a poster that exists on disk but is not on gh-pages is invisible to readers.
let live = new Set<string>();
if (process.argv.includes("--deployed")) {
  const ls = spawnSync("git", ["-C", REPO, "ls-tree", "--name-only", "origin/gh-pages"], { encoding: "utf8" });
  if (ls.status !== 0) { console.error("--deployed: can't read origin/gh-pages (git fetch origin gh-pages)"); process.exit(2); }
  live = new Set(ls.stdout.split("\n"));
}

const problems: string[] = [], needWork = new Set<string>();
let poster = 0, missing = 0;
for (const root of roots) {
  const r = checkRoot(root, { core: root === REPO, known, live });
  problems.push(...r.problems); r.needWork.forEach((n) => needWork.add(n)); poster += r.poster; missing += r.missing;
}

if (listOnly) { console.log([...needWork].sort().join("\n")); process.exit(0); }

console.log(`${poster} with a poster, ${missing} without.\n`);
if (problems.length) { console.log(problems.join("\n")); console.log(`\n${needWork.size} need work.`); }
else console.log("All posters satisfy the standard.");
process.exit(problems.length ? 1 : 0);
