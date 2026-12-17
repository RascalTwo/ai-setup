// review.test.ts — the promises hunk-review-viz makes, checked against a real git repo:
// marks follow unchanged content through a rewrite, changed content comes back for review,
// flags come back "addressed", and IDs stay put.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommitView, FileView, ReviewConfig } from "./template/contract.ts";
import { approveCommit, blobAt, buildReview, fileAt, hunkFp, pairFormatChanges, parseDiff, readState, setMark, setReply, similarity, unapprove } from "./lib/review.ts";
import { normalizeId, words } from "./lib/words.ts";
import { bytes, countLines, share, size, sizeChange, sum } from "./template/stats.ts";
import { interdiff, newSide } from "./template/interdiff.ts";

let root = "";
let repo = "";
let dir = "";

const sh = (...args: string[]) => {
  const p = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  if (p.status !== 0) throw new Error(p.stderr);
  return p.stdout.trim();
};
const lines = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join("\n") + "\n";
const write = (path: string, text: string) => writeFileSync(join(repo, path), text);
const commit = (msg: string) => {
  sh("add", "-A");
  sh("commit", "-q", "-m", msg);
};
const file = (commits: CommitView[], path: string): FileView => {
  const f = commits.flatMap((c) => c.files).find((x) => x.path === path);
  if (!f) throw new Error(`no ${path}`);
  return f;
};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hunk-review-"));
  repo = join(root, "repo");
  dir = join(root, "page");
  mkdirSync(repo, { recursive: true });
  mkdirSync(dir, { recursive: true });
  sh("init", "-q", "-b", "main");
  sh("config", "user.email", "t@example.com");
  sh("config", "user.name", "t");
  write("app.ts", lines(40, "app"));
  write("notes.md", "notes\n");
  commit("base");
  sh("checkout", "-q", "-b", "feature");
  // Two hunks far apart in app.ts, so git keeps them separate.
  const app = lines(40, "app").split("\n");
  app[2] = "app line 3 CHANGED TOP";
  app[35] = "app line 36 CHANGED BOTTOM";
  write("app.ts", app.join("\n"));
  commit("Change app");
  write("notes.md", "notes\nmore notes\n");
  write("dir with space.md", "spaced\n");
  commit("Add notes");
  const cfg: ReviewConfig = { name: "test", skillDir: import.meta.dirname, repos: [{ name: "repo", path: repo, range: "main...feature" }] };
  writeFileSync(join(dir, "review.json"), JSON.stringify(cfg));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("parseDiff", () => {
  it("reads a path with a space, without the tab git appends", () => {
    const view = buildReview(dir);
    expect(view.commits.flatMap((c) => c.files.map((f) => f.path))).toContain("dir with space.md");
  });
  it("reads a rename and a binary file", () => {
    const files = parseDiff(
      [
        "diff --git a/old.ts b/new.ts",
        "similarity index 90%",
        "rename from old.ts",
        "rename to new.ts",
        "diff --git a/pic.png b/pic.png",
        "Binary files a/pic.png and b/pic.png differ",
      ].join("\n"),
    );
    expect(files[0]).toMatchObject({ path: "new.ts", oldPath: "old.ts" });
    expect(files[1]).toMatchObject({ path: "pic.png", binary: true });
  });
});

