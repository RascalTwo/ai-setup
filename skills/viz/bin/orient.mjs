#!/usr/bin/env node
// One-call map of the viz skill: doc sections with line ranges, bin, kit, dependencies, state.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const list = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith("."))
        .map((e) => e.name + (e.isDirectory() ? "/" : ""))
        .sort()
    : [];

console.log(`viz skill root: ${root}`);

const docs = ["SKILL.md", ...list(join(root, "reference")).filter((f) => f.endsWith(".md")).map((f) => `reference/${f}`)];
for (const doc of docs) {
  const lines = readFileSync(join(root, doc), "utf8").replace(/\n$/, "").split("\n");
  const heads = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) heads.push([i + 1, line.slice(3)]);
  });
  console.log(`\n${doc} (${lines.length} lines)`);
  heads.forEach(([start, title], n) => console.log(`  ${start},${(heads[n + 1]?.[0] ?? lines.length + 1) - 1}p  ${title}`));
}

console.log(`\nbin/: ${list(join(root, "bin")).join("  ")}`);
console.log("\nkit/:");
for (const entry of list(join(root, "kit"))) {
  const inside = entry.endsWith("/") && entry !== "node_modules/" ? `  ${list(join(root, "kit", entry)).join("  ")}` : "";
  console.log(`  ${entry}${inside}`);
}

const manifest = join(root, "package.json");
if (existsSync(manifest)) {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync(manifest, "utf8"));
  const deps = Object.keys({ ...dependencies, ...devDependencies }).map((name) =>
    existsSync(join(root, "node_modules", name)) ? name : `${name} (not in node_modules)`,
  );
  console.log(`\ndependencies: ${deps.join(", ")}`);
}

const state = join(homedir(), ".agents/state/viz");
const recent = list(state)
  .map((name) => [lstatSync(join(state, name)).mtimeMs, name])
  .sort((a, b) => b[0] - a[0]);
console.log(`\nstate: ${state} (${recent.length} entries, newest first)`);
for (const [, name] of recent.slice(0, 10)) console.log(`  ${name}`);
