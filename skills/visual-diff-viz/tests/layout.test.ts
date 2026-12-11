import { describe, expect, it } from "vitest";
import { bandsAt, flatten, pageSections, rectAt, regionSections, type Region } from "../lib/layout.ts";
import { rows } from "../lib/sections.ts";

const tree: Region[] = [
  { name: "Header", selector: "header", children: [{ name: "Nav", selector: "nav" }] },
  { name: "MFA devices", selector: "#mfa", rect: [100, 500, 800, 300], children: [{ name: "Email", selector: ".card:nth-child(1)" }, { name: "iPhone", rect: { "1920": [100, 600, 800, 50] } }] },
];
const size = { w: 1920, h: 2000 };

describe("flatten", () => {
  it("lists the tree depth first with path keys, depth and parent", () => {
    expect(flatten(tree).map((r) => [r.key, r.depth, r.parent])).toEqual([
      ["header", 0, null],
      ["header/nav", 1, "header"],
      ["mfa-devices", 0, null],
      ["mfa-devices/email", 1, "mfa-devices"],
      ["mfa-devices/iphone", 1, "mfa-devices"],
    ]);
  });
  it("looks a child up inside the nearest ancestor that has a selector", () => {
    const f = flatten([{ name: "A", rect: [0, 0, 5, 5], children: [{ name: "B", selector: ".b", children: [{ name: "C", selector: ".c" }] }] }]);
    expect(f.map((r) => r.within)).toEqual([null, null, "a/b"]);
  });
});

describe("regionSections", () => {
  const flat = flatten(tree);
  const boxes = { header: [0, 0, 1920, 80], "header/nav": [400, 20, 800, 40], "mfa-devices": [100, 520, 800, 320], "mfa-devices/email": [100, 540, 800, 90] } as never;
  it("a live source uses its selector boxes, in tree order, with their columns", () => {
    const s = regionSections(flat, boxes, "1920", false, size);
    expect(s.map((x) => [x.key, x.top, x.height, x.x, x.w])).toEqual([
      ["header", 0, 80, 0, 1920],
      ["header/nav", 20, 40, 400, 800],
      ["mfa-devices", 520, 320, 100, 800],
      ["mfa-devices/email", 540, 90, 100, 800],
      ["mfa-devices/iphone", 600, 50, 100, 800], // a rect-only region uses its rect on any source
    ]);
  });
  it("a file source uses a region's rect (for its width) and falls back to its selector box", () => {
    const s = regionSections(flat, boxes, "1920", true, size);
    expect(s.find((x) => x.key === "mfa-devices")).toMatchObject({ top: 500, height: 300 }); // rect, not the 520 box
    expect(s.find((x) => x.key === "mfa-devices/iphone")).toMatchObject({ top: 600, height: 50 });
    expect(s.find((x) => x.key === "header")).toMatchObject({ top: 0, height: 80 }); // no rect: selector box
    expect(regionSections(flat, boxes, "390", true, size).some((x) => x.key === "mfa-devices/iphone")).toBe(false); // no rect at this width
  });
  it("leaves out a region that isn't on the page at this width, and clips one that hangs off the picture", () => {
    const s = regionSections(flat, { header: [0, 0, 1920, 80], "mfa-devices": [1800, 1900, 400, 400] } as never, "1920", false, size);
    expect(s.map((x) => x.key)).toEqual(["header", "mfa-devices", "mfa-devices/iphone"]);
    expect(s[1]).toMatchObject({ x: 1800, w: 120, top: 1900, height: 100 });
    expect(regionSections(flat, { header: [0, 3000, 10, 10] } as never, "1920", false, size).map((x) => x.key)).toEqual(["mfa-devices/iphone"]); // header is below the picture
  });
  it("rows keep the tree order across sources and carry depth", () => {
    const live = regionSections(flat, boxes, "1920", false, size);
    const mock = regionSections(flat, {} as never, "1920", true, size);
    expect(rows([live, mock]).map((r) => [r.key, r.depth])).toEqual([
      ["header", 0],
      ["header/nav", 1],
      ["mfa-devices", 0],
      ["mfa-devices/email", 1],
      ["mfa-devices/iphone", 1],
    ]);
  });
});

describe("bands per width", () => {
  it("one set serves every width", () => {
    expect(bandsAt({ Header: 0, Footer: 900 }, "390")).toEqual([{ label: "Header", top: 0 }, { label: "Footer", top: 900 }]);
  });
  it("per-width sets apply at their width only, and a width without them gets null", () => {
    const b = { "1920": { Header: 0, Footer: 1255 }, "390": { Header: 0, Menu: 60, Footer: 2400 } };
    expect(bandsAt(b, "390")?.map((x) => x.label)).toEqual(["Header", "Menu", "Footer"]);
    expect(bandsAt(b, "1920")?.map((x) => x.top)).toEqual([0, 1255]);
    expect(bandsAt(b, "768")).toBeNull();
    expect(bandsAt({}, "1920")).toBeNull();
  });
});

describe("pageSections", () => {
  const shot = { w: 1920, h: 2000, headings: [{ label: "Hero", top: 0 }, { label: "Contact", top: 1500 }], boxes: { header: [0, 0, 1920, 80] } as never };
  const cut = (page: { bands: object; regions: Region[] }, vp: string) => pageSections({ bands: page.bands as never, regions: page.regions }, vp, shot, false, {}).map((s) => [s.key, s.top]);
  it("uses regions when the page has them, else the bands at this width, else the headings", () => {
    expect(cut({ bands: { "1920": { Top: 0, Mid: 900 } }, regions: [{ name: "Header", selector: "header" }] }, "1920")).toEqual([["header", 0]]);
    expect(cut({ bands: { "1920": { Top: 0, Mid: 900 } }, regions: [] }, "1920")).toEqual([["top", 0], ["mid", 900]]);
    expect(cut({ bands: { "1920": { Top: 0, Mid: 900 } }, regions: [] }, "390")).toEqual([["hero", 0], ["contact", 1500]]);
  });
});

describe("rectAt", () => {
  it("is the rect, the one for this width, or null", () => {
    expect(rectAt([1, 2, 3, 4], "390")).toEqual([1, 2, 3, 4]);
    expect(rectAt({ "1920": [1, 2, 3, 4] }, "1920")).toEqual([1, 2, 3, 4]);
    expect(rectAt({ "1920": [1, 2, 3, 4] }, "390")).toBeNull();
    expect(rectAt(undefined, "390")).toBeNull();
  });
});
