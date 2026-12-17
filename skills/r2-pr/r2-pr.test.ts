// r2-pr's demo pictures: demo.ts finds a branch's live demo and prints its table; body.ts finalize swaps the pictures for URLs.
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, expect, test } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const SCRIPTS = path.join(import.meta.dirname, "scripts");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" width="20" height="10"><rect width="20" height="10" fill="#e34948"/></svg>';
let tmp = "", repo = "", viz = "";
const sh = (args: string[], cwd = repo, env: Record<string, string> = {}) => {
  const p = spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { code: p.status, out: p.stdout, err: p.stderr };
};
const git = (...a: string[]) => sh(["git", "-c", "commit.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@t", ...a]).out.trim();
const commit = (f: string) => { writeFileSync(path.join(repo, f), f); git("add", "."); git("commit", "-qm", f); return git("rev-parse", "--short", "HEAD"); };
const demo = (name: string, walk: object, mtime = Date.now() / 1000) => {
  const dir = path.join(viz, name);
  mkdirSync(path.join(dir, "story"), { recursive: true });
  writeFileSync(path.join(dir, "story/b.png"), PNG);
  writeFileSync(path.join(dir, "story/a.svg"), SVG);
  writeFileSync(path.join(dir, "walk.json"), JSON.stringify(walk));
  sh(["touch", "-t", new Date(mtime * 1000).toISOString().replace(/\D/g, "").slice(0, 12), path.join(dir, "walk.json")]);
};
const walk = (commit: string, extra: object = {}) => ({
  mode: "live",
  change: { repo: "acme/shop", commit, subject: "Branch agent/fix" },
  personas: [{ id: "P1", who: "A shopper | signed in" }],
  changes: [{ id: "C1", persona: "P1", title: "A failed save says so", problem: "p", before: { line: 'Said "Saved" anyway', pic: "story/b.png" }, after: { line: "Says it failed", pic: "story/a.svg" }, why: "w" }],
  ...extra,
});
const find = (branch = "agent/fix") =>
  sh([process.execPath, path.join(SCRIPTS, "demo.ts"), "acme/shop", repo, "main", "HEAD", branch, "--out", path.join(tmp, "pics")], tmp, { R2PR_VIZ_ROOT: viz });

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "r2-pr-test-"));
  repo = path.join(tmp, "repo");
  viz = path.join(tmp, "viz");
  mkdirSync(repo); mkdirSync(viz);
  // GIVEN main with one commit and a branch with one more
  git("init", "-q", "-b", "main");
  commit("base.txt");
  git("checkout", "-qb", "agent/fix");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

