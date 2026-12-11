import { describe, expect, it } from "vitest";
import {
  CLICK_PX,
  dragView,
  isClick,
  isWhole,
  MIN_SIDE,
  panView,
  parseView,
  scaleLabel,
  within,
  zoomView,
} from "../kit/src/view-math.ts";

const full = { w: 1000, h: 800 };

describe("within", () => {
  it("pulls a view back inside the part and rounds it", () => {
    expect(within([900, 700, 300, 300], full)).toEqual([700, 500, 300, 300]);
    expect(within([-5, -5, 100.4, 100.6], full)).toEqual([0, 0, 100, 101]);
    expect(within([0, 0, 5000, 5000], full)).toEqual([0, 0, 1000, 800]);
  });
});

describe("zoomView", () => {
  it("magnifies about the pointer, which keeps its spot", () => {
    // pointer at the middle of the whole part: the middle stays the middle
    expect(zoomView(null, full, 0.5, 0.5, 2)).toEqual([250, 200, 500, 400]);
    // pointer at the top-left corner: the corner stays put
    expect(zoomView(null, full, 0, 0, 4)).toEqual([0, 0, 250, 200]);
    // zooming again inside a crop: the part-px under the pointer is the same before and after
    const v1 = zoomView(null, full, 0.25, 0.5, 2) ?? [0, 0, 0, 0];
    const under = (v: number[], u: number) => (v[0] ?? 0) + u * (v[2] ?? 0);
    const v2 = zoomView(v1, full, 0.8, 0.3, 2) ?? [0, 0, 0, 0];
    expect(Math.abs(under(v2, 0.8) - under(v1, 0.8))).toBeLessThanOrEqual(1);
  });
  it("keeps the shape, never goes below a sliver, and gives null once it shows everything", () => {
    const v = zoomView(null, full, 0.5, 0.5, 4) ?? [0, 0, 0, 0];
    expect(v[2] / v[3]).toBeCloseTo(1000 / 800, 1);
    const tiny = zoomView(null, full, 0.5, 0.5, 100000) ?? [0, 0, 0, 0];
    expect(Math.min(tiny[2], tiny[3])).toBeGreaterThanOrEqual(MIN_SIDE - 1);
    expect(zoomView([250, 200, 500, 400], full, 0.5, 0.5, 0.5)).toBeNull(); // zoomed back out to the whole part
    expect(zoomView(null, full, 0.5, 0.5, 0.5)).toBeNull();
  });
});

describe("panView and dragView", () => {
  it("pans by px of the part and stops at the edges", () => {
    expect(panView([100, 100, 200, 200], full, 50, -30)).toEqual([150, 70, 200, 200]);
    expect(panView([100, 100, 200, 200], full, -500, 9999)).toEqual([0, 600, 200, 200]);
  });
  it("a drag in any direction is a view; a tiny or whole one is not", () => {
    expect(dragView({ x: 300, y: 400 }, { x: 100, y: 100 }, full)).toEqual([100, 100, 200, 300]);
    expect(dragView({ x: 300, y: 400 }, { x: 305, y: 405 }, full)).toBeNull();
    expect(dragView({ x: -50, y: -50 }, { x: 5000, y: 5000 }, full)).toBeNull();
    expect(isWhole([0, 0, 1000, 800], full)).toBe(true);
  });
});

describe("parseView", () => {
  it("takes four sane numbers from a link, and nothing else", () => {
    expect(parseView([10, 20, 300, 200])).toEqual([10, 20, 300, 200]);
    for (const bad of [
      null,
      "x",
      [1, 2, 3],
      [1, 2, 3, "4"],
      [-1, 0, 5, 5],
      [0, 0, 0, 5],
      [0, 0, Number.NaN, 5],
    ])
      expect(parseView(bad)).toBeNull();
  });
});

describe("isClick", () => {
  it("is a press that barely moved: while cropped, that is a click on the picture (flip), not a pan", () => {
    expect(isClick(0, 0)).toBe(true);
    expect(isClick(2, 2)).toBe(true);
    expect(isClick(CLICK_PX, 0)).toBe(false);
    expect(isClick(-30, 5)).toBe(false);
  });
});

describe("scaleLabel", () => {
  it("says an image shown at its own size is at 1×, and one scaled down to fit how far", () => {
    expect(scaleLabel(390, 390)).toBe("390 px · 1×");
    expect(scaleLabel(390, 390.4)).toBe("390 px · 1×"); // a sub-pixel layout rounding is still 1×
    expect(scaleLabel(1920, 1190)).toBe("1920 px · shown at 0.62× to fit");
    expect(scaleLabel(1920, 960)).toBe("1920 px · shown at 0.5× to fit");
  });
  it("says a crop is magnified because it is zoomed", () => {
    expect(scaleLabel(300, 900, true)).toBe("300 px · shown at 3× (zoomed)");
  });
});
