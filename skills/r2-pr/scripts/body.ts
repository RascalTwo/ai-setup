#!/usr/bin/env node
// body.ts — the mechanical parts of an r2-pr body. The words are the agent's; this only moves them.
//
//   node body.ts preview  <pr.md> <owner/repo> [--github] [--review <url>]   → pr.html beside it, opened
//                         (rendered on this machine by marked; --github sends the draft to GitHub's
//                          renderer instead, for an exact render; --review adds a local-only panel
//                          linking to the hunk review, never part of the body)
//   node body.ts finalize <pr.md> hero=<url> [pics=<json>]   → the body to post, on stdout
//                         (a draft with a hero line needs hero=)
//   node body.ts sync     <final.md> <owner/repo> <number>  → replace only r2-pr's marked sections on the PR,
//                         and name each part outside them that differs between final.md and the PR
//
// A draft names its hero GIF by local path, on its own line:  r2-pr:hero <path>
// and each demo picture (demo.ts writes them) inside an <img src="r2-pr:pic:<path>">; pics=<json> maps
// each path to its uploaded URL. --github previews show those pictures broken: GitHub strips the scheme.
// Sections r2-pr owns sit between  <!-- r2-pr:<name> -->  and  <!-- /r2-pr:<name> -->.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const [cmd, ...args] = process.argv.slice(2);
const home = (p: string) => p.replace(/^~(?=\/)/, os.homedir());
const MEDIA = /^r2-pr:(hero) (.+)$/gm;
const PIC = /r2-pr:pic:([^"]+)/g;
const SECTION = /<!-- r2-pr:([\w-]+) -->[\s\S]*?<!-- \/r2-pr:\1 -->/g;
const gh = (argv: string[], input?: string) => {
  const p = spawnSync("gh", argv, { input, encoding: "utf8", maxBuffer: 1 << 28 });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error(`gh ${argv[0]} ${argv[1] ?? ""}: ${p.stderr.trim()}`);
  return p.stdout;
};

// Only a local preview needs marked, so finalize and sync run without node_modules.
async function localMarkdown(text: string) {
  const { marked } = await import("marked").catch(() => {
    throw new Error(`marked is missing: run \`npm install\` in ${import.meta.dirname}/.. (or preview with --github)`);
  });
  return marked.parse(text, { gfm: true }) as string;
}

// GitHub-only markup a local render lacks: alert boxes and #123 references (outside code and links).
const ALERT = /<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/g;
function githubisms(html: string, repo: string) {
  let out = "", depth = 0;
  for (const part of html.split(/(<\/?(?:pre|code|a)\b[^>]*>)/)) {
    if (/^<(pre|code|a)\b/.test(part)) depth++;
    else if (/^<\/(pre|code|a)>/.test(part)) depth--;
    else if (!depth) { out += part.replace(/(^|[\s(])#(\d+)\b/g, `$1<a href="https://github.com/${repo}/issues/$2">#$2</a>`); continue; }
    out += part;
  }
  // An alert is a blockquote whose first line is [!TYPE]; GitHub renders it as a titled box.
  return out.replace(ALERT, (_, t) => `<blockquote class="markdown-alert markdown-alert-${t.toLowerCase()}"><p class="markdown-alert-title">${t[0]}${t.slice(1).toLowerCase()}</p><p>`);
}

if (cmd === "preview") {
  const [file, repo] = args;
  const exact = args.includes("--github");
  const review = args.includes("--review") ? (args[args.indexOf("--review") + 1] ?? "") : "";
  const md = readFileSync(file, "utf8");
  // Media become markers the renderer passes through, then local players after rendering.
  const media: [string, string][] = [];
  const marked = md.replace(MEDIA, (_, kind, p) => `R2PRMEDIA${media.push([kind, home(p.trim())]) - 1}`);
  const rendered = exact
    ? gh(["api", "markdown", "-f", "mode=gfm", "-f", `context=${repo}`, "-F", "text=@-"], marked)
    : githubisms(await localMarkdown(marked), repo);
  const html = rendered.replace(PIC, (_, p) => `file://${p}`).replace(/R2PRMEDIA(\d+)/g, (_, i) => {
      const [kind, p] = media[+i];
      if (!existsSync(p)) return `<p><b>missing ${kind}: ${p}</b></p>`;
      return `<img src="file://${p}" style="max-width:100%">`;
    });
  const out = file.replace(/\.md$/, "") + ".html";
  // The page fetches three open-source libraries (stylesheet, highlighter, mermaid); none of the draft leaves this machine.
  writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>PR preview</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/github-markdown-css@5/github-markdown-dark.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/styles/github-dark.min.css">
<style>.local-only{box-sizing:border-box;max-width:1012px;margin:24px auto 0;padding:12px 16px;border:2px dashed #d29922;border-radius:8px;background:#1c1608;color:#e3b341;font:14px/1.5 system-ui}.local-only a{color:#58a6ff;font-weight:600}.local-only small{display:block;color:#9e8a4d}body{background:#0d1117;margin:0}.markdown-body{box-sizing:border-box;max-width:1012px;margin:0 auto;padding:32px}.markdown-body pre code.hljs{padding:0;background:none}</style>
${review ? `<aside class="local-only">Only you see this panel. It is not in the PR. <a href="${review.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">Review the change in your hunk review, commit by commit in story order</a><small>Opens on this machine only. What you read below is the markdown that goes to GitHub.</small></aside>` : ""}
<article class="markdown-body">${html}</article>
<script type="module">
  // github.com colours code and draws mermaid blocks; do the same here (GitHub's renderer output is already coloured).
  const blocks = [...document.querySelectorAll('[lang="mermaid"], .highlight-source-mermaid, code.language-mermaid')];
  if (blocks.length) {
    const { default: mermaid } = await import("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs");
    mermaid.initialize({ startOnLoad: false, theme: "dark" });
    for (const [i, b] of blocks.entries()) (b.closest("pre") ?? b).outerHTML = (await mermaid.render("m" + i, b.textContent)).svg;
  }
  const code = document.querySelectorAll('pre code[class*="language-"]');
  if (code.length) {
    const { default: hljs } = await import("https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.9.0/build/es/highlight.min.js");
    code.forEach((c) => hljs.highlightElement(c));
  }
</script>`);
  spawnSync("open", [out]);
  console.log(out);
} else if (cmd === "finalize") {
  const [file, ...pairs] = args;
  const urls = Object.fromEntries(pairs.map((p) => p.split(/=(.*)/s).slice(0, 2)));
  const pics = urls.pics ? JSON.parse(readFileSync(home(urls.pics), "utf8")) : {};
  const body = readFileSync(file, "utf8").replace(PIC, (_, p) => {
    if (!pics[p]) throw new Error(`no URL for ${p} in pics=<json>`);
    return pics[p];
  }).replace(MEDIA, (_, kind) => {
    if (!urls[kind]) throw new Error(`no ${kind}=<url> given`);
    // The GIF is made 960 px wide; GitHub plays it inline (unless the reader turned autoplay off).
    return `<img width="960" alt="What this PR does, drawn" src="${urls.hero}" />`;
  });
  process.stdout.write(body);
} else if (cmd === "sync") {
  const [file, repo, number] = args;
  const fresh = new Map([...readFileSync(file, "utf8").matchAll(SECTION)].map((m) => [m[1], m[0]]));
  const live = JSON.parse(gh(["pr", "view", number, "-R", repo, "--json", "body"])).body as string;
  // Text outside the marked sections is never synced: name each part that differs so it isn't silently left stale.
  const parts = (text: string) => new Map(text.replace(SECTION, (_, n) => `<!-- r2-pr:${n} -->`).replace(/\r\n/g, "\n").split(/^(?=## )/m)
    .map((p) => [p.startsWith("## ") ? p.split("\n")[0] : "(above the first heading)", p.trim()] as const));
  const mine = parts(readFileSync(file, "utf8")), theirs = parts(live);
  const unsynced = [...new Set([...mine.keys(), ...theirs.keys()])].filter((k) => mine.get(k) !== theirs.get(k));
  if (unsynced.length) console.log(`not synced, outside the marked sections: ${unsynced.join(", ")}. To post these, check the PR body's edit history first (someone else may have written them), then gh pr edit --body-file with the whole body.`);
  const found = new Set<string>();
  const body = live.replace(SECTION, (whole, name) => {
    const next = fresh.get(name);
    if (next === undefined) return whole;
    found.add(name);
    return next;
  });
  const missing = [...fresh.keys()].filter((n) => !found.has(n));
  if (missing.length) throw new Error(`the PR body has no r2-pr:${missing.join(", r2-pr:")} section; add the markers once by hand, then sync`);
  if (body === live) { console.log("unchanged"); process.exit(0); }
  const tmp = path.join(os.tmpdir(), `r2-pr-${number}.md`);
  writeFileSync(tmp, body);
  gh(["pr", "edit", number, "-R", repo, "--body-file", tmp]);
  console.log(`synced ${[...found].join(", ")} on ${repo}#${number}`);
} else {
  console.error("usage: body.ts preview <pr.md> <owner/repo> [--github] [--review <url>] | finalize <pr.md> hero=<url> [pics=<json>] | sync <final.md> <owner/repo> <number>");
  process.exit(1);
}
