import { describe, expect, it } from "vitest";
import { dataScript, driftOf, endpointImages, fileName, fitQuality, neutral, packImages, qualitiesAt } from "../lib/export.ts";
import type { ViewData } from "../lib/history.ts";

// A comparison as the viz page's data.js holds it, with every local detail a real run writes.
const shot = (img: string, from: string) => ({ img, w: 1920, h: 900, from, at: "2026-12-06T10:00:00.000Z", run: "2026-12-06T10:00:00.000Z" });
const fixture = (): ViewData => ({
  name: "pr-12-home",
  tool: "/Users/someone/Code/ai-setup/skills/visual-diff-viz/scripts/compare.ts",
  configFile: "/Users/someone/.agents/state/visual-diff-viz/pr-12-home/compare.json",
  pages: ["Home"],
  sources: ["mockup", "branch"],
  viewports: ["1920"],
  shots: {
    "mockup@1": { Home: { "1920": shot("img/mockup.jpg", "file:///Users/someone/Downloads/Home%20mockup.html") } },
    "branch@1": { Home: { "1920": { ...shot("img/a.jpg", "http://localhost:5201/"), commit: { index: 1, sha: "abc", subject: "Header colour" } } } },
    "branch@2": { Home: { "1920": { ...shot("img/b.jpg", "http://localhost:5201/"), commit: { index: 2, sha: "def", subject: "Footer links" } } } },
    "branch@3": { Home: { "1920": { ...shot("img/c.jpg", "http://localhost:5201/"), commit: { index: 3, sha: "123", subject: "Card copy" } } } },
  },
  sections: {},
  rows: { Home: { "1920": [{ key: "header", label: "Header", depth: 0 }] } } as unknown as ViewData["rows"],
  runs: {},
  notes: {},
  focus: null,
  config: {
    pages: { Home: { bands: {}, regions: [] } },
    sources: { mockup: { Home: "~/Downloads/Home mockup.html" }, branch: { Home: "http://localhost:5201/" } },
    widths: {},
    ranges: { branch: { repo: "/Users/someone/.agents/state/app", base: "abc", head: "main", serve: "npx vite --port 5201", link: ["node_modules"], worktree: "~/.agents/state/visual-diff-viz/pr-12-home/worktree", commitUrl: "https://git.example.com/app/-/commit/{sha}" } },
    pairs: {},
    viewports: ["1920"],
    headings: "h1, h2",
    notes: {},
    agentNote: "written by an agent", // a key the viewer doesn't know
  },
});