test("a live demo whose commit is on the branch becomes a before/after table with PNG pictures", () => {
  // GIVEN a demo made at the branch's commit
  demo("demo-a", walk(commit("fix.txt")));
  // WHEN r2-pr looks for the branch's demo
  const r = find();
  // THEN the section carries one row: title and persona, both captions, both pictures as PNG
  expect(r.code).toBe(0);
  expect(r.out).toContain("<!-- r2-pr:demo -->");
  expect(r.out).toContain("| **A failed save says so**<br>for A shopper &#124; signed in |");
  expect(r.out).toContain("Said &quot;Saved&quot; anyway");
  expect(r.out.match(/src="r2-pr:pic:[^"]+\.png"/g)).toHaveLength(2);
  expect(existsSync(path.join(tmp, "pics/C1-after.png"))).toBe(true);
  expect(readFileSync(path.join(tmp, "pics/C1-after.png")).subarray(1, 4).toString()).toBe("PNG"); // the SVG became a real PNG
  expect(r.err).toContain("demo demo-a: commit");
});

test.each(["jpg", "jpeg", "webp", "gif"])("a .%s picture is copied into the table as a picture, not dropped as a clip", (ext) => {
  // GIVEN a demo whose before picture is a raster file other than PNG
  demo("demo-a", walk(commit("fix.txt"), { changes: [{ ...walk("x").changes[0], before: { line: "Old", pic: `story/b.${ext}` } }] }));
  writeFileSync(path.join(viz, `demo-a/story/b.${ext}`), "raster-bytes");
  // WHEN r2-pr builds the table
  const r = find();
  // THEN both cells carry a picture, and the before file keeps its own extension and bytes
  expect(r.out.match(/<img /g)).toHaveLength(2);
  expect(r.out).toContain(`r2-pr:pic:${path.join(tmp, `pics/C1-before.${ext}`)}`);
  expect(readFileSync(path.join(tmp, `pics/C1-before.${ext}`), "utf8")).toBe("raster-bytes");
});

test("a clip (.webm) stays a caption with no picture", () => {
  // GIVEN a demo whose before side is a video clip
  demo("demo-a", walk(commit("fix.txt"), { changes: [{ ...walk("x").changes[0], before: { line: "Old", pic: "story/b.webm" } }] }));
  writeFileSync(path.join(viz, "demo-a/story/b.webm"), "clip");
  // WHEN r2-pr builds the table
  const r = find();
  // THEN only the after cell has a picture
  expect(r.out.match(/<img /g)).toHaveLength(1);
});

test("no demo for the branch gives empty output and exit 0", () => {
  // GIVEN demos for another repo, a promised demo, and one whose commit is not on this branch
  commit("fix.txt");
  demo("other-repo", { ...walk(git("rev-parse", "--short", "HEAD")), change: { repo: "acme/other", commit: git("rev-parse", "--short", "HEAD"), subject: "x" } });
  demo("promised", { ...walk("promised"), mode: "promised" });
  demo("elsewhere", walk("deadbee", { change: { repo: "acme/shop", commit: "deadbee", subject: "Branch somewhere/else" } }));
  // WHEN r2-pr looks
  const r = find();
  // THEN nothing is printed and nothing fails
  expect(r.code).toBe(0);
  expect(r.out).toBe("");
});

test("a rebuilt branch still finds its demo: same tree, new commit ids", () => {
  // GIVEN a demo made at one commit, then the branch squashed into a different commit with the same tree
  demo("demo-a", walk(commit("fix.txt")));
  git("reset", "-q", "--soft", "main"); git("commit", "-qm", "squashed");
  // WHEN r2-pr looks
  const r = find("agent/renamed");
  // THEN the demo is found by its tree
  expect(r.out).toContain("<!-- r2-pr:demo -->");
  expect(r.err).toContain("branch's tree");
});

test("a demo of uncommitted work is found by its subject naming the branch, and the newest demo wins", () => {
  // GIVEN two demos naming the branch, the second newer
  commit("fix.txt");
  demo("old", walk("uncommitted", { changes: walk("x").changes.map((c) => ({ ...c, title: "Old title" })) }), 1_700_000_000);
  demo("new", walk("uncommitted", { changes: walk("x").changes.map((c) => ({ ...c, title: "New title" })) }), 1_800_000_000);
  // WHEN r2-pr looks
  const r = find();
  // THEN the newer one is used
  expect(r.out).toContain("New title");
  expect(r.out).not.toContain("Old title");
});

test("finalize swaps each picture for its uploaded URL, and fails loudly on a missing one", () => {
  // GIVEN a draft holding the demo section
  demo("demo-a", walk(commit("fix.txt")));
  const section = find().out;
  writeFileSync(path.join(tmp, "pr.md"), `# draft\n\n${section}`);
  const paths = [...section.matchAll(/r2-pr:pic:([^"]+)/g)].map((m) => m[1]);
  // WHEN finalized without the URLs
  const bad = sh([process.execPath, path.join(SCRIPTS, "body.ts"), "finalize", path.join(tmp, "pr.md")]);
  // THEN it names the picture it has no URL for
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("no URL for");
  // WHEN finalized with a path-to-URL map
  writeFileSync(path.join(tmp, "pics.json"), JSON.stringify(Object.fromEntries(paths.map((p, i) => [p, `https://github.com/user-attachments/assets/u${i}`]))));
  const ok = sh([process.execPath, path.join(SCRIPTS, "body.ts"), "finalize", path.join(tmp, "pr.md"), `pics=${path.join(tmp, "pics.json")}`]);
  // THEN both pictures carry their URL and no marker is left
  expect(ok.out).toContain('src="https://github.com/user-attachments/assets/u0"');
  expect(ok.out).toContain('src="https://github.com/user-attachments/assets/u1"');
  expect(ok.out).not.toContain("r2-pr:pic:");
});

test("finalize embeds the hero GIF at its width, and fails loudly without its URL", () => {
  // GIVEN a draft with a hero line
  writeFileSync(path.join(tmp, "pr.md"), "# draft\n\nr2-pr:hero ~/pr-1.hero.gif\n");
  const finalize = (...urls: string[]) => sh([process.execPath, path.join(SCRIPTS, "body.ts"), "finalize", path.join(tmp, "pr.md"), ...urls]);
  // WHEN finalized with its URL, THEN the GIF is embedded at the width it was made
  const ok = finalize("hero=https://github.com/user-attachments/assets/h");
  expect(ok.code).toBe(0);
  expect(ok.out).toContain('<img width="960" alt="What this PR does, drawn" src="https://github.com/user-attachments/assets/h" />');
  // WHEN finalized without it, THEN it fails and says so
  const bad = finalize();
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("no hero=<url> given");
});

test("sync replaces the marked sections and names the written ones it left different", () => {
  // GIVEN a PR whose body (fake gh) has a stale hero and an Evidence section the local body has since changed
  const bin = path.join(tmp, "bin");
  mkdirSync(bin);
  const live = "Closes #1.\n\n<!-- r2-pr:hero -->old<!-- /r2-pr:hero -->\n\n## Evidence\n\nold numbers\n\n## How to review\n\nsame\n";
  writeFileSync(path.join(tmp, "live.json"), JSON.stringify({ body: live }));
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\nif [ "$2" = view ]; then cat "${tmp}/live.json"; else cp "$7" "${tmp}/posted.md"; fi\n`, { mode: 0o755 });
  writeFileSync(path.join(tmp, "final.md"), live.replace(">old<", ">new<").replace("old numbers", "new numbers"));
  // WHEN it syncs
  const r = sh([process.execPath, path.join(SCRIPTS, "body.ts"), "sync", path.join(tmp, "final.md"), "o/r", "7"], tmp, { PATH: `${bin}:${process.env.PATH}` });
  // THEN only the hero is posted, and the Evidence section is named as not synced
  expect(r.code, r.err).toBe(0);
  expect(readFileSync(path.join(tmp, "posted.md"), "utf8")).toBe(live.replace(">old<", ">new<"));
  expect(r.out).toMatch(/not synced, outside the marked sections: ## Evidence\./);
  expect(r.out).not.toMatch(/How to review|above the first heading/);
});
