import { describe, expect, it } from "vitest";
import { assignRuns, boxesOf, commitItems, excludeCommits, exportBoxes, exportedCommits, exportedParent, imagesOf, latestShots, prune, subsetData, upgradeManifest, type Manifest, type Shot, type ViewData } from "../lib/history.ts";
import { displayName, historyKeys, isExportedParent, keyOf, parseKey, timeLabel } from "../template/history.ts";

const shot = (run: string, extra: Partial<Shot> = {}): Shot => ({ img: `/s/${run}.jpg`, w: 1920, h: 1000, headings: [], boxes: {}, at: run, run, from: "u", ...extra });
const at = (h: number, m = 0, day = 4) => new Date(2026, 11, day, h, m).toISOString();

describe("keys", () => {
  it("round-trip, even when a source's name has an @", () => {
    expect(parseKey(keyOf("figma", "2026-12-04T10:00:00.000Z"))).toEqual({ source: "figma", run: "2026-12-04T10:00:00.000Z" });
    expect(parseKey(keyOf("after @ Nov 22", "2026-12-04T10:00:00.000Z")).source).toBe("after @ Nov 22");
  });
});

describe("timeLabel and displayName", () => {
  const now = new Date(2026, 11, 4, 18, 0);
  it("is just the time today, or when every neighbour is the same day, else with the date", () => {
    expect(timeLabel(at(16, 30), [], now, "en-US")).toBe("4:30 PM");
    expect(timeLabel(at(16, 30, 3), [at(9, 0, 3)], now, "en-US")).toBe("4:30 PM");
    expect(timeLabel(at(16, 30, 3), [at(9, 0, 3), at(9, 0, 4)], now, "en-US")).toBe("Dec 3, 4:30 PM");
  });
  it("adds the seconds when two captures fall in one minute", () => {
    const a = new Date(2026, 11, 4, 16, 30, 5).toISOString();
    const b = new Date(2026, 11, 4, 16, 30, 40).toISOString();
    expect(timeLabel(a, [a, b], now, "en-US")).toBe("4:30:05 PM");
    expect(timeLabel(b, [a, b], now, "en-US")).toBe("4:30:40 PM");
    expect(timeLabel(a, [a], now, "en-US")).toBe("4:30 PM");
  });
  it("names a latest capture by its source, and any other with its time", () => {
    const [a, b] = [keyOf("figma", at(10)), keyOf("figma", at(16, 30))];
    const latest = { figma: b };
    expect(displayName(b, [b], latest, now, "en-US")).toBe("figma");
    expect(displayName(b, [a, b], latest, now, "en-US")).toBe("figma · 4:30 PM");
    expect(displayName(a, [a], latest, now, "en-US")).toBe("figma · 10:00 AM");
    expect(displayName(keyOf("figma", at(10, 0, 3)), [keyOf("figma", at(10, 0, 3)), b], latest, now, "en-US")).toBe("figma · Dec 3, 10:00 AM");
  });
});

describe("assignRuns", () => {
  it("puts captures close together in one run, named by its first", () => {
    const t = (min: number) => new Date(Date.UTC(2026, 11, 4, 3, min)).toISOString();
    expect(assignRuns([t(21), t(0), t(1), t(22), t(2)])).toEqual([t(21), t(0), t(0), t(21), t(0)]);
    expect(assignRuns([t(0), t(30)])).toEqual([t(0), t(30)]);
  });
});

describe("upgradeManifest", () => {
  const old = (at1: string, at2: string) => ({ img: "/s/a.jpg", w: 1, h: 1, headings: [], boxes: {}, at: at2, from: "u", prev: { img: "/s/a.prev.jpg", w: 1, h: 1, headings: [], boxes: {}, at: at1, from: "u" } });
  it("turns a shot and its previous into a list, oldest first, with runs", () => {
    const m = upgradeManifest({ figma: { Home: { "1920": old("2026-12-04T03:00:00.000Z", "2026-12-04T11:00:00.000Z") } } }, "Home");
    const list = m["figma"]?.["Home"]?.["1920"] ?? [];
    expect(list.map((s) => [s.img, s.run])).toEqual([["/s/a.prev.jpg", "2026-12-04T03:00:00.000Z"], ["/s/a.jpg", "2026-12-04T11:00:00.000Z"]]);
  });
  it("puts a pageless manifest under the first page, and leaves a current one alone", () => {
    const flat = upgradeManifest({ s: { "1920": { ...old("2026-12-04T03:00:00.000Z", "2026-12-04T03:01:00.000Z"), prev: undefined } } }, "Page");
    expect(Object.keys(flat["s"] ?? {})).toEqual(["Page"]);
    const again = upgradeManifest(JSON.parse(JSON.stringify(flat)), "Page");
    expect(again).toEqual(flat);
  });
});