describe("a review across a rewrite", () => {
  it("keeps an approval on unchanged content, brings back an edited flag as addressed, and keeps the ID", () => {
    const before = buildReview(dir);
    expect(before.commits.map((c) => c.subject)).toEqual(["Change app", "Add notes"]);
    const app = file(before.commits, "app.ts");
    expect(app.hunks).toHaveLength(2);
    const [top, bottom] = app.hunks;
    if (!top || !bottom) throw new Error("hunks");
    setMark(dir, { fp: top.fp, kind: "hunk", mark: "ok" });
    setMark(dir, { fp: bottom.fp, kind: "hunk", mark: "change", note: "rename it" });
    const notes = file(before.commits, "notes.md");
    setMark(dir, { fp: notes.fp, kind: "file", mark: "question", note: "why?" });

    // Rewrite: swap the commits' order and edit the flagged bottom hunk; the top one stays the same.
    sh("checkout", "-q", "main");
    sh("checkout", "-q", "-B", "feature");
    write("notes.md", "notes\nmore notes\n");
    write("dir with space.md", "spaced\n");
    commit("Add notes");
    const appLines = lines(40, "app").split("\n");
    appLines[2] = "app line 3 CHANGED TOP";
    appLines[35] = "app line 36 RENAMED BOTTOM";
    write("app.ts", appLines.join("\n"));
    commit("Change app");

    const after = buildReview(dir);
    expect(after.commits.map((c) => c.subject)).toEqual(["Add notes", "Change app"]);
    const [top2, bottom2] = file(after.commits, "app.ts").hunks;
    expect(top2).toMatchObject({ fp: top.fp, id: top.id, status: "ok" });
    expect(bottom2?.status).toBe("addressed");
    expect(bottom2?.note).toBe("rename it");
    expect(bottom2?.was?.fp).toBe(bottom.fp);
    expect(bottom2?.was?.lines.join("\n")).toContain("CHANGED BOTTOM");
    expect(file(after.commits, "notes.md").status).toBe("question");
    expect(after.orphans).toEqual([]);
  });

  it("shows a reply on the hunk it answers, and a replied question as answered", () => {
    const view = buildReview(dir);
    const notes = file(view.commits, "notes.md");
    setReply(dir, notes.fp, "because the docs said so");
    const bottom = file(view.commits, "app.ts").hunks[1];
    if (!bottom?.was) throw new Error("bottom not addressed");
    setReply(dir, bottom.was.fp, "renamed", 36);
    const again = buildReview(dir);
    expect(file(again.commits, "notes.md")).toMatchObject({ status: "answered", reply: "because the docs said so" });
    expect(file(again.commits, "app.ts").hunks[1]).toMatchObject({ status: "addressed", reply: "renamed", replyLine: 36 });
  });

  it("retires the old mark when the reviewer acts on an addressed hunk", () => {
    const view = buildReview(dir);
    const bottom = file(view.commits, "app.ts").hunks[1];
    if (!bottom?.was) throw new Error("bottom not addressed");
    setMark(dir, { fp: bottom.fp, kind: "hunk", mark: "ok", replaces: bottom.was.fp });
    expect(readState(dir).marks[bottom.was.fp]).toBeUndefined();
    expect(file(buildReview(dir).commits, "app.ts").hunks[1]?.status).toBe("ok");
  });

  it("follows order.json by subject and puts files the agent lists first", () => {
    writeFileSync(
      join(dir, "order.json"),
      JSON.stringify({ commits: [{ match: "Change app", why: "read the code first" }, { match: "Add notes", files: [{ path: "dir with space.md", why: "the new file" }] }] }),
    );
    const view = buildReview(dir);
    expect(view.commits.map((c) => [c.subject, c.why])).toEqual([
      ["Change app", "read the code first"],
      ["Add notes", undefined],
    ]);
    expect(view.commits[1]?.files.map((f) => f.path)).toEqual(["dir with space.md", "notes.md"]);
    expect(view.commits[1]?.files[0]?.why).toBe("the new file");
    rmSync(join(dir, "order.json"));
  });

  it("reports a bad range as an error on that repo instead of failing the review", () => {
    const cfgPath = join(dir, "review.json");
    const saved = readFileSync(cfgPath, "utf8");
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(saved), repos: [{ name: "repo", path: repo, range: "main...nope" }] }));
    const view = buildReview(dir);
    expect(view.repos[0]?.error).toContain("nope");
    expect(view.commits).toEqual([]);
    writeFileSync(cfgPath, saved);
    expect(statSync(cfgPath).size).toBeGreaterThan(0);
  });
  it("reports a mark as gone, not carried, when nothing left in its file shares a changed line", () => {
    const view = buildReview(dir);
    const top = file(view.commits, "app.ts").hunks[0];
    if (!top) throw new Error("top");
    setMark(dir, { fp: top.fp, kind: "hunk", mark: "change", note: "drop this" });
    // Rewrite: the top change is removed outright; only the bottom change remains in app.ts.
    sh("checkout", "-q", "main");
    sh("checkout", "-q", "-B", "feature");
    const appLines = lines(40, "app").split("\n");
    appLines[19] = "app line 20 NEW UNRELATED MIDDLE";
    appLines[35] = "app line 36 RENAMED BOTTOM";
    write("app.ts", appLines.join("\n"));
    write("notes.md", "notes\nmore notes\n");
    write("dir with space.md", "spaced\n");
    commit("Change app");
    const after = buildReview(dir);
    // The unrelated middle change shares no line with the flagged one, so it stays unreviewed.
    expect(file(after.commits, "app.ts").hunks.map((h) => h.status)).toEqual(["unreviewed", "ok"]);
    expect(after.orphans).toEqual([{ id: top.id, repo: "repo", path: "app.ts", mark: "change", note: "drop this" }]);
  });
});

