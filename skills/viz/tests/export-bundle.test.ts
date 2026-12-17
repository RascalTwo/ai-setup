// tests/export-bundle.test.ts — a single-file export carries what a page loads at runtime.
//
// Three things broke a real film's export (pr-viz, PR #1187): a bare relative module src
// ("main.js", no "./") was left pointing at a file that doesn't travel; data the page fetch()es
// had no way in; and a kit module importing another kit module ("/_kit/viz.js") can't resolve
// that from inside a data: URL.

import { expect, test } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { parseJson } from "./json.ts";
import { runSync } from "../lib/proc.ts";

/** The one exported folder's index.html. */
const exportedHtml = (out: string): string => {
  const [name] = readdirSync(out);
  if (name === undefined) throw new Error(`nothing exported to ${out}`);
  return readFileSync(path.join(out, name, "index.html"), "utf8");
};
/** The import map of an exported page. */
const importMap = (html: string): Record<string, string> => {
  const m = /<script type="importmap">(.*?)<\/script>/u.exec(html);
  if (!m) throw new Error("no import map in the page");
  const [, json = ""] = m; // the group is not optional
  return parseJson<{ imports: Record<string, string> }>(json).imports;
};

const SKILL = path.dirname(import.meta.dirname);

test("Given a page with a bare module src, viz:bundle data and a kit film import, when exported, then all of it is inside the one file", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "viz-bundle-"));
  const src = path.join(dir, "page"),
    out = path.join(dir, "out");
  mkdirSync(src, { recursive: true });
  writeFileSync(
    path.join(src, "index.html"),
    `<!doctype html><meta name="viz:posture" content="public">
<meta name="viz:bundle" content="data.json"><div id=x></div><script type="module" src="main.js"></script>`,
  );
  writeFileSync(
    path.join(src, "main.js"),
    `import { film } from "/_kit/film.js"; void film;
document.getElementById("x").textContent = (await (await fetch("data.json")).json()).hello;`,
  );
  writeFileSync(path.join(src, "data.json"), `{"hello":"from the bundle"}`);
  const r = runSync([
    process.execPath,
    path.join(SKILL, "viz.ts"),
    "export",
    src,
    "--out",
    out,
    "--no-og",
  ]);
  expect(r.code, r.stderr).toBe(0);
  const html = exportedHtml(out);

  expect(html).not.toContain('src="main.js"'); // bundled inline
  const gz = /"data\.json":\{"type":"[^"]*","gz":"([^"]+)"/u.exec(html)?.[1] ?? "";
  expect(gunzipSync(Buffer.from(gz, "base64")).toString()).toBe(`{"hello":"from the bundle"}`); // data.json embedded, gzipped
  const map = importMap(html);
  const filmUrl = map["/_kit/film.js"];
  if (filmUrl === undefined) throw new Error("no /_kit/film.js in the import map");
  const filmSrc = Buffer.from(filmUrl.slice(filmUrl.indexOf(",") + 1), "base64").toString();
  expect(filmSrc).not.toContain('"/_kit/viz.js"'); // rewritten to viz.js's own data: URL
  rmSync(dir, { recursive: true, force: true });
}, 60_000);

test("Given a page importing the kit by its alias, when exported, then @viz/kit and @viz/kit/film.js resolve to inlined data: URLs", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "viz-alias-"));
  const src = path.join(dir, "page"),
    out = path.join(dir, "out");
  mkdirSync(src, { recursive: true });
  writeFileSync(
    path.join(src, "index.html"),
    `<!doctype html><meta name="viz:posture" content="public"><div id=x></div><script type="module" src="main.js"></script>`,
  );
  writeFileSync(
    path.join(src, "main.js"),
    `import { $ } from "@viz/kit"; import { film } from "@viz/kit/film.js"; void $; void film;`,
  );
  const r = runSync([
    process.execPath,
    path.join(SKILL, "viz.ts"),
    "export",
    src,
    "--out",
    out,
    "--no-og",
  ]);
  expect(r.code, r.stderr).toBe(0);
  const html = exportedHtml(out);

  const map = importMap(html);
  expect(map["@viz/kit"]).toMatch(/^data:text\/javascript;base64,/u);
  expect(map["@viz/kit/film.js"]).toMatch(/^data:text\/javascript;base64,/u);
  expect(html).toContain('from "@viz/kit"'); // the page's own specifiers are untouched; the map resolves them
  rmSync(dir, { recursive: true, force: true });
}, 60_000);

test("Given a bundled module with </script> inside a string, when exported, then the page's script isn't cut short there", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "viz-close-tag-"));
  const src = path.join(dir, "page"),
    out = path.join(dir, "out");
  mkdirSync(src, { recursive: true });
  writeFileSync(
    path.join(src, "index.html"),
    `<!doctype html><meta name="viz:posture" content="public"><div id=x></div><script type="module" src="./main.js"></script>`,
  );
  writeFileSync(
    path.join(src, "main.js"),
    `document.getElementById("x").textContent = "<b>" + "</script>" + "still here";`,
  );
  const r = runSync([
    process.execPath,
    path.join(SKILL, "viz.ts"),
    "export",
    src,
    "--out",
    out,
    "--no-og",
  ]);
  expect(r.code, r.stderr).toBe(0);
  const html = exportedHtml(out);
  const body = /<script type="module">\n([\s\S]*?)\n<\/script>/u.exec(html)?.[1] ?? "";
  expect(body).toContain("still here"); // the module runs to its end
  expect(body).not.toMatch(/<\/script/iu);
  rmSync(dir, { recursive: true, force: true });
}, 60_000);

test("Given a page import map naming one local file and one URL, when exported, then the local one is bundled and the URL stays the browser's", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "viz-pagemap-"));
  const src = path.join(dir, "page"),
    out = path.join(dir, "out");
  mkdirSync(path.join(src, "vendor"), { recursive: true });
  writeFileSync(
    path.join(src, "index.html"),
    `<!doctype html><meta name="viz:posture" content="public">
<script type="importmap">{"imports":{"lib":"./vendor/lib.js","remote":"https://esm.sh/remote"}}</script>
<div id=x></div><script type="module" src="main.js"></script>`,
  );
  writeFileSync(path.join(src, "vendor", "lib.js"), `export const word = "from the vendored lib";`);
  writeFileSync(
    path.join(src, "main.js"),
    `import { word } from "lib"; import { r } from "remote"; document.getElementById("x").textContent = word + r;`,
  );
  const r = runSync([
    process.execPath,
    path.join(SKILL, "viz.ts"),
    "export",
    src,
    "--out",
    out,
    "--no-og",
  ]);
  expect(r.code, r.stderr).toBe(0);
  const html = exportedHtml(out);
  expect(html).toContain("from the vendored lib"); // swallowed into the bundle
  expect(html).not.toMatch(/from\s*["']lib["']/u); // no bare import left for a file that didn't travel
  expect(html).toMatch(/from\s*["']remote["']/u); // a URL entry is still resolved by the browser
  rmSync(dir, { recursive: true, force: true });
}, 60_000);
