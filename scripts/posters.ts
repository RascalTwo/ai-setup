// The poster checks check-posters.ts and check-overlays.ts share: the structure every poster needs
// (poster-standard's five beats), and the whole check of one repo's skills and tools.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { owned, requiresProblems, type Owned } from "./manifest.ts";
import { strip, isStale, ownsStrip } from "./install-strip.ts";

export const BEATS = ["why", "using", "limits", "where", "how"] as const;

// Posters for skills this repo documents but does not own (no skills/<name>/ here).
const EXTERNAL = new Set(["anidoodle"]);

/** What is wrong with a poster's structure, whoever it is about: beats, a visual, a written scaffold. `name` is its subject. */
export function structureProblems(html: string, name: string): string[] {
  const out: string[] = [];
  // Only an ATTRIBUTE on a heading tag counts. Matching the bare string anywhere would
  // also catch a poster that *documents* data-beat in prose or a <pre> example — which
  // poster-standard does, at length, and which read as beats out of order.
  const found = [...html.matchAll(/<h[1-6][^>]*\sdata-beat="(\w+)"/g)].map((m) => m[1]);

  const absent = BEATS.filter((b) => !found.includes(b));
  if (absent.length) out.push(`missing beat(s): ${absent.join(", ")}`);

  // order: first appearance of each present beat must follow BEATS
  const firsts = BEATS.filter((b) => found.includes(b)).map((b) => found.indexOf(b));
  if (firsts.some((v, i) => i && v < firsts[i - 1])) out.push("beats out of order");

  // beat 5 must carry a visual, not just prose
  if (found.includes("how") && !/<svg|stepper\(|class="fig"/.test(html)) out.push(`"how" beat has no diagram or stepper`);

  // A scaffold forked from the reference inherits five correctly-ordered beats and
  // therefore passes every structural check while being about the wrong thing entirely.
  // Two cheap tells: it still carries the reference's own prose, and it barely names
  // its own subject.
  if (/The mechanism was there, in pieces|check-posters\.ts<\/div>|scripts\/check-posters/.test(html)) out.push("still carries poster-standard's prose; scaffold not written yet");
  const mentions = (html.match(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")) ?? []).length;
  if (mentions < 3) out.push(`names its own subject only ${mentions}×; is this poster about it?`);
  return out;
}

/** The overlay folders on this machine: the paths in ~/.agents/overlays.json that exist. */
export function overlayRoots(): string[] {
  const p = join(homedir(), ".agents", "overlays.json");
  if (!existsSync(p)) return [];
  const list = (JSON.parse(readFileSync(p, "utf8")) as { overlays?: string[] }).overlays ?? [];
  return list.map((d) => d.replace(/^~(?=\/)/, homedir())).filter((d) => existsSync(d));
}

export type Report = { problems: string[]; needWork: Set<string>; poster: number; missing: number };

function posterFor(viz: string, name: string, kind: string): string | null {
  for (const slug of [`${kind}-${name}`, `skill-${name}`, `tool-${name}`]) {
    const p = join(viz, slug, "index.html");
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * Every skill and tool under `root` against the manifest and poster standards.
 * `core` is this repo (it also keeps the install strips fresh); `known` is every skill a `requires` may name;
 * `live` is what is deployed, when the caller asks.
 */
export function checkRoot(root: string, { core, known, live }: { core: boolean; known: Owned[]; live: Set<string> }): Report {
  const r: Report = { problems: [], needWork: new Set(), poster: 0, missing: 0 };
  const bad = (name: string, msg: string) => { r.needWork.add(name); r.problems.push(`  ✗ ${name} — ${msg}`); };
  const VIZ = join(root, "viz-pages");
  const all = owned(root).sort((a, b) => a.name.localeCompare(b.name));

  // A poster whose subject no longer exists (a rename leaves the old one behind, still
  // published). Only the other direction used to be checked.
  const names = new Set(all.map((o) => o.name));
  for (const d of existsSync(VIZ) ? readdirSync(VIZ) : []) {
    const m = /^(?:skill|tool)-(.+)$/.exec(d);
    if (m && !names.has(m[1]) && !EXTERNAL.has(m[1])) { r.needWork.add(m[1]); r.problems.push(`  ✗ ${d} — orphan poster: no skill or tool named ${m[1]}`); }
  }

  for (const o of all) {
    if (o.noManifest) bad(o.name, "no rascaltwo-ai-setup manifest in its frontmatter");
    for (const msg of requiresProblems(o, core ? all : known)) bad(o.name, msg);
    const p = posterFor(VIZ, o.name, o.kind);
    if (p && live.size && !live.has(p.split("/").slice(-2)[0])) bad(o.name, "poster exists but is not on gh-pages");
    if (!p) { r.missing++; bad(o.name, "no poster"); continue; }
    r.poster++;
    const html = readFileSync(p, "utf8");
    if (core && !o.noManifest && ownsStrip(o, all) && isStale(html, strip(o, all))) bad(o.name, "install strip is stale or missing (node scripts/install-strip.ts)");
    for (const msg of structureProblems(html, o.name)) bad(o.name, msg);

    // beat 4 must agree with what the frontmatter declares
    if (/<h[1-6][^>]*\sdata-beat="where"/.test(html)) {
      const st = String(o.manifest.state) === "true";
      const claims = new RegExp(`agents/state/${o.name}\\b`).test(html);
      if (st && !o.manifest["state-owner"] && !claims) bad(o.name, `declares state but the poster never names ~/.agents/state/${o.name}`);
      if (!st && claims) bad(o.name, "poster claims state the manifest says it does not keep");
    }
  }
  return r;
}
