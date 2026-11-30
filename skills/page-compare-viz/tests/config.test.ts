import { describe, expect, it } from "vitest";
import { allowedOrigin, due, invalid, normalize } from "../lib/config.ts";

const base = () => normalize({ path: "/p/", sources: { before: "https://a.example", after: "https://b.example" } });

describe("normalize", () => {
  it("fills every field a hand-written file leaves out", () => {
    const c = normalize({ sources: { a: "x", b: "y" } });
    expect(c).toEqual({ path: "", sources: { a: "x", b: "y" }, pairs: {}, viewports: ["desktop", "phone"], headings: "h1, h2", notes: {} });
  });
  it("turns an old snapshot into a source of its own and drops the live list", () => {
    const c = normalize({
      sources: { before: "https://a.example", after: "https://b.example" },
      live: ["after"],
      snapshots: { "after @ Nov 22": { of: "after", at: "2026-11-22T14:51:58Z" } },
    });
    expect(c.sources).toEqual({ before: "https://a.example", after: "https://b.example", "after @ Nov 22": "https://b.example" });
    expect(c).not.toHaveProperty("live");
    expect(c).not.toHaveProperty("snapshots");
  });
});

describe("invalid", () => {
  it("accepts a plain before/after", () => {
    expect(invalid(base())).toBeNull();
  });
  it("rejects one source, a source with no URL and an unknown viewport", () => {
    expect(invalid({ ...base(), sources: { after: "x" } })).toMatch(/at least two/u);
    expect(invalid({ ...base(), sources: { before: "", after: "x" } })).toMatch(/needs a URL/u);
    expect(invalid({ ...base(), viewports: ["tablet"] })).toMatch(/unknown viewport/u);
  });
});

describe("due", () => {
  const url = (from: string) => `${from}/p/`;
  const full = (from: string) => ({ desktop: { from: url(from) }, phone: { from: url(from) } });
  const have = { before: full("https://a.example"), after: full("https://b.example") };
  it("keeps every source that is already captured", () => {
    expect(due(base(), have, url)).toEqual([]);
  });
  it("captures a new source, one missing a viewport, and one whose URL changed", () => {
    expect(due(base(), { before: { desktop: have.before.desktop } }, url)).toEqual(["before", "after"]);
    expect(due({ ...base(), sources: { before: "https://a.example", after: "https://c.example" } }, have, url)).toEqual(["after"]);
  });
  it("captures everything with all", () => {
    expect(due(base(), have, url, true)).toEqual(["before", "after"]);
  });
});

describe("allowedOrigin", () => {
  it("lets only the viz server's pages change a comparison", () => {
    expect(allowedOrigin("http://127.0.0.1:5180")).toBe(true);
    expect(allowedOrigin("https://evil.example")).toBe(false);
    expect(allowedOrigin(undefined)).toBe(false);
  });
});
