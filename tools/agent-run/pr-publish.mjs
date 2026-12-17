// pr-publish.mjs: publish a run's PR bundle (see README, "The PR bundle") onto an open PR.
//
//   node pr-publish.mjs <bundle dir> <owner/repo> <pr number>
//
// 1. The images body.md shows by relative path (./hero.gif) are hosted by GitHub: published as one Markdown artifact,
//    `images`, with --attach, which stores each as a user-attachments URL (the only upload a workflow token can make).
// 2. The PR's description: the bundle's body.md replaces pr-link.mjs's placeholder (a body too long for the link);
//    otherwise the person's own text stays. Either way its ./ image references become the hosted URLs.
// 3. Each artifacts/NN-<slug>.md|.html becomes the PR artifact <slug>, in NN order: Markdown with its ./ images
//    attached, HTML as it is (self-contained by contract).
// Needs `gh` with the github/gh-pr-artifact extension, and a token with contents and pull-requests write.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PLACEHOLDER_MARK } from "./pr-link.mjs";

// The ./ paths a Markdown text shows as images or links to (![..](./x), src="./x"), without duplicates, in order.
export function localRefs(md) {
  const refs = [...md.matchAll(/\]\((\.\/[^)\s]+)\)|src="(\.\/[^"]+)"/gu)].map((m) => m[1] ?? m[2]);
  return [...new Set(refs)];
}

// Swaps each ./ reference for its URL (exact path matches only).
export function rewrite(md, urls) {
  let out = md;
  for (const [ref, url] of Object.entries(urls)) out = out.split(`(${ref})`).join(`(${url})`).split(`src="${ref}"`).join(`src="${url}"`);
  return out;
}

// The description to set: the bundle's body when the PR still carries the placeholder, else the PR's own; then hosted URLs.
export function nextBody(current, bundleBody, urls) {
  return rewrite(current.includes(PLACEHOLDER_MARK) ? bundleBody : current, urls);
}

const gh = (args, opts = {}) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });

function publish(repo, pr, file, name, cwd) {
  const refs = file.endsWith(".md") ? localRefs(readFileSync(path.join(cwd, file), "utf8")).filter((r) => existsSync(path.join(cwd, r))) : [];
  gh(["pr-artifact", "publish", String(pr), `${file}#${name}`, "--repo", repo, ...refs.flatMap((r) => ["--attach", r])], { cwd });
}

function storedBody(repo, pr, name) {
  const all = JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}/artifacts`, "--paginate"]));
  return all.find((a) => a.name === name)?.body ?? "";
}

function main(bundle, repo, pr) {
  const body = readFileSync(path.join(bundle, "body.md"), "utf8");
  const current = JSON.parse(gh(["api", `repos/${repo}/pulls/${pr}`])).body ?? "";
  // 1. host the images: one line per image, so the stored body hands the URLs back in the same order.
  const refs = [...new Set([...localRefs(body), ...localRefs(current)])].filter((r) => existsSync(path.join(bundle, r)));
  const urls = {};
  if (refs.length) {
    writeFileSync(path.join(bundle, ".images.md"), refs.map((r) => `![](${r})`).join("\n\n") + "\n");
    publish(repo, pr, ".images.md", "images", bundle);
    const hosted = [...storedBody(repo, pr, "images").matchAll(/!\[\]\((https:[^)]+)\)/gu)].map((m) => m[1]);
    if (hosted.length !== refs.length) throw new Error(`hosted ${hosted.length} of ${refs.length} images; the stored body didn't line up`);
    refs.forEach((r, i) => (urls[r] = hosted[i]));
  }
  // 2. the description
  const next = nextBody(current, body, urls);
  if (next !== current) {
    const f = path.join(mkdtempSync(path.join(tmpdir(), "pr-body-")), "body.md");
    writeFileSync(f, next);
    gh(["api", "-X", "PATCH", `repos/${repo}/pulls/${pr}`, "-F", `body=@${f}`]);
    console.log(`description: ${current.includes(PLACEHOLDER_MARK) ? "filled from the bundle" : "kept"}, ${Object.keys(urls).length} image(s) hosted`);
  }
  // 3. the artifacts
  const dir = path.join(bundle, "artifacts");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+-[\w.-]+\.(md|html)$/u.test(f)).sort() : [];
  for (const f of files) {
    const name = f.replace(/^\d+-/u, "").replace(/\.(md|html)$/u, "");
    publish(repo, pr, f, name, dir);
    console.log(`artifact: ${name}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [bundle, repo, pr] = process.argv.slice(2);
  if (!bundle || !repo || !/^\d+$/u.test(pr ?? "")) {
    console.error("usage: node pr-publish.mjs <bundle dir> <owner/repo> <pr number>");
    process.exit(2);
  }
  main(bundle, repo, pr);
}
