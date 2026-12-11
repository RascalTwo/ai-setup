import { describe, expect, it } from "vitest";
import { regionKeys, addRegion, formatBands, formatRect, indentRegion, moveRegion, outdentRegion, parseBands, parseRect, regionAt, removePage, removeRegion, renamePage, setCell, updateRegion, walk } from "../template/edit.ts";
import { flatten, type Region } from "../lib/layout.ts";

const tree = (): Region[] => [
  { name: "Header", selector: "header", children: [{ name: "Nav", selector: "nav" }] },
  { name: "Main", selector: "main" },
  { name: "Footer", selector: "footer" },
];
const names = (t: Region[]): string[] => walk(t).map((x) => `${"-".repeat(x.path.length - 1)}${x.region.name}`);

describe("rect text", () => {
  it("round-trips one rect and one per width", () => {
    expect(parseRect("0, 0, 1920, 114")).toEqual({ value: [0, 0, 1920, 114] });
    expect(parseRect("0 0 1920 114")).toEqual({ value: [0, 0, 1920, 114] });
    for (const r of [[1, 2, 3, 4], { "1920": [0, 0, 1920, 114], "390": [0, 0, 390, 60] }] as const) expect(parseRect(formatRect(r as never))).toEqual({ value: r });
    expect(formatRect({ "1920": [1, 2, 3, 4] })).toBe("1920: 1, 2, 3, 4");
  });
  it("empty is no rect, and a bad one says why", () => {
    expect(parseRect("  ")).toEqual({ value: undefined });
    expect(formatRect(undefined)).toBe("");
    expect(parseRect("1, 2, 3")).toMatchObject({ error: expect.stringMatching(/four numbers/u) });
    expect(parseRect("1, 2, x, 4")).toMatchObject({ error: expect.any(String) });
    expect(parseRect("1920: 1, 2, 3")).toMatchObject({ error: expect.stringMatching(/1920: 1, 2, 3/u) });
    expect(parseRect("1920 = 1, 2, 3, 4\n390: 5, 6, 7, 8")).toEqual({ value: { "1920": [1, 2, 3, 4], "390": [5, 6, 7, 8] } });
  });
});

describe("bands text", () => {
  it("round-trips flat bands, labels with commas and colons included, and per-width bands", () => {
    const flat = { Header: 0, "Advances, wires and quick actions": 225, "Q: A": 400.5 };
    expect(parseBands(formatBands(flat))).toEqual({ value: flat });
    const per = { "1920": { Header: 0, Footer: 1255 }, "390": { Header: 0, Menu: 60 } };
    // JS orders number-like keys ascending, in the file as in the editor
    expect(formatBands(per)).toBe("@390\nHeader: 0\nMenu: 60\n@1920\nHeader: 0\nFooter: 1255");
    expect(parseBands(formatBands(per))).toEqual({ value: per });
    expect(parseBands("")).toEqual({ value: {} });
  });
  it("rejects a line with no number, and a mix of flat and per-width", () => {
    expect(parseBands("Header 0")).toMatchObject({ error: expect.stringMatching(/line 1/u) });
    expect(parseBands("Header: x")).toMatchObject({ error: expect.any(String) });
    expect(parseBands("Header: 0\n@390\nMenu: 5")).toMatchObject({ error: expect.stringMatching(/every band under one/u) });
  });
});