describe("an export's data", () => {
  // b.jpg and c.jpg are the same picture: a commit that changed nothing on the page.
  const files: Record<string, string> = { "img/mockup.jpg": "data:image/jpeg;base64,AAAA", "img/a.jpg": "data:image/jpeg;base64,BBBB", "img/b.jpg": "data:image/jpeg;base64,CCCC", "img/c.jpg": "data:image/jpeg;base64,CCCC" };
  const out = (): string => {
    const { data, images } = packImages(neutral(fixture()), (img) => files[img] ?? "");
    return dataScript(data, images);
  };

  it("holds nothing of this machine, its user or the tool", () => {
    for (const bad of [/\/Users\//iu, /\.agents/iu, /ai-setup/iu, /claude/iu, /agent/iu]) expect(out()).not.toMatch(bad);
  });

  it("keeps what the viewer needs: names, commits, URLs, a local file by its name, a range's commit links", () => {
    const d = neutral(fixture());
    expect(d.shots["mockup@1"]?.["Home"]?.["1920"]?.from).toBe("file:///Home%20mockup.html");
    expect(d.shots["branch@2"]?.["Home"]?.["1920"]).toMatchObject({ from: "http://localhost:5201/", commit: { subject: "Footer links" } });
    expect(d.config).toMatchObject({ sources: { mockup: { Home: "file:///Home%20mockup.html" } }, ranges: { branch: { commitUrl: "https://git.example.com/app/-/commit/{sha}" } } });
    expect(Object.keys(d).toSorted()).toEqual(["config", "focus", "name", "notes", "pages", "rows", "runs", "sections", "shots", "sources", "viewports"]);
  });

  it("stores each distinct image once, and every shot still gets its own picture", () => {
    const { data, images } = packImages(neutral(fixture()), (img) => files[img] ?? "");
    expect(images).toHaveLength(3);
    const w = {} as { VISUAL_DIFF?: ViewData };
    new Function("window", dataScript(data, images))(w);
    const img = (k: string): string | undefined => w.VISUAL_DIFF?.shots[k]?.["Home"]?.["1920"]?.img;
    expect([img("mockup@1"), img("branch@1"), img("branch@2"), img("branch@3")]).toEqual(["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB", "data:image/jpeg;base64,CCCC", "data:image/jpeg;base64,CCCC"]);
  });

  it("as tiles (a fitted copy), points each shot at its tile map and carries the sheets", () => {
    const { data, images } = packImages(neutral(fixture()), (img) => files[img] ?? "");
    const tiles = { size: 64, perRow: 32, perSheet: 1024, sheets: ["data:image/webp;base64,SSSS"], maps: images.map(() => ({ w: 1920, h: 900, slots: [0] })) };
    const w = {} as { VISUAL_DIFF?: ViewData; VISUAL_DIFF_TILES?: typeof tiles };
    new Function("window", dataScript(data, images, tiles))(w);
    const img = (k: string): string | undefined => w.VISUAL_DIFF?.shots[k]?.["Home"]?.["1920"]?.img;
    expect([img("mockup@1"), img("branch@1"), img("branch@2"), img("branch@3")]).toEqual(["tiles:0", "tiles:1", "tiles:2", "tiles:2"]);
    expect(w.VISUAL_DIFF_TILES).toEqual(tiles);
    expect(dataScript(data, images, tiles)).not.toContain("AAAA"); // the whole images stay out
  });

  it("can't close its own script tag", () => {
    const d = fixture();
    d.notes = { Header: "</script><b>" };
    expect(dataScript(d, [])).not.toContain("</script");
  });

  it("names a file by its file name whatever form it came in", () => {
    expect(fileName("file:///Users/x/a%20b.html")).toBe("file:///a%20b.html");
    expect(fileName("/Users/x/a b.png")).toBe("file:///a%20b.png");
    expect(fileName("https://example.com/Users/x")).toBe("https://example.com/Users/x");
  });
});

describe("fitQuality", () => {
  // Size grows with quality: 100 KB a point.
  const sized = () => {
    const asked: number[] = [];
    return { asked, at: async (q: number) => (asked.push(q), q * 100_000) };
  };

  it("finds the highest quality that fits", async () => {
    const s = sized();
    expect(await fitQuality(s.at, 4_250_000)).toEqual({ quality: 42, bytes: 4_200_000 });
    expect(s.asked.length).toBeLessThanOrEqual(8);
  });

  it("takes the ceiling when everything fits", async () => {
    expect(await fitQuality(sized().at, 1e9)).toEqual({ quality: 90, bytes: 9_000_000 });
  });

  it("says when even the floor doesn't fit, with the best size reached", async () => {
    expect(await fitQuality(sized().at, 1_000_000)).toEqual({ quality: null, bytes: 2_000_000 });
  });

  it("only returns a quality that was measured to fit, even when size isn't quite monotonic", async () => {
    const bumpy = async (q: number): Promise<number> => (q === 55 ? 9e9 : q * 100_000);
    const fit = await fitQuality(bumpy, 6_000_000);
    expect(fit.quality).not.toBeNull();
    expect(await bumpy(fit.quality ?? 0)).toBeLessThanOrEqual(6_000_000);
  });
});

describe("driftOf", () => {
  it("lists each part's % before and after, by its label, biggest move first", () => {
    const rows = { Home: { "1920": [{ key: "nav", label: "Nav", depth: 0 }] } } as unknown as ViewData["rows"];
    const drift = driftOf(rows, { Home: { "1920": { __page: 7.2, nav: 8.1, gone: null } } }, { Home: { "1920": { __page: 7.3, nav: 9.9, gone: 1 } } });
    expect(drift.map((d) => [d.label, d.before, d.after])).toEqual([
      ["Nav", 8.1, 9.9],
      ["Whole page", 7.2, 7.3],
    ]);
  });
});

describe("an export with history at some widths, and a quality per kind of image", () => {
  // As commitCopy writes it: history at 1920 (each commit masked, its parent a ~p copy), only before and proposed at 390.
  const s = (img: string, extra: object = {}) => ({ ...shot(img, "http://localhost:5201/"), ...extra });
  const c = (index: number) => ({ commit: { index, sha: `s${index}`, subject: `c${index}` } });
  const packed = {
    ...fixture(),
    viewports: ["1920", "390"],
    historyWidths: ["1920"],
    shots: {
      "mockup@1": { Home: { "1920": s("#I0") } },
      "branch@0": { Home: { "1920": s("#I1", c(0)), "390": s("#I5", c(0)) } },
      "branch@1": { Home: { "1920": s("#I2", { commit: { ...c(1).commit, parent: "branch@1~p" } }) } },
      "branch@1~p": { Home: { "1920": s("#I3", { label: "base" }) } },
      "branch@2": { Home: { "1920": s("#I4", c(2)), "390": s("#I6", c(2)) } },
    },
  } as unknown as ViewData;

  it("keeps the history widths for the viewer", () => {
    expect(neutral(packed).historyWidths).toEqual(["1920"]);
  });

  it("counts the design, before and proposed as endpoints at every width, and a commit's parts and its parent's as history", () => {
    expect([...endpointImages(packed)].toSorted()).toEqual([0, 1, 4, 5, 6]);
  });

  it("fixes the endpoints' quality and searches the history's, or ties them by a ratio", () => {
    expect(qualitiesAt(20, { endpoint: 42 })).toEqual({ endpoint: 42, history: 20 });
    expect(qualitiesAt(50, {})).toEqual({ endpoint: 50, history: 50 });
    expect(qualitiesAt(60, { ratio: 0.5 })).toEqual({ endpoint: 60, history: 30 });
    expect(qualitiesAt(30, { ratio: 0.5 })).toEqual({ endpoint: 30, history: 20 }); // never under the floor
  });

  // Sizes like the ReAdvantage export: 1.24 MB of viewer, endpoints 57 KB a quality point, history 300 KB a point.
  const size = (q: { endpoint: number; history: number }): number => 1_240_000 + q.endpoint * 57_000 + q.history * 300_000;
  it("fits: the highest history quality beside endpoints at 42, and reports both", async () => {
    const fit = await fitQuality(async (q) => size(qualitiesAt(q, { endpoint: 42 })), 10_485_760);
    expect(fit.quality).toBe(22); // (10,485,760 − 1,240,000 − 42 × 57,000) / 300,000 = 22.8
    expect(qualitiesAt(fit.quality ?? 0, { endpoint: 42 })).toEqual({ endpoint: 42, history: 22 });
  });

  it("can't fit: says so, with the size at the history floor", async () => {
    expect(await fitQuality(async (q) => size(qualitiesAt(q, { endpoint: 90 })), 10_485_760)).toEqual({ quality: null, bytes: 1_240_000 + 90 * 57_000 + 20 * 300_000 });
  });
});
