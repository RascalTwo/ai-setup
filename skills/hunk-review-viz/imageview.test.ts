// imageview.test.ts — the arithmetic of the changed-image compare: modes, lining up two sizes, zoom and pan.
import { describe, expect, it } from "vitest";
import {
  MAX_ZOOM,
  diffScale,
  fitScale,
  layout,
  newCard,
  nextMode,
  panBy,
  parseMode,
  pctLabel,
  place,
  setSplit,
  sizeNote,
  stepZoom,
  zoomTo,
} from "./template/imageview.ts";

const stage = { w: 800, h: 400 };

describe("mode", () => {
  it("cycles side, flip, swipe, diff and back, and reads anything else as side by side", () => {
    expect(["side", "flip", "swipe", "diff", "side"].map((m) => nextMode(parseMode(m)))).toEqual([
      "flip",
      "swipe",
      "diff",
      "side",
      "flip",
    ]);
    for (const bad of [null, undefined, "", "Flip", "zoom"]) expect(parseMode(bad)).toBe("side");
  });
});

describe("layout", () => {
  it("keeps each side's own pixels when the sizes are the same or matching is off", () => {
    expect(layout({ w: 100, h: 50 }, { w: 100, h: 50 }, true)).toEqual({
      full: { w: 100, h: 50 },
      scale: { before: 1, after: 1 },
    });
    expect(layout({ w: 1200, h: 800 }, { w: 600, h: 400 }, false)).toEqual({
      full: { w: 1200, h: 800 },
      scale: { before: 1, after: 1 },
    });
  });
  it("scales the smaller side up to the larger's width when matching, so a resize's blur shows", () => {
    expect(layout({ w: 1200, h: 800 }, { w: 600, h: 400 }, true)).toEqual({
      full: { w: 1200, h: 800 },
      scale: { before: 1, after: 2 },
    });
    expect(layout({ w: 300, h: 100 }, { w: 1200, h: 400 }, true).scale).toEqual({
      before: 4,
      after: 1,
    });
  });
  it("makes room for a side that is taller once scaled, and copes with one side not loaded yet", () => {
    expect(layout({ w: 100, h: 100 }, { w: 200, h: 50 }, true).full).toEqual({ w: 200, h: 200 });
    expect(layout(undefined, { w: 640, h: 480 }, true)).toEqual({
      full: { w: 640, h: 480 },
      scale: { before: 1, after: 1 },
    });
    expect(layout(undefined, undefined, true).full).toEqual({ w: 0, h: 0 });
  });
});

describe("sizeNote", () => {
  it("says nothing for equal sizes and names the real sizes and the enlargement for a resize", () => {
    expect(sizeNote({ w: 10, h: 10 }, { w: 10, h: 10 }, true)).toBe("");
    expect(sizeNote(undefined, { w: 10, h: 10 }, true)).toBe("");
    expect(sizeNote({ w: 1200, h: 800 }, { w: 600, h: 400 }, true)).toBe(
      "1200×800 px before, 600×400 px after: shown at the same size, after enlarged 2×",
    );
    expect(sizeNote({ w: 1200, h: 800 }, { w: 600, h: 400 }, false)).toBe(
      "1200×800 px before, 600×400 px after: each shown at its own pixels",
    );
  });
});

describe("zoom", () => {
  const full = { w: 1920, h: 1080 };
  it("fits the whole picture without ever enlarging past true pixels", () => {
    expect(fitScale(full, stage)).toBeCloseTo(400 / 1080);
    expect(fitScale({ w: 100, h: 50 }, stage)).toBe(1);
    expect(place(newCard(), full, stage).k).toBeCloseTo(400 / 1080);
  });
  it("centres a picture that is smaller than the stage", () => {
    expect(place(newCard(), { w: 100, h: 50 }, stage)).toEqual({ k: 1, tx: 350, ty: 175 });
  });
  it("zooms to true pixels about the pointer, which keeps the picture point under it", () => {
    const before = place(newCard(), full, stage);
    const px = 500;
    const py = 200;
    const at = { x: (px - before.tx) / before.k, y: (py - before.ty) / before.k };
    const c = zoomTo(newCard(), full, stage, 1, px, py);
    const now = place(c, full, stage);
    expect(now.k).toBe(1);
    expect((px - now.tx) / now.k).toBeCloseTo(at.x);
    expect((py - now.ty) / now.k).toBeCloseTo(at.y);
  });
  it("goes back to fit when zoomed out to it, and never past either end", () => {
    const zoomed = zoomTo(newCard(), full, stage, 2, 0, 0);
    expect(zoomTo(zoomed, full, stage, 0.01, 0, 0).zoom).toBeNull();
    expect(zoomTo(newCard(), full, stage, 1000, 0, 0).zoom).toBe(MAX_ZOOM);
  });
  it("steps in and out, stopping at true pixels on the way", () => {
    let c = newCard(); // fit is 0.37: 0.37 -> 0.55 -> 0.83 -> 1 (not 1.25) -> 1.5
    const ks: number[] = [];
    for (let i = 0; i < 4; i++) {
      c = stepZoom(c, full, stage, 1, 400, 200);
      ks.push(Number(place(c, full, stage).k.toFixed(2)));
    }
    expect(ks).toEqual([0.56, 0.83, 1, 1.5]);
    c = stepZoom(c, full, stage, -1, 400, 200); // 1.5 -> 1 (not 1.0), then 1 -> 0.67 -> 0.44 -> below fit: fit
    expect(place(c, full, stage).k).toBe(1);
    c = stepZoom(stepZoom(c, full, stage, -1, 400, 200), full, stage, -1, 400, 200);
    expect(place(c, full, stage).k).toBeCloseTo(0.44, 2);
    expect(stepZoom(c, full, stage, -1, 400, 200).zoom).toBeNull();
  });
});

describe("pan", () => {
  const full = { w: 1920, h: 1080 };
  it("does nothing at fit, moves with the pointer when zoomed, and stops at the edges", () => {
    expect(panBy(newCard(), full, stage, 50, 50)).toEqual(newCard());
    const c = zoomTo(newCard(), full, stage, 1, 0, 0);
    expect(c.x).toBe(0);
    const moved = panBy(c, full, stage, -100, -30); // drag left and up: the view moves right and down
    expect([moved.x, moved.y]).toEqual([100, 30]);
    const far = panBy(c, full, stage, -99999, -99999);
    expect([far.x, far.y]).toEqual([1920 - 800, 1080 - 400]);
    expect(panBy(c, full, stage, 99999, 99999)).toMatchObject({ x: 0, y: 0 });
  });
});

describe("the rest", () => {
  it("clamps the divider into the picture", () => {
    expect(setSplit(newCard(), -0.5).split).toBe(0);
    expect(setSplit(newCard(), 0.3).split).toBe(0.3);
    expect(setSplit(newCard(), 7).split).toBe(1);
  });
  it("compares a big picture at a size a tab can hold, and a small one as it is", () => {
    expect(diffScale({ w: 1920, h: 1080 })).toBe(1);
    const k = diffScale({ w: 6000, h: 4000 });
    expect(k).toBeCloseTo(Math.sqrt(4_000_000 / 24_000_000));
    expect(6000 * k * 4000 * k).toBeLessThanOrEqual(4_000_000 + 1);
  });
  it("labels a % different, small ones too", () => {
    expect([0, 0.03, 0.4, 12.34, 87.6].map(pctLabel)).toEqual([
      "0%",
      "<0.1%",
      "0.4%",
      "12%",
      "88%",
    ]);
  });
});
