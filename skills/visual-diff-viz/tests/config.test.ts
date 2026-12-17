import { describe, expect, it } from "vitest";
import { allowedOrigin, due, invalid, normalize, sourceFrom, sourceViewports } from "../lib/config.ts";

const base = () => normalize({ pages: { Page: {} }, sources: { before: { Page: "https://a.example/p/" }, after: { Page: "https://b.example/p/" } } });
const same = (from: string) => from;

describe("normalize", () => {
  it("fills every field a hand-written file leaves out", () => {
    const c = normalize({ sources: { a: { Page: "x" }, b: { Page: "y" } }, pages: { Page: {} } });
    expect(c).toEqual({ pages: { Page: { bands: {}, regions: [] } }, sources: { a: { Page: "x" }, b: { Page: "y" } }, widths: {}, pairs: {}, viewports: ["desktop", "phone"], headings: "h1, h2", notes: {} });
  });
  it("keeps a page's script, so the run can put the page in that state before capturing it", () => {
    const script = "await page.click('#menu');";
    const c = normalize({ sources: { a: { Menu: "x" }, b: { Menu: "y" } }, pages: { Menu: { script } } });
    expect(c.pages.Menu).toEqual({ bands: {}, regions: [], script });
  });
  it("turns a base URL and a page path into one explicit URL per page, and leaves a file as it is", () => {
    const c = normalize({
      path: "/about/",
      bands: { Header: 0 },
      sources: { mockup: "~/m.html", live: "https://a.example/", pr: "https://b.example" },
    });
    expect(c.pages).toEqual({ Page: { bands: { Header: 0 }, regions: [] } });
    expect(c.sources).toEqual({ mockup: { Page: "~/m.html" }, live: { Page: "https://a.example/about/" }, pr: { Page: "https://b.example/about/" } });
    expect(c).not.toHaveProperty("path");
    expect(c).not.toHaveProperty("bands");
  });
  it("migrates the object form: a file per page, a path per page, and the widths it was limited to", () => {
    const c = normalize({
      pages: { Home: { path: "/?figma" }, Profile: { path: "/me", regions: [{ name: "H", selector: "header" }] } },
      sources: { figma: { from: { Home: "h.html", Profile: "p.html" }, viewports: ["1920"] }, local: "http://l.example/app", all: { from: "m.html" } },
    });
    expect(c.sources).toEqual({
      figma: { Home: "h.html", Profile: "p.html" },
      local: { Home: "http://l.example/app/?figma", Profile: "http://l.example/app/me" },
      all: { Home: "m.html", Profile: "m.html" },
    });
    expect(c.widths).toEqual({ figma: ["1920"] });
    expect(c.pages["Profile"]).toEqual({ bands: {}, regions: [{ name: "H", selector: "header" }] });
  });
  it("a source that lacks a page in the old per-page form lacks it still", () => {
    const c = normalize({ pages: { Home: {}, Profile: {} }, sources: { figma: { from: { Home: "h.html" } }, local: "http://l" } });
    expect(c.sources["figma"]).toEqual({ Home: "h.html" });
  });
  it("keeps keys it doesn't know, at the end, and is a no-op on its own output", () => {
    const c = normalize({ extra: { a: 1 }, sources: { a: { Home: "x" }, b: { Home: "y" } }, pages: { Home: { bands: {}, regions: [], tag: "t" } } });
    expect(Object.keys(c)).toEqual(["pages", "sources", "widths", "pairs", "viewports", "headings", "notes", "extra"]);
    expect(c.pages["Home"]).toEqual({ bands: {}, regions: [], tag: "t" });
    expect(JSON.stringify(normalize(JSON.parse(JSON.stringify(c))))).toBe(JSON.stringify(c));
    const old = normalize({ pages: { A: { path: "/a" } }, sources: { x: "http://x", y: { from: "f.html", viewports: ["1920"] } }, viewports: ["1920"] });
    expect(JSON.stringify(normalize(JSON.parse(JSON.stringify(old))))).toBe(JSON.stringify(old));
  });
  it("turns an old snapshot into a source of its own and drops the live list", () => {
    const c = normalize({
      path: "/p/",
      sources: { before: "https://a.example", after: "https://b.example" },
      live: ["after"],
      snapshots: { "after @ Nov 22": { of: "after", at: "2026-11-22T14:51:58Z" } },
    });
    expect(c.sources["after @ Nov 22"]).toEqual({ Page: "https://b.example/p/" });
    expect(c).not.toHaveProperty("live");
    expect(c).not.toHaveProperty("snapshots");
  });
});

