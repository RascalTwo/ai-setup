import { describe, expect, it } from "vitest";
import { CHANGED, CHANGED_WHOLE, captureCommands, commitName, comparedWith, evidenceLine, focusOn, mostOfPage, openOn, pagesSummary, ranked, summary } from "../template/commits.ts";

describe("ranked", () => {
  it("keeps the parts above the noise floor, most changed first, and leaves out the whole page and parts not in both", () => {
    const stats = { __page: 3, header: 0.02, rates: 14.9, footer: null, wires: 0.4, nav: CHANGED };
    expect(ranked(stats)).toEqual([{ key: "rates", pct: 14.9 }, { key: "wires", pct: 0.4 }, { key: "nav", pct: CHANGED }]);
    expect(ranked({ __page: 0 })).toEqual([]);
  });
  it("breaks a tie by key, so the order never shuffles", () => {
    expect(ranked({ b: 2, a: 2 }).map((c) => c.key)).toEqual(["a", "b"]);
  });
  it("judges a page with no parts as one part, the whole page, at a lower bar", () => {
    // A phone menu whose only change is a renamed item: 0.03% of the page, and no part to hold it.
    expect(ranked({ __page: 0.033 })).toEqual([{ key: "__page", pct: 0.033 }]);
    expect(ranked({ __page: 0.005 })).toEqual([]); // the noise of two captures of an unchanged page
    expect(ranked({ __page: CHANGED_WHOLE, menu: null })).toEqual([{ key: "__page", pct: CHANGED_WHOLE }]); // parts not in both don't count
    expect(ranked({ __page: 0.033, menu: 0 })).toEqual([]); // with a part, the parts decide, as before
  });
});

describe("summary", () => {
  const label = (k: string) => k.toUpperCase();
  it("is empty when nothing visible changed, or says it wasn't compared", () => {
    expect(summary([], label, 0.01)).toBe("");
    expect(summary([], label, null)).toBe("not compared");
  });
  it("lists every part it changed with its %, most changed first", () => {
    expect(summary([{ key: "rates", pct: 14.9 }], label, 4.2)).toBe("RATES 14.9%");
    const many = [{ key: "a", pct: 9 }, { key: "b", pct: 5 }, { key: "c", pct: 1 }];
    expect(summary(many, label, null)).toBe("A 9.0% · B 5.0% · C 1.0%");
  });
});

describe("commitName", () => {
  it("is the place and the message, the baseline is base, and a long message is cut", () => {
    expect(commitName(28, "Rates card to the design")).toBe("#28 Rates card to the design");
    expect(commitName(0, "(base) local-only ignores")).toBe("base local-only ignores");
    expect(commitName(3, "x".repeat(60), 10)).toBe("#3 xxxx…xxxxx");
    // Two commits that open alike keep the words that tell them apart.
    expect(commitName(2, "Call it Artificial Intelligence in the Expertise menu")).toBe("#2 Call it Artificial…in the Expertise menu");
    expect(commitName(3, "Call it Artificial Intelligence on the Data & AI page's card")).toBe("#3 Call it Artificial…the Data & AI page's card");
  });
});

describe("comparedWith", () => {
  const p = (index: number, name = "#3 Tokens") => ({ index, name });
  it("says plainly what a commit was compared with, and that a far-apart parent is not its real parent", () => {
    expect(comparedWith(1, null, false)).toBe("the baseline: nothing to compare with");
    expect(comparedWith(1, p(0, "base x"))).toBe("against the base commit (base x)");
    expect(comparedWith(4, p(3))).toBe("against #3 Tokens, the commit right before it");
    expect(comparedWith(30, p(3))).toBe("against #3 Tokens, the previous captured commit (the full run compares each commit with the one right before it)");
    expect(comparedWith(30, null, true)).toBe("against its parent");
  });
});

describe("evidenceLine", () => {
  it("names the pages, the widths, the pixels, the threshold and the parts", () => {
    expect(evidenceLine({ pages: ["Home", "Profile"], widths: ["1920", "390"], differing: 0, total: 8294400, parts: 26, matched: 26, largest: 0, threshold: 60, shift: 24 })).toBe(
      "Checked Home + Profile at 1920 and 390: 0 of 8,294,400 pixels differ (threshold 60 of 765, after aligning up to 24 px vertically); 26 of 26 parts match, the largest part difference 0.0%.",
    );
  });
});

