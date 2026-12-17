// node --test tools/agent-run/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACEHOLDER_MARK } from "./pr-link.mjs";
import { localRefs, nextBody, rewrite } from "./pr-publish.mjs";

test("localRefs finds ./ images and links, Markdown and HTML, once each, in order", () => {
  const md = '![hero](./hero.gif)\n<img src="./demo/a.png"> [x](./demo/a.png) ![again](./hero.gif) ![web](https://x/y.png) [rel](docs/z.md)';
  assert.deepEqual(localRefs(md), ["./hero.gif", "./demo/a.png"]);
});

test("rewrite swaps exact references only", () => {
  const md = '![h](./hero.gif) ![h2](./hero.gif.bak) <img src="./hero.gif">';
  assert.equal(rewrite(md, { "./hero.gif": "https://u/1" }), '![h](https://u/1) ![h2](./hero.gif.bak) <img src="https://u/1">');
});

test("nextBody fills the placeholder from the bundle, else keeps the person's text", () => {
  const urls = { "./hero.gif": "https://u/1" };
  assert.equal(nextBody(`${PLACEHOLDER_MARK}\nlater`, "Closes #7.\n![h](./hero.gif)", urls), "Closes #7.\n![h](https://u/1)");
  assert.equal(nextBody("My own words ![h](./hero.gif)", "ignored", urls), "My own words ![h](https://u/1)");
  assert.equal(nextBody("Edited, image removed", "ignored", urls), "Edited, image removed");
});