describe("fileAt", () => {
  it("returns a file's lines at a commit, and null for a missing path or a non-SHA", () => {
    const head = sh("rev-parse", "HEAD");
    const lines = fileAt(dir, "repo", head, "app.ts");
    expect(lines?.length).toBe(40);
    expect(lines?.[0]).toBe("app line 1");
    expect(fileAt(dir, "repo", head, "nope.ts")).toBeNull();
    expect(fileAt(dir, "repo", "HEAD; rm -rf /", "app.ts")).toBeNull();
    expect(fileAt(dir, "other", head, "app.ts")).toBeNull();
  });
});

describe("words", () => {
  it("is stable for a fingerprint and speakable", () => {
    const fp = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    expect(words(fp)).toBe(words(fp));
    expect(words(fp)).toMatch(/^[a-z]+ [a-z]+$/);
    expect(words(fp, 1)).toMatch(/^[a-z]+ [a-z]+ [a-z]+$/);
    expect(normalizeId("Amber-Falcon!")).toBe("amber falcon");
  });

  it("names two hunks whose word pairs clash the same way whatever order they're shown in", () => {
    // Find two one-line files whose hunk fingerprints land on the same two words.
    const fpA = (i: number) => hunkFp("clash", "a.ts", [`+a ${i}`]);
    const seen = new Map(Array.from({ length: 3000 }, (_, i) => [words(fpA(i)), i] as const));
    let a = -1;
    let b = 0;
    for (; a < 0; b++) a = seen.get(words(hunkFp("clash", "b.ts", [`+b ${b}`]))) ?? -1;
    b--;
    const r = join(root, "clash");
    const page = join(root, "clash-page");
    mkdirSync(r);
    mkdirSync(page);
    const g = (...args: string[]) => spawnSync("git", ["-C", r, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { encoding: "utf8" });
    g("init", "-q", "-b", "main");
    g("commit", "-q", "--allow-empty", "-m", "base");
    g("checkout", "-q", "-b", "feature");
    writeFileSync(join(r, "a.ts"), `a ${a}\n`);
    g("add", "-A");
    g("commit", "-q", "-m", "Add a");
    writeFileSync(join(r, "b.ts"), `b ${b}\n`);
    g("add", "-A");
    g("commit", "-q", "-m", "Add b");
    writeFileSync(join(page, "review.json"), JSON.stringify({ name: "clash", skillDir: import.meta.dirname, repos: [{ name: "clash", path: r, range: "main...feature" }] }));

    const ids = () => new Map(buildReview(page).commits.flatMap((c) => c.files.flatMap((f) => f.hunks.map((h) => [f.path, h.id] as const))));
    const gitOrder = ids();
    writeFileSync(join(page, "order.json"), JSON.stringify({ commits: [{ match: "Add b" }, { match: "Add a" }] }));
    expect(ids()).toEqual(gitOrder);
    // Neither keeps the bare pair: a stale two-word ID then finds nothing rather than the wrong hunk.
    expect(gitOrder.get("a.ts")).not.toBe(gitOrder.get("b.ts"));
    for (const id of gitOrder.values()) expect(id.split(" ")).toHaveLength(3);
  });
});

describe("line counts", () => {
  it("counts a removed-then-added run as changed lines, and the rest as added or removed", () => {
    // 2 removed then 3 added: 2 changed, 1 added. Then context, 1 removed alone, 1 added alone.
    expect(countLines(["-a", "-b", "+A", "+B", "+C", " ctx", "-gone", " ctx", "+new", "\\ No newline at end of file"])).toEqual({ add: 2, chg: 2, del: 1 });
    // An addition followed by a removal is not a change: the removal starts its own run.
    expect(countLines(["+x", "-y"])).toEqual({ add: 1, chg: 0, del: 1 });
  });
  it("rolls up and shares", () => {
    const t = sum([{ add: 1, chg: 2, del: 3 }, { add: 4, chg: 0, del: 1 }]);
    expect(t).toEqual({ add: 5, chg: 2, del: 4 });
    expect(size(t)).toBe(11);
    expect(share(1, 400)).toBe("<1%");
    expect(share(37, 100)).toBe("37%");
  });
});

describe("since you last saw it", () => {
  it("shows only what changed between the code the reviewer saw and the code now, folding the rest", () => {
    const before = ["+// a comment", "+const a = 1;", ...Array.from({ length: 10 }, (_, i) => `+line ${i}`), "+const server = setup(a);"];
    const after = ["+const a = 1;", ...Array.from({ length: 10 }, (_, i) => `+line ${i}`), "+const auth = [a];", "+const servers = setup(...auth);"];
    expect(interdiff(newSide(before), newSide(after))).toEqual([
      "-// a comment",
      " const a = 1;",
      " line 0",
      " line 1",
      "~⋯ 5 unchanged lines",
      " line 7",
      " line 8",
      " line 9",
      "-const server = setup(a);",
      "+const auth = [a];",
      "+const servers = setup(...auth);",
    ]);
  });
  it("reads a hunk's new side: context and additions, not removals", () => {
    expect(newSide([" keep", "-old", "+new", "\\ No newline at end of file"])).toEqual(["keep", "new"]);
  });
});

describe("similarity", () => {
  it("scores shared changed lines, ignoring context", () => {
    expect(similarity(["+a", "-b", " c"], ["+a", "-b", " z"])).toBe(1);
    expect(similarity(["+a", "-b"], ["+a", "-x"])).toBeCloseTo(1 / 3);
  });
});

describe("order.json's tour", () => {
  it("puts each step's sentence, numbered in story order, on the first hunk it names, and every step's on a hunk split into steps", () => {
    const hunks = buildReview(dir).commits.flatMap((c) => c.files.flatMap((f) => f.hunks));
    const [a, b] = hunks;
    if (!a || !b) throw new Error("hunks");
    const order = join(dir, "order.json");
    writeFileSync(order, JSON.stringify({ tour: [{ hunks: [b.id.toUpperCase().replace(" ", "-")], say: "Start here." }, { hunks: [a.id], say: "Then this." }, { hunks: [a.id], say: "And the rest of it." }] }));
    try {
      const after = buildReview(dir).commits.flatMap((c) => c.files.flatMap((f) => f.hunks));
      expect(after.find((h) => h.id === b.id)?.say).toEqual(["1. Start here."]);
      expect(after.find((h) => h.id === a.id)?.say).toEqual(["2. Then this.", "3. And the rest of it."]);
    } finally {
      rmSync(order);
    }
  });
});

describe("image sizes", () => {
  it("says bytes like a file manager and the change as a signed percent", () => {
    expect(bytes(812)).toBe("812 B");
    expect(bytes(14_540)).toBe("14 KB");
    expect(bytes(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(sizeChange(1000, 620)).toBe("−38%");
    expect(sizeChange(1000, 1120)).toBe("+12%");
    expect(sizeChange(1000, 1000)).toBe("±0%");
    expect(sizeChange(0, 5)).toBe("");
  });
});

describe("images", () => {
  let irepo = "";
  let idir = "";
  const ish = (...args: string[]) => {
    const p = spawnSync("git", ["-C", irepo, ...args], { encoding: "utf8" });
    if (p.status !== 0) throw new Error(p.stderr);
    return p.stdout.trim();
  };
  const png = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]), Buffer.from(tag)]); // the NUL makes git call it binary
  const iwrite = (path: string, data: Buffer | string) => writeFileSync(join(irepo, path), data);
  const icommit = (msg: string) => {
    ish("add", "-A");
    ish("commit", "-q", "-m", msg);
  };
  const hunkOf = (f: FileView) => {
    const h = f.hunks[0];
    if (!h) throw new Error(`no hunk on ${f.path}`);
    return h;
  };

  beforeAll(() => {
    irepo = join(root, "irepo");
    idir = join(root, "ipage");
    mkdirSync(irepo, { recursive: true });
    mkdirSync(idir, { recursive: true });
    ish("init", "-q", "-b", "main");
    ish("config", "user.email", "t@example.com");
    ish("config", "user.name", "t");
    iwrite("mod.png", png("before"));
    iwrite("gone.png", png("gone"));
    iwrite("moved.png", png("moved"));
    iwrite("logo.svg", "<svg>\n<rect/>\n</svg>\n");
    iwrite("a.txt", "a\n");
    icommit("base");
    ish("checkout", "-q", "-b", "feature");
    iwrite("mod.png", png("after, a bit longer"));
    iwrite("new.png", png("new"));
    ish("rm", "-q", "gone.png");
    ish("mv", "moved.png", "renamed.png");
    iwrite("logo.svg", "<svg>\n<circle/>\n</svg>\n");
    icommit("Swap images");
    iwrite("a.txt", "a\nb\n");
    icommit("Edit text");
    const cfg: ReviewConfig = { name: "img", skillDir: import.meta.dirname, repos: [{ name: "irepo", path: irepo, range: "main...feature" }] };
    writeFileSync(join(idir, "review.json"), JSON.stringify(cfg));
  });

  it("shows both sides of a modified image, head of an added one, base of a deleted one, with git's byte sizes", () => {
    const swap = buildReview(idir).commits.find((c) => c.subject === "Swap images")?.files ?? [];
    const by = (p: string) => swap.find((f) => f.path === p);
    const blob = (rev: string) => ish("rev-parse", rev);
    expect(by("mod.png")?.image).toEqual({
      base: { blob: blob("main:mod.png"), bytes: png("before").length },
      head: { blob: blob("feature~1:mod.png"), bytes: png("after, a bit longer").length },
    });
    expect(Object.keys(by("new.png")?.image ?? {})).toEqual(["head"]);
    expect(Object.keys(by("gone.png")?.image ?? {})).toEqual(["base"]);
    // A pure rename has no index line in the diff; its blob comes from the tree.
    expect(by("renamed.png")).toMatchObject({ oldPath: "moved.png", image: { base: { blob: blob("main:moved.png") }, head: { blob: blob("main:moved.png") } } });
  });

  it("gives an image with no text diff one stand-in hunk, and an svg keeps its text hunks and gets the pictures too", () => {
    const swap = buildReview(idir).commits[0]?.files ?? [];
    const mod = swap.find((f) => f.path === "mod.png");
    expect(mod?.hunks).toHaveLength(1);
    expect(mod?.hunks[0]).toMatchObject({ image: true, header: "@@ image @@" });
    const svg = swap.find((f) => f.path === "logo.svg");
    expect(svg?.hunks[0]?.image).toBeUndefined();
    expect(svg?.hunks[0]?.lines.join("\n")).toContain("circle");
    expect(svg?.image?.base).toBeDefined();
    expect(swap.find((f) => f.path === "a.txt")).toBeUndefined();
  });

  it("keeps an image's fingerprint and ID through a rewrite, and changes both when its bytes change", () => {
    const before = hunkOf(file(buildReview(idir).commits, "mod.png"));
    const fileBefore = file(buildReview(idir).commits, "mod.png");
    setMark(idir, { fp: before.fp, kind: "hunk", mark: "ok" });
    // Same bytes, new commit SHA and a swapped order.
    ish("checkout", "-q", "main");
    ish("checkout", "-q", "-B", "feature");
    iwrite("a.txt", "a\nb\n");
    icommit("Edit text");
    iwrite("mod.png", png("after, a bit longer"));
    iwrite("new.png", png("new"));
    ish("rm", "-q", "gone.png");
    ish("mv", "moved.png", "renamed.png");
    iwrite("logo.svg", "<svg>\n<circle/>\n</svg>\n");
    icommit("Swap images");
    const same = file(buildReview(idir).commits, "mod.png");
    expect(hunkOf(same)).toMatchObject({ fp: before.fp, id: before.id, status: "ok" });
    expect(same.fp).toBe(fileBefore.fp);
    // New bytes at the same path: a new fingerprint, and the approval comes back as changed, not lost.
    iwrite("mod.png", png("redrawn"));
    ish("commit", "-q", "-a", "--amend", "--no-edit");
    const view = buildReview(idir);
    const redrawn = hunkOf(file(view.commits, "mod.png"));
    expect(redrawn.fp).not.toBe(before.fp);
    expect(redrawn).toMatchObject({ status: "changed", was: { fp: before.fp, mark: "ok" } });
    expect(view.orphans).toEqual([]);
  });

  it("approves every unmarked hunk and file of a commit in one write, never overwriting a flag or question, and undoes only what it marked", () => {
    const view = buildReview(idir);
    const c = view.commits.find((x) => x.subject === "Swap images");
    if (!c) throw new Error("commit");
    const flagged = hunkOf(file([c], "new.png"));
    const asked = file([c], "gone.png");
    setMark(idir, { fp: flagged.fp, kind: "hunk", mark: "change", note: "too big" });
    setMark(idir, { fp: asked.fp, kind: "file", mark: "question" });
    const fps = approveCommit(idir, c.repo, c.sha);
    const after = buildReview(idir).commits.find((x) => x.subject === "Swap images");
    const status = (f: FileView) => [f.status, ...f.hunks.map((h) => h.status)];
    expect(status(file([after!], "new.png"))).toEqual(["ok", "change"]);
    expect(file([after!], "new.png").hunks[0]?.note).toBe("too big");
    expect(status(file([after!], "gone.png"))).toEqual(["question", "ok"]);
    expect(status(file([after!], "logo.svg"))).toEqual(["ok", "ok"]);
    expect(fps).not.toContain(flagged.fp);
    expect(fps).not.toContain(asked.fp);
    expect(buildReview(idir).commits.find((x) => x.subject === "Edit text")?.files[0]?.status).toBe("unreviewed");
    // The reviewer then flags one of the approved hunks; undo leaves it.
    const svgHunk = hunkOf(file([after!], "logo.svg"));
    setMark(idir, { fp: svgHunk.fp, kind: "hunk", mark: "question" });
    unapprove(idir, fps);
    const undone = buildReview(idir).commits.find((x) => x.subject === "Swap images");
    expect(status(file([undone!], "logo.svg"))).toEqual(["unreviewed", "question"]);
    expect(status(file([undone!], "new.png"))).toEqual(["unreviewed", "change"]);
    expect(status(file([undone!], "gone.png"))).toEqual(["question", "unreviewed"]);
  });

  it("serves the base and head bytes from git by blob, not from the working tree, and nothing else", () => {
    const mod = file(buildReview(idir).commits, "mod.png");
    iwrite("mod.png", png("working tree edit"));
    const head = blobAt(idir, "irepo", mod.image?.head?.blob ?? "", "mod.png");
    expect(head?.type).toBe("image/png");
    expect(head?.bytes.equals(png("redrawn"))).toBe(true);
    expect(blobAt(idir, "irepo", mod.image?.base?.blob ?? "", "mod.png")?.bytes.equals(png("before"))).toBe(true);
    expect(blobAt(idir, "irepo", mod.image?.head?.blob ?? "", "a.txt")).toBeNull(); // not an image path
    expect(blobAt(idir, "irepo", "HEAD", "mod.png")).toBeNull(); // only a full blob SHA
    expect(blobAt(idir, "other", mod.image?.head?.blob ?? "", "mod.png")).toBeNull();
    expect(blobAt(idir, "irepo", "0".repeat(40), "mod.png")).toBeNull();
  });

  it("answers /blob from the page's api.ts with the bytes, an immutable cache and a sandbox", () => {
    // Run under node itself, as viz does: vitest cannot load the api's cache-busted import of the lib.
    for (const f of ["api.ts", "contract.ts"]) copyFileSync(join(import.meta.dirname, "template", f), join(idir, f));
    const mod = file(buildReview(idir).commits, "mod.png");
    const script = `
      const api = (await import(${JSON.stringify(join(idir, "api.ts"))})).default;
      const ask = async (q) => { const r = await api["/blob"](new Request("http://x/api/blob?" + q)); return { status: r.status, type: r.headers.get("content-type"), csp: r.headers.get("content-security-policy"), b64: Buffer.from(await r.arrayBuffer()).toString("base64") }; };
      console.log(JSON.stringify([await ask(${JSON.stringify(`repo=irepo&path=mod.png&blob=${mod.image?.base?.blob}`)}), await ask("repo=irepo&blob=nope&path=mod.png")]));`;
    const p = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    expect(p.stderr).toBe("");
    const [ok, bad] = JSON.parse(p.stdout) as { status: number; type: string; csp: string; b64: string }[];
    expect(ok).toMatchObject({ status: 200, type: "image/png", csp: "sandbox" });
    expect(Buffer.from(ok?.b64 ?? "", "base64").equals(png("before"))).toBe(true);
    expect(bad?.status).toBe(404);
  });
});

