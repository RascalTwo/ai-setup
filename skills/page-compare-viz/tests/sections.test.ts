import { describe, expect, it } from "vitest";
import { keyOf, pairLoose, rows, TOP_KEY, toSections, words } from "../lib/sections.ts";

describe("words and keys", () => {
  it("ignores case, punctuation and small words", () => {
    expect(words("Our Partners!")).toEqual(["partners"]);
    expect(keyOf("Our partners")).toBe(keyOf("PARTNERS"));
  });
  it("keeps a heading made only of small words", () => {
    expect(words("About us")).toEqual(["about"]);
    expect(words("Who we are")).toEqual(["are", "who"]);
  });
  it("a pair gives both headings the first one's key", () => {
    const pairs = { "Why us": "Why Source Allies" };
    expect(keyOf("Why Source Allies", pairs)).toBe(keyOf("Why us", pairs));
    expect(keyOf("Services", pairs)).toBe("services");
  });
});

describe("toSections", () => {
  it("covers the page end to end, starting with the top band", () => {
    const s = toSections([{ label: "Services", top: 900 }, { label: "Hero", top: 100 }], 2000);
    expect(s.map((x) => [x.key, x.top, x.height])).toEqual([
      [TOP_KEY, 0, 100],
      ["hero", 100, 800],
      ["services", 900, 1100],
    ]);
  });
  it("folds headings in the same band into one section, and numbers repeats", () => {
    const s = toSections([{ label: "Hero", top: 0 }, { label: "Sub", top: 4 }, { label: "Learn more", top: 500 }, { label: "Learn more", top: 900 }], 1000);
    expect(s.map((x) => x.key)).toEqual(["hero", "learn-more", "learn-more-2"]);
  });
});

describe("rows and pairLoose", () => {
  it("a section only the second page has slots in where it sits", () => {
    const a = toSections([{ label: "Hero", top: 0 }, { label: "Contact", top: 500 }], 900);
    const b = toSections([{ label: "Hero", top: 0 }, { label: "Partners", top: 400 }, { label: "Contact", top: 700 }], 900);
    expect(rows([a, b]).map((r) => r.key)).toEqual(["hero", "partners", "contact"]);
  });
  it("pairs a renamed heading whose words contain the other's, and leaves unrelated ones alone", () => {
    const a = toSections([{ label: "Hero", top: 0 }, { label: "Partners", top: 300 }, { label: "Why us", top: 600 }], 900);
    const b = toSections([{ label: "Hero", top: 0 }, { label: "Technology partners", top: 300 }, { label: "Why Source Allies", top: 600 }], 900);
    expect(pairLoose([a, b])).toBe(2); // "why" ⊂ "why source allies" too
    expect(rows([a, b]).map((r) => r.key)).toEqual(["hero", "partners", "why"]);
    const c = toSections([{ label: "Careers", top: 0 }], 900);
    const d = toSections([{ label: "Contact", top: 0 }], 900);
    expect(pairLoose([c, d])).toBe(0);
  });
});
