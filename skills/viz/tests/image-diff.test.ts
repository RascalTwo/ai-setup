// tests/image-diff.test.ts — kit/image-diff.js: which pixels count as different, the % and the heatmap.
// ImageData is a browser class; this is the part of it the module uses.
import { beforeAll, expect, test } from "vitest";
import { MAX_SHIFT, THRESHOLD, diff, pctDiff } from "../kit/src/image-diff.ts";

class FakeImageData {
  public readonly data: Uint8ClampedArray;
  public readonly width: number;
  public readonly height: number;
  public constructor(width: number, height: number) {
    [this.width, this.height] = [width, height];
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}
beforeAll(() => {
  // @ts-expect-error TS2339 — only the part of ImageData the module uses
  globalThis.ImageData = FakeImageData;
});
const img = (
  w: number,
  h: number,
  rgb: (x: number, y: number) => [number, number, number],
): ImageData => {
  const out = new FakeImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out.data.set([...rgb(x, y), 255], (y * w + x) * 4);
  // @ts-expect-error TS2322 — the fake has the fields the module reads
  return out;
};

test("Given two identical pictures, when compared, then 0% differ and no pixel is red", () => {
  const a = img(40, 40, (x, y) => [x * 5, y * 5, 90]);
  const b = img(40, 40, (x, y) => [x * 5, y * 5, 90]);
  expect(pctDiff(a, b)).toBe(0);
  expect(diff(a, b).heat.data.some((v, i) => i % 4 === 0 && v === 230)).toBe(false);
});

test("Given a small colour wobble under the threshold, when compared, then it is noise, not a difference", () => {
  const a = img(20, 20, () => [100, 100, 100]);
  const b = img(20, 20, () => [100 + THRESHOLD / 3 - 1, 100, 100]);
  expect(pctDiff(a, b)).toBe(0);
});

test("Given a block that changed colour, when compared, then exactly its share differs and the heatmap paints it red", () => {
  // a pattern no shift can line up, so the alignment leaves it where it is
  const noise = (x: number, y: number): [number, number, number] => [
    (x * 97 + y * 31) % 256,
    (x * 13 + y * 71) % 256,
    (x * y) % 256,
  ];
  const a = img(40, 40, noise);
  const b = img(40, 40, (x, y) =>
    x < 20 && y < 20 ? [(noise(x, y)[0] + 128) % 256, noise(x, y)[1], noise(x, y)[2]] : noise(x, y),
  );
  const r = diff(a, b);
  expect(r.shift).toBe(0);
  expect(r.pct).toBeCloseTo(25, 5);
  expect(Array.from(r.heat.data.slice(0, 4))).toEqual([230, 30, 30, 255]);
  expect(r.heat.data[(39 * 40 + 39) * 4]).toBeGreaterThan(100); // an unchanged pixel is the faded picture, not red
  expect(r.heat.data[(39 * 40 + 39) * 4 + 1]).toBeGreaterThan(100);
});

test("Given a picture moved down a few rows, when compared, then it is aligned first, within MAX_SHIFT", () => {
  const stripes = (y: number): [number, number, number] =>
    y % 8 < 4 ? [0, 0, 0] : [255, 255, 255];
  const a = img(32, 64, (_x, y) => stripes(y));
  const b = img(32, 64, (_x, y) => stripes(y - 3));
  expect(diff(a, b).shift).toBe(3);
  expect(MAX_SHIFT).toBeGreaterThanOrEqual(3);
});
