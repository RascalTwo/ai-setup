import { describe, expect, it } from "vitest";
import { staticPage, type StaticGroup } from "../lib/static.ts";

const group = (): StaticGroup => ({
  page: "Home <b>",
  vp: "desktop",
  rows: [{ key: "hero", label: "Hero", depth: 0 }, { key: "faq", label: "FAQ", depth: 1 }],
  shots: [
    { source: "live", img: "data:image/jpeg;base64,AAAA", w: 100, h: 200, pct: {} },
    { source: "pr-1", img: "data:image/jpeg;base64,BBBB", heat: "data:image/jpeg;base64,CCCC", w: 100, h: 220, pct: { __page: 12.34, hero: 0, faq: "only in pr-1" } },
  ],
});

describe("the static copy", () => {
  const html = staticPage("pr-1-home", [group()]);

  it("has no script and no URL, so a viewer that runs no script shows all of it", () => {
    expect(html).not.toMatch(/<script/iu);
    expect(html).not.toMatch(/https?:\/\//u);
    expect(html.match(/\son[a-z]+=/gu)).toEqual([" oninput="]); // the swipe slider only
  });

  it("holds each picture once, and says every part's % different or why it has none", () => {
    for (const img of ["AAAA", "BBBB", "CCCC"]) expect(html.split(img)).toHaveLength(2);
    expect(html).toContain("12.3%");
    expect(html).toContain("only in pr-1");
    expect(html).toContain("pr-1 vs live");
  });

  it("escapes what it is given", () => {
    expect(html).toContain("Home &#60;b&#62;");
    expect(html).not.toContain("Home <b>");
  });

  it("with one source has nothing to compare: no table, no heatmap", () => {
    const [only] = group().shots;
    const one = staticPage("x", [{ ...group(), shots: only ? [only] : [] }]);
    expect(one).not.toContain("<table>");
  });
});
