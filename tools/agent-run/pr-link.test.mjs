// node --test tools/agent-run/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_URL, PLACEHOLDER_MARK, prLink } from "./pr-link.mjs";

const compare = "https://github.com/o/r/compare/main...agent-run/7";
const bundle = (title, body) => {
  const d = mkdtempSync(path.join(tmpdir(), "pr-link-"));
  writeFileSync(path.join(d, "title.txt"), `${title}\n`);
  writeFileSync(path.join(d, "body.md"), body);
  return d;
};

test("a short body rides in the link, title trimmed, both encoded", () => {
  const u = new URL(prLink(bundle("Fix the footer & links", "Closes #7.\n\n![hero](./hero.gif)\n"), compare));
  assert.equal(u.origin + u.pathname, compare);
  assert.equal(u.searchParams.get("expand"), "1");
  assert.equal(u.searchParams.get("title"), "Fix the footer & links");
  assert.equal(u.searchParams.get("body"), "Closes #7.\n\n![hero](./hero.gif)\n");
});

test("a body too long for a URL becomes the marked placeholder, and the link stays short", () => {
  const link = prLink(bundle("Big change", "é".repeat(4000)), compare);
  assert.ok(link.length <= MAX_URL);
  assert.ok(new URL(link).searchParams.get("body").startsWith(PLACEHOLDER_MARK));
});

test("a body right at the limit still rides in full", () => {
  const head = `${compare}?expand=1&title=t&body=`;
  const body = "a".repeat(MAX_URL - head.length);
  assert.equal(new URL(prLink(bundle("t", body), compare)).searchParams.get("body"), body);
});

test("the link has no raw ( ) so it survives inside a Markdown link", () => {
  const link = prLink(bundle("Fix (it)!", "Closes #7.\n\n![hero](./hero.gif) it's *done*"), compare);
  assert.ok(!/[()!'*]/u.test(link.slice(compare.length)), link);
  assert.equal(new URL(link).searchParams.get("body"), "Closes #7.\n\n![hero](./hero.gif) it's *done*");
  assert.equal(new URL(link).searchParams.get("title"), "Fix (it)!");
});
