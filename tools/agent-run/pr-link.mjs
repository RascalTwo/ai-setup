// pr-link.mjs: a "Create PR" link for a run's PR bundle (see README, "The PR bundle").
//
//   node pr-link.mjs <bundle dir> <compare URL>   → the URL on stdout
//
// The link is GitHub's compare page with the title and body filled in (`?expand=1&title=…&body=…`). GitHub answers
// 500 or 414 once the query passes about 7,000 characters (measured 2026-12-16; 6,000 passed), and a signed-in
// browser adds cookies to the same request, so a URL longer than MAX_URL carries a marked placeholder body instead.
// agent-run-pr.yml swaps the placeholder for the bundle's body.md when the PR opens.
import { readFileSync } from "node:fs";
import path from "node:path";

export const MAX_URL = 5500;
export const PLACEHOLDER_MARK = "<!-- agent-run:pr-body -->";

export function prLink(bundle, compare) {
  const title = readFileSync(path.join(bundle, "title.txt"), "utf8").trim();
  const body = readFileSync(path.join(bundle, "body.md"), "utf8");
  // encodeURIComponent leaves ( ) ! ' * alone, and a raw ")" ends the Markdown link the check run shows ([Create PR](…)):
  // a body with ![hero](./hero.gif) cut the link at the image.
  const enc = (t) => encodeURIComponent(t).replace(/[()!'*]/gu, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const url = (b) => `${compare}?expand=1&title=${enc(title)}&body=${enc(b)}`;
  const full = url(body);
  if (full.length <= MAX_URL) return full;
  return url(`${PLACEHOLDER_MARK}\nThe full description is added when this PR opens.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [bundle, compare] = process.argv.slice(2);
  if (!bundle || !compare) {
    console.error("usage: node pr-link.mjs <bundle dir> <compare URL>");
    process.exit(2);
  }
  console.log(prLink(bundle, compare));
}