describe("latestShots and prune", () => {
  const man = (): Manifest => ({ figma: { Home: { "1920": [shot("2026-12-01T10:00:00Z"), shot("2026-12-02T10:00:00Z"), shot("2026-12-03T10:00:00Z")] } }, local: { Home: { "1920": [shot("2026-12-01T10:00:00Z")] } } });
  it("finds the newest of each", () => {
    expect(latestShots(man())["figma"]?.["Home"]?.["1920"]?.run).toBe("2026-12-03T10:00:00Z");
  });
  it("drops older captures of one source, and named runs, but never the newest or other sources", () => {
    const a = prune(man(), { source: "figma", before: "2026-12-03T00:00:00Z" });
    expect(a.man.figma?.Home?.["1920"]?.map((s) => s.run)).toEqual(["2026-12-03T10:00:00Z"]);
    expect(a.removed).toHaveLength(2);
    expect(a.man.local?.Home?.["1920"]).toHaveLength(1);
    const b = prune(man(), { source: "figma", runs: ["2026-12-02T10:00:00Z", "2026-12-03T10:00:00Z"] });
    expect(b.man.figma?.Home?.["1920"]?.map((s) => s.run)).toEqual(["2026-12-01T10:00:00Z", "2026-12-03T10:00:00Z"]);
    expect(prune(man(), { source: "local", before: "2030-01-01T00:00:00Z" }).removed).toEqual([]);
  });
});

describe("subsetData", () => {
  const sec = (key: string) => [{ key, label: key, top: 0, height: 10 }];
  const item = (src: string, run: string, ...vps: string[]) => [keyOf(src, run), { Home: Object.fromEntries(vps.map((v) => [v, { img: `img/${src}-${run}-${v}.jpg`, w: 1, h: 1, from: "u", at: run, run }])) }] as const;
  const mk = (): ViewData => {
    const items = [item("figma", "r1", "1920"), item("figma", "r2", "1920"), item("local", "r1", "1920", "390"), item("local", "r2", "1920", "390")];
    return {
      pages: ["Home", "Other"], sources: ["figma", "local"], viewports: ["1920", "390"], name: "x",
      shots: Object.fromEntries(items),
      sections: Object.fromEntries(items.map(([k, p]) => [k, { Home: Object.fromEntries(Object.keys(p.Home).map((v) => [v, sec(k.startsWith("figma") ? "a" : "b")])) }])),
      rows: {}, runs: {},
    };
  };
  it("keeps the newest of each source, and the ticked captures", () => {
    const s = subsetData(mk(), { keys: [keyOf("figma", "r1")] });
    expect(Object.keys(s.shots).sort()).toEqual([keyOf("figma", "r1"), keyOf("figma", "r2"), keyOf("local", "r2")].sort());
    expect(s.runs).toEqual({ figma: ["r1", "r2"], local: ["r2"] });
    expect(s.rows["Home"]?.["1920"]?.map((r) => r.key).sort()).toEqual(["a", "b"]);
  });
  it("keeps every capture with history, and cuts pages and widths", () => {
    expect(Object.keys(subsetData(mk(), { history: true }).shots)).toHaveLength(4);
    const s = subsetData(mk(), { pages: ["Home"], viewports: ["390"] });
    expect(s.pages).toEqual(["Home"]);
    expect(s.viewports).toEqual(["390"]);
    expect(Object.keys(s.shots)).toEqual([keyOf("local", "r2")]);
    expect(s.sources).toEqual(["local"]);
    expect(imagesOf(s)).toEqual(["img/local-r2-390.jpg"]);
  });
});

describe("commit items in an export", () => {
  const sh = (run: string, index: number, parent?: string) => ({ img: "i", w: 1, h: 1, from: "u", at: run, run, commit: { index, sha: "s", subject: `c${index === 5 ? 2 : index}`, ...(parent ? { parent } : {}) } });
  const data = {
    shots: {
      "branch@r1": { Home: { "1920": sh("r1", 1) } },
      "branch@r2": { Home: { "1920": sh("r2", 2, "branch@r1") } },
      "branch@r3": { Home: { "1920": sh("r3", 2, "branch@r1") } }, // the same commit, captured again
      "figma@r1": { Home: { "1920": { img: "i", w: 1, h: 1, from: "u", at: "r1", run: "r1" } } },
    },
  };
  it("lists each commit once, as its newest capture, in range order, with the item to compare with", () => {
    expect(commitItems(data, "Home", "1920")).toEqual([{ index: 1, key: "branch@r1", parent: null }, { index: 2, key: "branch@r3", parent: "branch@r1" }]);
    expect(commitItems(data, "Home", "390")).toEqual([]);
  });
  it("counts a commit with the same message as the same commit when the branch was rebuilt: the newer capture, at its new place", () => {
    const rebuilt = { shots: { ...data.shots, "branch@r4": { Home: { "1920": sh("r4", 5, "branch@r1") } } } };
    const moved = { shots: { ...rebuilt.shots, "branch@r4": { Home: { "1920": { ...sh("r4", 5, "branch@r1"), commit: { index: 5, sha: "new", subject: "c2", parent: "branch@r1" } } } } } };
    expect(commitItems(moved, "Home", "1920").map((c) => [c.index, c.key])).toEqual([[1, "branch@r1"], [5, "branch@r4"]]);
  });
  it("keeps the boxes of the named parts, clipped to the picture, and a column's width", () => {
    const sections = [{ key: "a", label: "a", top: 10, height: 50 }, { key: "b", label: "b", top: 100, height: 500, x: 20, w: 300 }, { key: "c", label: "c", top: 0, height: 5 }];
    expect(boxesOf(sections, ["a", "b"], { w: 1000, h: 400 })).toEqual([[0, 10, 1000, 50], [20, 100, 300, 300]]);
    expect(boxesOf(sections, [], { w: 1000, h: 400 })).toEqual([]);
    expect(exportedParent("branch@r1")).toBe("branch@r1~p");
  });
  it("keeps before and proposed whole in a commit export, so the overview never shows a blank page", () => {
    const items = [{ index: 0, key: "branch@base" }, { index: 1, key: "branch@c1" }, { index: 2, key: "branch@c2" }];
    const sections = [{ key: "a", label: "a", top: 10, height: 50 }];
    const size = { w: 1000, h: 400 };
    expect(exportBoxes(items, "branch@base", sections, [], size)).toEqual([[0, 0, 1000, 400]]);
    expect(exportBoxes(items, "branch@c2", sections, [], size)).toEqual([[0, 0, 1000, 400]]);
    expect(exportBoxes(items, "branch@c1", sections, ["a"], size)).toEqual([[0, 10, 1000, 50]]);
    expect(exportBoxes(items, "branch@c1", sections, [], size)).toEqual([]);
  });
});