describe("region tree edits", () => {
  it("adds a region at the end of the page or of a parent, with a name no sibling has", () => {
    const a = addRegion(tree(), null);
    expect(names(a.tree).at(-1)).toBe("Region");
    expect(a.path).toEqual([3]);
    const b = addRegion(a.tree, [0]);
    expect(b.path).toEqual([0, 1]);
    expect(names(b.tree).slice(0, 4)).toEqual(["Header", "-Nav", "-Region", "Main"]);
    expect(regionAt(addRegion(b.tree, [0]).tree, [0, 2])?.name).toBe("Region 2");
  });
  it("removes a region with its children, and drops an emptied children list", () => {
    expect(names(removeRegion(tree(), [0]))).toEqual(["Main", "Footer"]);
    const t = removeRegion(tree(), [0, 0]);
    expect(t[0]).toEqual({ name: "Header", selector: "header" });
    expect("children" in (t[0] as object)).toBe(false);
  });
  it("moves among siblings, and says no at either end", () => {
    expect(names(moveRegion(tree(), [1], -1)?.tree ?? [])).toEqual(["Main", "Header", "-Nav", "Footer"]);
    expect(moveRegion(tree(), [1], 1)?.path).toEqual([2]);
    expect(moveRegion(tree(), [0], -1)).toBeNull();
    expect(moveRegion(tree(), [2], 1)).toBeNull();
    expect(moveRegion(tree(), [0, 0], 1)).toBeNull();
  });
  it("indents under the sibling above and outdents to just after its parent", () => {
    const i = indentRegion(tree(), [1]);
    expect(names(i?.tree ?? [])).toEqual(["Header", "-Nav", "-Main", "Footer"]);
    expect(i?.path).toEqual([0, 1]);
    expect(indentRegion(tree(), [0])).toBeNull();
    const o = outdentRegion(tree(), [0, 0]);
    expect(names(o?.tree ?? [])).toEqual(["Header", "Nav", "Main", "Footer"]);
    expect(o?.path).toEqual([1]);
    expect(outdentRegion(tree(), [1])).toBeNull();
    expect(names(outdentRegion(i?.tree ?? [], i?.path ?? [])?.tree ?? [])).toEqual(["Header", "-Nav", "Main", "Footer"]);
  });
  it("edits one region in place and leaves the others and the old tree alone", () => {
    const t = tree();
    const u = updateRegion(t, [0, 0], { name: "Menu" });
    expect(regionAt(u, [0, 0])).toEqual({ name: "Menu", selector: "nav" });
    expect(regionAt(t, [0, 0])?.name).toBe("Nav");
    expect(updateRegion(t, [1], (r) => ({ ...r, rect: [1, 2, 3, 4] }))[1]).toEqual({ name: "Main", selector: "main", rect: [1, 2, 3, 4] });
  });
});

describe("names used in several places", () => {
  const cfg = () => ({
    pages: { Home: {}, Profile: {} },
    sources: { design: { Home: "h.html", Profile: "p.html" }, local: { Home: "http://l/" } },
    notes: { "Home/Header": "taller", Header: "any page", "Profile/Footer": "x" },
  });
  it("renames a page in the pages, each source's entry and the notes, keeping their order", () => {
    const c = renamePage(cfg(), "Home", "Start");
    expect(Object.keys(c.pages)).toEqual(["Start", "Profile"]);
    expect(c.sources.design).toEqual({ Start: "h.html", Profile: "p.html" });
    expect(c.sources.local).toEqual({ Start: "http://l/" });
    expect(Object.keys(c.notes)).toEqual(["Start/Header", "Header", "Profile/Footer"]);
    expect(renamePage(cfg(), "Home", "Home")).toEqual(cfg());
  });
  it("removes a page with each source's entry and its notes", () => {
    const c = removePage(cfg(), "Home");
    expect(Object.keys(c.pages)).toEqual(["Profile"]);
    expect(c.sources).toEqual({ design: { Profile: "p.html" }, local: {} });
    expect(Object.keys(c.notes)).toEqual(["Header", "Profile/Footer"]);
  });
  it("sets a source's entry for a page, and an empty value removes it", () => {
    expect(setCell({ Home: "a" }, "Profile", "b")).toEqual({ Home: "a", Profile: "b" });
    expect(setCell({ Home: "a", Profile: "b" }, "Home", "  ")).toEqual({ Profile: "b" });
  });
});

describe("regionKeys", () => {
  it("are the keys the data files use, by path", () => {
    const t: Region[] = [{ name: "MFA devices", selector: "x", children: [{ name: "E-mail!", selector: "y" }] }, { name: "Footer", selector: "f" }];
    expect(regionKeys(t).map((x) => x.key)).toEqual(flatten(t).map((r) => r.key));
    expect(regionKeys(t).map((x) => x.path)).toEqual([[0], [0, 0], [1]]);
  });
});