describe("an image that changed format", () => {
  const del = (path: string, blob: string) => ({ path, binary: true, oldBlob: blob, hunks: [] });
  const add = (path: string, blob: string) => ({ path, binary: true, newBlob: blob, hunks: [] });

  it("pairs a deleted and an added image whose paths differ only in the extension, case aside", () => {
    const out = pairFormatChanges([del("img/a.png", "aaa"), add("img/a.jpg", "bbb"), del("img/b.GIF", "ccc"), add("img/b.webp", "ddd")]);
    expect(out).toEqual([
      { path: "img/a.jpg", oldPath: "img/a.png", binary: true, oldBlob: "aaa", newBlob: "bbb", hunks: [] },
      { path: "img/b.webp", oldPath: "img/b.GIF", binary: true, oldBlob: "ccc", newBlob: "ddd", hunks: [] },
    ]);
  });

  it("leaves ambiguous matches, other folders, non-images and files with a text diff alone", () => {
    const ambiguous = [del("a.png", "1"), del("a.gif", "2"), add("a.jpg", "3")]; // two deleted for one stem
    expect(pairFormatChanges(ambiguous)).toHaveLength(3);
    const twoAdded = [del("a.png", "1"), add("a.jpg", "2"), add("a.webp", "3")];
    expect(pairFormatChanges(twoAdded)).toHaveLength(3);
    expect(pairFormatChanges([del("x/a.png", "1"), add("y/a.jpg", "2")])).toHaveLength(2); // the folder is part of the stem
    expect(pairFormatChanges([del("notes.txt", "1"), add("notes.md", "2")])).toHaveLength(2);
    const svgText = { path: "logo.svg", binary: false, oldBlob: "1", hunks: [{ header: "@@ -1 +0,0 @@", lines: ["-<svg/>"] }] };
    expect(pairFormatChanges([svgText, add("logo.png", "2")])).toHaveLength(2);
    const modified = { path: "m.png", binary: true, oldBlob: "1", newBlob: "2", hunks: [] };
    expect(pairFormatChanges([modified, add("m.jpg", "3")])).toHaveLength(2);
  });

  describe("in a real commit", () => {
    let prepo = "";
    let pdir = "";
    const psh = (...args: string[]) => {
      const p = spawnSync("git", ["-C", prepo, ...args], { encoding: "utf8" });
      if (p.status !== 0) throw new Error(p.stderr);
      return p.stdout.trim();
    };
    const bin = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]), Buffer.from(tag)]);
    const put = (path: string, data: Buffer) => writeFileSync(join(prepo, path), data);

    beforeAll(() => {
      prepo = join(root, "prepo");
      pdir = join(root, "ppage");
      mkdirSync(prepo, { recursive: true });
      mkdirSync(pdir, { recursive: true });
      psh("init", "-q", "-b", "main");
      psh("config", "user.email", "t@example.com");
      psh("config", "user.name", "t");
      put("poster.png", bin("a poster drawn as a png, with nothing in common with the jpeg"));
      put("twin.png", bin("one of two"));
      put("twin.gif", bin("two of two"));
      psh("add", "-A");
      psh("commit", "-q", "-m", "base");
      psh("checkout", "-q", "-b", "feature");
      psh("rm", "-q", "poster.png", "twin.png", "twin.gif");
      put("poster.jpg", bin("\u00ff\u00d8 jpeg bytes, nothing like the png"));
      put("twin.jpg", bin("three"));
      psh("add", "-A");
      psh("commit", "-q", "-m", "Save posters as JPEG");
      const cfg: ReviewConfig = { name: "fmt", skillDir: import.meta.dirname, repos: [{ name: "prepo", path: prepo, range: "main...feature" }] };
      writeFileSync(join(pdir, "review.json"), JSON.stringify(cfg));
    });

    it("shows the pair as one renamed file with both blobs and one stand-in hunk, and leaves the ambiguous ones as deletes and an add", () => {
      const files = buildReview(pdir).commits[0]?.files ?? [];
      expect(files.map((f) => f.path).toSorted()).toEqual(["poster.jpg", "twin.gif", "twin.jpg", "twin.png"]);
      const poster = files.find((f) => f.path === "poster.jpg");
      expect(poster).toMatchObject({ oldPath: "poster.png", image: { base: { blob: psh("rev-parse", "main:poster.png") }, head: { blob: psh("rev-parse", "feature:poster.jpg") } } });
      expect(poster?.hunks).toHaveLength(1);
      expect(poster?.hunks[0]).toMatchObject({ image: true, header: "@@ image @@" });
      expect(files.find((f) => f.path === "twin.jpg")?.oldPath).toBeUndefined();
    });

    it("gives the pair a fingerprint that follows both blobs", () => {
      const first = buildReview(pdir).commits[0]?.files.find((f) => f.path === "poster.jpg")?.hunks[0]?.fp;
      put("poster.jpg", bin("a re-saved jpeg"));
      psh("commit", "-q", "-a", "--amend", "--no-edit");
      const again = buildReview(pdir).commits[0]?.files.find((f) => f.path === "poster.jpg")?.hunks[0]?.fp;
      expect(first).toBeDefined();
      expect(again).not.toBe(first);
    });
  });
});
