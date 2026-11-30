#!/usr/bin/env node
// wayfinder.ts — the agent's side of wayfinder-viz. <effort> is the folder holding map.md and issues/.
//
//   node wayfinder.ts open <effort>                      make (or refresh) the map page; prints its URL and folder
//   node wayfinder.ts turn <effort> <NN> you|agent|idle|done [what]   stamp whose turn a ticket is, now
//   node wayfinder.ts size <effort> <NN> 20-60m          what a ticket will take (m or h, or one number)
//   node wayfinder.ts eta <effort>                       the ETA as text, for "eta?" in the terminal
//
// Pages are listed in ~/.agents/state/wayfinder-viz/pages.json, effort folder → page folder and URL.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extraTurns, pad, parseSize, readMap } from "../lib/map.ts";
import { setField, stamp } from "../lib/stamp.ts";
import { etaLines } from "../template/eta.ts";
import type { PageConfig } from "../template/contract.ts";

const SKILL = path.resolve(import.meta.dirname, "..");
const HOME = process.env["HOME"] ?? "";
const INDEX = path.join(HOME, ".agents/state/wayfinder-viz/pages.json");
const VIZ = path.join(process.env["VIZ_SKILL_DIR"] ?? path.join(HOME, ".claude/skills/viz"), "viz.ts");
const GRILL = path.join(SKILL, "../grill-me-viz");

const die = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};
type Index = Record<string, { dir: string; url: string }>;
const index = (): Index => (existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, "utf8")) : {});

const [cmd, where, id, ...rest] = process.argv.slice(2);
if (!cmd || !where) die("usage: wayfinder.ts open|turn|size|eta <effort> …");
const effort = path.resolve(where ?? "");
if (!existsSync(path.join(effort, "map.md"))) die(`no map.md in ${effort}`);

const ticketFile = (): string => {
  const dir = path.join(effort, "issues");
  const hit = readdirSync(dir).filter((f) => f.endsWith(".md") && pad(/^\d+/u.exec(f)?.[0] ?? "") === pad(id ?? ""));
  return hit.length === 1 && hit[0] ? path.join(dir, hit[0]) : die(`${hit.length} tickets numbered ${id} in ${dir}`);
};
const edit = (change: (src: string) => string): void => {
  const file = ticketFile();
  writeFileSync(file, change(readFileSync(file, "utf8")));
};

switch (cmd) {
  case "open": {
    const all = index();
    let page = all[effort];
    if (!page || !existsSync(page.dir)) {
      const slug = `wayfinder-${path.basename(effort)}`.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-");
      const p = spawnSync(process.execPath, [VIZ, "create", slug, "--from", path.join(SKILL, "template"), "--json"], { encoding: "utf8" });
      if (p.status !== 0) die(`viz create failed: ${p.stderr}${p.stdout}`);
      const made: { dir: string; url: string } = JSON.parse(p.stdout);
      page = { dir: made.dir, url: made.url };
      all[effort] = page;
      mkdirSync(path.dirname(INDEX), { recursive: true });
      writeFileSync(INDEX, JSON.stringify(all, null, 2));
    }
    // The page's code is the skill's; index.html keeps its uid and questions.html is the agent's.
    for (const f of readdirSync(path.join(SKILL, "template")))
      if (/\.(?:ts|css)$/u.test(f)) copyFileSync(path.join(SKILL, "template", f), path.join(page.dir, f));
    for (const f of ["grill.ts", "grill.css", "grill-expand.js"]) copyFileSync(path.join(GRILL, f), path.join(page.dir, f));
    const cfg: PageConfig = { skillDir: SKILL, effort };
    writeFileSync(path.join(page.dir, "wayfinder.json"), JSON.stringify(cfg, null, 2));
    console.log(`page: ${page.url}\ndir:  ${page.dir}`);
    break;
  }
  case "turn": {
    const [turn, ...what] = rest;
    if (!turn || !["you", "agent", "idle", "done"].includes(turn)) die("turn is you, agent, idle or done");
    // The first stamp keeps what was recovered or seen: a Timeline line replaces those.
    const known = extraTurns(index()[effort]?.dir ?? "")[pad(id ?? "")] ?? [];
    edit((src) => {
      const seeded = /^Timeline:/mu.test(src) ? src : known.reduce((to, e) => stamp(to, e.turn, e.label ?? "", new Date(e.at)), src);
      return stamp(seeded, turn ?? "", what.join(" "));
    });
    break;
  }
  case "size": {
    const size = rest[0] ?? "";
    if (!parseSize(size)) die(`"${size}" is not a size: use 20-60m, 2h or 45m`);
    edit((src) => setField(src, "Size", () => size));
    break;
  }
  case "eta": {
    console.log(etaLines(readMap(effort, extraTurns(index()[effort]?.dir ?? ""))).join("\n"));
    break;
  }
  default:
    die(`unknown command ${cmd}`);
}