describe("invalid", () => {
  it("accepts a plain before/after", () => {
    expect(invalid(base())).toBeNull();
  });
  it("takes sources, and a range's before, as what opens ticked, and nothing else", () => {
    expect(invalid({ ...base(), open: ["after"] })).toBeNull();
    expect(invalid({ ...base(), open: ["mockup"] })).toMatch(/isn't a source/u);
    expect(invalid({ ...base(), open: ["after:before"] })).toMatch(/only a git range has a before/u);
    expect(invalid({ ...base(), open: ["after:after"] })).toMatch(/only a git range/u);
  });
  it("rejects one source, a source with no URL and an unknown viewport", () => {
    expect(invalid({ ...base(), sources: { after: { Page: "x" } } })).toMatch(/at least two/u);
    expect(invalid({ ...base(), sources: { before: { Page: "" }, after: { Page: "x" } } })).toMatch(/needs a URL/u);
    expect(invalid({ ...base(), sources: { before: {}, after: { Page: "x" } } })).toMatch(/needs a URL/u);
    expect(invalid({ ...base(), viewports: ["tablet"] })).toMatch(/unknown viewport/u);
    expect(invalid({ ...base(), viewports: ["99999"] })).toMatch(/unknown viewport/u);
    expect(invalid({ ...base(), viewports: ["1920"] })).toBeNull();
  });
  it("takes fixed bands instead of a heading selector, and rejects a negative or unnamed band", () => {
    const withBands = (bands: object, headings = "") => ({ ...base(), headings, pages: { Page: { bands: bands as never, regions: [] } } });
    expect(invalid(withBands({ Header: 0, Footer: 1260 }))).toBeNull();
    expect(invalid(withBands({}))).toMatch(/heading selector/u);
    expect(invalid(withBands({ Header: -1 }))).toMatch(/band "Header"/u);
    expect(invalid(withBands({ " ": 0 }))).toMatch(/needs a name/u);
  });
  it("takes bands per width, and rejects a mix of the two forms", () => {
    const withBands = (bands: object) => ({ ...base(), headings: "", pages: { Page: { bands: bands as never, regions: [] } } });
    expect(invalid(withBands({ "1920": { Header: 0 }, "390": { Header: 0, Menu: 60 } }))).toBeNull();
    expect(invalid(withBands({ "1920": { Header: -5 } }))).toMatch(/band "Header"/u);
    expect(invalid(withBands({ "1920": { Header: 0 }, Footer: 100 }))).toMatch(/not both/u);
  });
  it("needs a page, and checks each page's regions", () => {
    expect(invalid({ ...base(), pages: {} })).toMatch(/at least one page/u);
    const regions = (r: object[]) => ({ ...base(), headings: "", pages: { Page: { bands: {}, regions: r as never } } });
    expect(invalid(regions([{ name: "Header", selector: "header", children: [{ name: "Nav", selector: "nav" }] }]))).toBeNull();
    expect(invalid(regions([{ name: "Header" }]))).toMatch(/page "Page": region "Header" needs a selector or a rect/u);
    expect(invalid(regions([{ name: "A", selector: "a" }, { name: "a", selector: "b" }]))).toMatch(/share the name/u);
    expect(invalid(regions([{ name: "A", rect: [0, 0, 0, 10] }]))).toMatch(/width and height/u);
    expect(invalid(regions([{ name: "A", rect: { "1920": [0, 0, 10, 10] } }]))).toBeNull();
  });
  it("checks each source's pages and the widths it is limited to", () => {
    const two = { ...base(), pages: { Home: { bands: {}, regions: [] }, Profile: { bands: {}, regions: [] } }, viewports: ["1920", "390"] };
    const cfg = (sources: object, widths: object = {}) => ({ ...two, sources: { before: { Home: "a" }, after: { Home: "b" }, ...sources } as never, widths });
    expect(invalid(cfg({ figma: { Home: "a.html" } }, { figma: ["1920"] }))).toBeNull();
    expect(invalid(cfg({ figma: { Home: "a.html", Nope: "b.html" } }))).toMatch(/names page "Nope"/u);
    expect(invalid(cfg({ figma: { Home: "a.html" } }, { figma: ["1280"] }))).toMatch(/lists viewport "1280"/u);
    expect(invalid(cfg({ figma: { Home: "a.html" } }, { ghost: ["1920"] }))).toMatch(/isn't a source/u);
  });
});

describe("a source on a page at a width", () => {
  it("has the URL it names for the page, or nothing for a page it lacks or leaves blank", () => {
    expect(sourceFrom({ Home: "h.html" }, "Home")).toBe("h.html");
    expect(sourceFrom({ Home: "h.html" }, "Profile")).toBeNull();
    expect(sourceFrom({ Home: " " }, "Home")).toBeNull();
    expect(sourceFrom(undefined, "Home")).toBeNull();
  });
  it("exists at every width, or only the listed ones the comparison captures", () => {
    const cfg = normalize({ pages: { P: {} }, sources: { a: { P: "x" }, b: { P: "y" } }, viewports: ["1920", "1280", "390"], widths: { b: ["1920", "1000"] } });
    expect(sourceViewports(cfg, "a")).toEqual(["1920", "1280", "390"]);
    expect(sourceViewports(cfg, "b")).toEqual(["1920"]);
  });
});

describe("due", () => {
  const full = (from: string) => ({ Page: { desktop: { from }, phone: { from } } });
  const have = { before: full("https://a.example/p/"), after: full("https://b.example/p/") };
  it("keeps every capture that is already taken", () => {
    expect(due(base(), have, same)).toEqual([]);
  });
  it("captures a new source, one missing a width, and one whose URL changed", () => {
    expect(due(base(), { before: { Page: { desktop: have.before.Page.desktop } } }, same).map((j) => `${j.source}·${j.viewport}`)).toEqual(["before·phone", "after·desktop", "after·phone"]);
    const moved = normalize({ pages: { Page: {} }, sources: { before: { Page: "https://a.example/p/" }, after: { Page: "https://c.example/p/" } } });
    expect(due(moved, have, same).map((j) => j.source)).toEqual(["after", "after"]);
  });
  it("captures everything with all, and one source with source", () => {
    expect(due(base(), have, same, { all: true })).toHaveLength(4);
    expect(due(base(), have, same, { source: "after" }).map((j) => [j.source, j.viewport])).toEqual([["after", "desktop"], ["after", "phone"]]);
  });
  it("captures each page of each source at the widths the source has, and skips a page it lacks", () => {
    const cfg = normalize({
      pages: { Home: {}, Profile: {} },
      viewports: ["1920", "390"],
      sources: { figma: { Home: "h.html" }, local: { Home: "http://l/", Profile: "http://l/me" } },
      widths: { figma: ["1920"] },
    });
    expect(due(cfg, {}, same).map((j) => `${j.source}·${j.page}·${j.viewport}`)).toEqual(["figma·Home·1920", "local·Home·1920", "local·Home·390", "local·Profile·1920", "local·Profile·390"]);
  });
});

describe("allowedOrigin", () => {
  it("lets only the viz server's pages change a comparison", () => {
    expect(allowedOrigin("http://127.0.0.1:5180")).toBe(true);
    expect(allowedOrigin("https://evil.example")).toBe(false);
    expect(allowedOrigin(undefined)).toBe(false);
  });
});
