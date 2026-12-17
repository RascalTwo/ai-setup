import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const root = path.join(import.meta.dirname, "..");
const out = execFileSync("node", [path.join(root, "bin/orient.mjs")], { encoding: "utf8" });

test("every printed range starts at its section's heading and ends before the next", () => {
  let doc = "";
  let checked = 0;
  for (const line of out.split("\n")) {
    const file = /^(\S+\.md) \(\d+ lines\)$/u.exec(line);
    if (file) doc = file[1] ?? "";
    const range = /^ {2}(\d+),(\d+)p {2}(.+)$/u.exec(line);
    if (!range) continue;
    const lines = readFileSync(path.join(root, doc), "utf8").split("\n");
    const [start, end, title] = [Number(range[1]), Number(range[2]), range[3]];
    expect(lines[start - 1]).toBe(`## ${title}`);
    expect(lines.slice(start, end).some((l) => l.startsWith("## "))).toBe(false);
    checked++;
  }
  expect(checked).toBeGreaterThan(20);
});
