import { describe, expect, it } from "vitest";
import { commitLink, parseLog, pick, rangeError } from "../lib/commits.ts";
import { due, invalid, normalize } from "../lib/config.ts";

const log = "aaa111\tAdd the design's colour tokens\nbbb222\tRates card to the design\nccc333\tMFA device cards: with recent dates\n";
const range = { repo: "~/r", base: "0dbbb07", head: "master-shaped", serve: "npx vite --port 5201" };

describe("parseLog", () => {
  it("numbers the commits from 1, keeping a subject that has a tab-free colon", () => {
    expect(parseLog(log)).toEqual([
      { index: 1, sha: "aaa111", subject: "Add the design's colour tokens" },
      { index: 2, sha: "bbb222", subject: "Rates card to the design" },
      { index: 3, sha: "ccc333", subject: "MFA device cards: with recent dates" },
    ]);
    expect(parseLog("")).toEqual([]);
  });
});

describe("pick", () => {
  const all = parseLog(log);
  it("takes all, or the ones named by message or by place, in range order", () => {
    expect(pick(all)).toHaveLength(3);
    expect(pick(all, [3, "Add the design's colour tokens"]).map((c) => c.index)).toEqual([1, 3]);
  });
  it("says which name matches nothing, so a rebuilt branch with a changed message is noticed", () => {
    expect(() => pick(all, ["Rates card"])).toThrow(/"Rates card" isn't in the range/u);
    expect(() => pick(all, [9])).toThrow(/isn't in the range/u);
  });
});

describe("commitLink", () => {
  it("fills {sha} and {short}, and is null without a template", () => {
    expect(commitLink("https://gitlab.example/x/-/commit/{sha}", "abcdef0123456")).toBe("https://gitlab.example/x/-/commit/abcdef0123456");
    expect(commitLink("https://r.example/c/{short}", "abcdef0123456")).toBe("https://r.example/c/abcdef0");
    expect(commitLink(undefined, "abc")).toBeNull();
  });
});

describe("a range in the config", () => {
  const cfg = (r: object) => normalize({ pages: { Home: {} }, sources: { a: { Home: "x" }, branch: { Home: "http://localhost:5201/" } }, ranges: { branch: r } });
  it("needs a repo, base, head and serve command, and a source of its name", () => {
    expect(invalid(cfg(range))).toBeNull();
    expect(rangeError("b", { ...range, serve: " " })).toMatch(/needs a serve/u);
    expect(invalid(normalize({ pages: { Home: {} }, sources: { a: { Home: "x" }, b: { Home: "y" } }, ranges: { ghost: range } }))).toMatch(/isn't a source/u);
    expect(invalid(cfg({ ...range, only: [0] }))).toMatch(/numbers from 1/u);
    expect(invalid(cfg({ ...range, exclude: ["af4c5bb"] }))).toBeNull();
    expect(invalid(cfg({ ...range, exclude: [" "] }))).toMatch(/SHAs or messages/u);
  });
  it("is kept by normalize, after widths, and is never due unless asked for by name", () => {
    const c = cfg(range);
    expect(Object.keys(c).slice(0, 4)).toEqual(["pages", "sources", "widths", "ranges"]);
    expect(JSON.stringify(normalize(JSON.parse(JSON.stringify(c))))).toBe(JSON.stringify(c));
    const sources = (o?: object) => [...new Set(due(c, {}, (f) => f, o).map((j) => j.source))];
    expect(sources()).toEqual(["a"]);
    expect(sources({ source: "branch" })).toContain("branch");
    expect(sources({ all: true })).toEqual(["a"]);
  });
});