describe("captureCommands", () => {
  it("a plain run for what is due, and a recapture for each range", () => {
    expect(captureCommands("c.ts", "cmp", [{ source: "branch", ranged: true }])).toEqual(["node c.ts cmp --recapture branch"]);
    expect(captureCommands("c.ts", "cmp", [{ source: "figma", ranged: false }, { source: "branch", ranged: true }])).toEqual(["node c.ts cmp", "node c.ts cmp --recapture branch"]);
    expect(captureCommands("c.ts", "cmp", [])).toEqual([]);
  });
});

describe("focusOn", () => {
  const full = { w: 1000, h: 2000 };
  const boxes = [
    { key: "header", top: 0, height: 100 },
    { key: "rates", top: 400, height: 200, x: 100, w: 300 },
    { key: "wires", top: 700, height: 300, x: 500, w: 400 },
  ];
  it("boxes the changed parts with a margin, inside the page", () => {
    expect(focusOn(["rates"], 10, boxes, full)).toEqual([76, 376, 348, 248]);
    expect(focusOn(["rates", "wires"], 10, boxes, full)).toEqual([76, 376, 848, 648]);
  });
  it("shows the whole page when nothing or most of the page changed", () => {
    expect(focusOn([], 10, boxes, full)).toBeNull();
    expect(focusOn(["header", "rates", "wires"], 4, boxes, full)).toBeNull();
    expect(mostOfPage(6, 10)).toBe(true);
    expect(mostOfPage(5, 10)).toBe(false);
  });
  it("zooms to the only part of a one-part page when it changes", () => {
    expect(mostOfPage(1, 1)).toBe(false);
    expect(focusOn(["rates"], 1, boxes, full)).not.toBeNull();
    expect(mostOfPage(2, 2)).toBe(true);
  });
});

describe("openOn", () => {
  it("opens on the page the commit changes, staying put when it changes this one or nothing", () => {
    expect(openOn(["Profile"], "Home")).toBe("Profile");
    expect(openOn(["Home", "Profile"], "Profile")).toBe("Profile");
    expect(openOn(["Home", "Profile"], "Other")).toBe("Home");
    expect(openOn([], "Home")).toBe("Home");
  });
  it("prefers a page whose parts changed over one judged only whole", () => {
    // At 390 the menu page has no parts; a card change also moves its whole page, but the card is on the page with parts.
    expect(openOn(["Expertise menu", "Data & AI page"], "Expertise menu", ["Expertise menu"])).toBe("Data & AI page");
    expect(openOn(["Expertise menu"], "Page", ["Expertise menu"])).toBe("Expertise menu"); // the only change still opens
    expect(openOn(["Expertise menu", "Page"], "Page", ["Expertise menu", "Page"])).toBe("Page");
  });
});

describe("pagesSummary", () => {
  const label = (k: string) => k.toUpperCase();
  it("names the one page changed and lists its parts", () => {
    const s = pagesSummary([
      { page: "Home", changed: [], whole: 0, label },
      { page: "Profile", changed: [{ key: "main", pct: 4 }], whole: 2, label },
    ]);
    expect(s).toEqual({ pages: ["Profile"], text: "MAIN 4.0%" });
  });
  it("ranks parts across pages when it changes several, even ones with the same key", () => {
    const s = pagesSummary([
      { page: "Home", changed: [{ key: "header", pct: 1 }], whole: 1, label },
      { page: "Profile", changed: [{ key: "header", pct: 3 }, { key: "panel", pct: 2 }], whole: 2, label: (k) => `p-${k}` },
    ]);
    expect(s).toEqual({ pages: ["Home", "Profile"], text: "Profile p-header 3.0% · Profile p-panel 2.0% · Home HEADER 1.0%" });
  });
  it("names no page when nothing changed", () => {
    expect(pagesSummary([{ page: "Home", changed: [], whole: 0, label }]).pages).toEqual([]);
  });
});