describe("History in an exported commit copy", () => {
  it("lists the real captures, not the parent copies an export makes of each commit's parent", () => {
    const keys = ["figma@1", "branch@2", exportedParent("branch@2"), "branch@3", exportedParent("branch@3")];
    expect(historyKeys(keys, () => true)).toEqual(["figma@1", "branch@2", "branch@3"]);
    expect(historyKeys(keys, (k) => k.startsWith("branch"))).toEqual(["branch@2", "branch@3"]);
    expect(isExportedParent(exportedParent("branch@2"))).toBe(true);
  });

  it("lists commits in commit order, so one recaptured later stays in its place", () => {
    const commit: Record<string, number> = { "branch@1": 0, "branch@2": 1, "branch@3": 3, "branch@4": 2 }; // #2 recaptured last
    const keys = ["figma@0", "branch@1", "branch@2", "branch@3", "branch@4"];
    expect(historyKeys(keys, () => true, (k) => commit[k])).toEqual(["figma@0", "branch@1", "branch@2", "branch@4", "branch@3"]);
    expect(historyKeys(keys, () => true)).toEqual(keys); // no commits: capture order, as before
  });
});

describe("excludeCommits", () => {
  const c = (index: number, sha: string, subject: string): Partial<Shot> => ({ commit: { index, sha, subject } });
  const man: Manifest = {
    figma: { Home: { "1920": [shot("f1")] } },
    branch: {
      Home: { "1920": [shot("r0", c(0, "0dbbb07", "(base) x")), shot("r1", c(1, "af4c5bb7", "chore: ignore the JUnit file")), shot("r2", c(2, "5e38f4f", "chore: remove the unused copy")), shot("r3", c(3, "debdc1d", "fix: 404 link"))] },
      Profile: { "390": [shot("r2", c(2, "5e38f4f", "chore: remove the unused copy"))] },
    },
  };
  const subjects = (m: Manifest, page = "Home", vp = "1920") => m["branch"]?.[page]?.[vp]?.map((s) => `${s.commit?.index} ${s.commit?.subject}`);

  it("leaves out a commit named by the start of its SHA, and numbers the rest as the merge request does", () => {
    const out = excludeCommits(man, { branch: ["af4c5bb"] });
    expect(subjects(out)).toEqual(["0 (base) x", "1 chore: remove the unused copy", "2 fix: 404 link"]);
    expect(subjects(out, "Profile", "390")).toEqual(["1 chore: remove the unused copy"]); // renumbered on every page and width
    expect(out["figma"]).toEqual(man["figma"]);
  });

  it("takes a message too, never leaves out the base, and leaves the manifest as it was", () => {
    expect(subjects(excludeCommits(man, { branch: ["fix: 404 link", "0dbbb07"] }))).toEqual(["0 (base) x", "1 chore: ignore the JUnit file", "2 chore: remove the unused copy"]);
    expect(subjects(excludeCommits(man, {}))).toEqual(subjects(man));
    expect(man["branch"]?.["Home"]?.["1920"]).toHaveLength(4);
  });
});

describe("exportedCommits", () => {
  const items = [0, 1, 2, 3].map((index) => ({ index, key: `b@${index}` }));
  it("keeps every commit at a history width, and only before and proposed at the others", () => {
    expect(exportedCommits(items, true)).toEqual(items);
    expect(exportedCommits(items, false).map((c) => c.index)).toEqual([0, 3]);
    expect(exportedCommits(items.slice(1), false).map((c) => c.index)).toEqual([3]); // no baseline captured
  });
});
