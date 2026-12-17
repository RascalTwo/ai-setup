import { describe, expect, it } from "vitest";
import { drawOps, fillOf, fillSlot, grid, packTiles, slotAt, tiledIndex, type Layout } from "../template/tiles.ts";

const L: Layout = { size: 4, perRow: 2, perSheet: 4 }; // tiny tiles so a test can hold every pixel

/** A w x h picture as one number per pixel, from a function of its position. */
const picture = (w: number, h: number, at: (x: number, y: number) => number): { w: number; h: number; px: number[] } => ({ w, h, px: Array.from({ length: w * h }, (_, i) => at(i % w, Math.floor(i / w))) });
/** The encoder's hash of a tile: its size and its pixels, exactly; a tile of one colour (a pixel here is 0xRRGGBB) is a fill. */
const hashes = (p: ReturnType<typeof picture>): string[] =>
  grid(p.w, p.h, L.size).map(([x, y, w, h]) => {
    const rows = Array.from({ length: h }, (_, r) => p.px.slice((y + r) * p.w + x, (y + r) * p.w + x + w));
    return new Set(rows.flat()).size === 1 ? `fill:${rows[0]?.[0] ?? 0}` : `${w}x${h}:${rows.map((r) => r.join()).join("|")}`;
  });

/** Packs the pictures into sheets the way the encoder does, then rebuilds each one the way the viewer does. */
function roundTrip(pics: ReturnType<typeof picture>[], ends: boolean[]): { rebuilt: number[][]; sheets: number; endpointSheets: number; stored: number } {
  const packed = packTiles(pics.map((p, i) => ({ hashes: hashes(p), endpoint: ends[i] ?? false, cols: Math.ceil(p.w / L.size) })), L);
  const sheetW = L.perRow * L.size;
  const sheets: number[][] = Array.from({ length: packed.sheets }, () => []);
  packed.first.forEach((f, slot) => {
    const p = pics[f.image];
    const [x, y, w, h] = grid(p?.w ?? 0, p?.h ?? 0, L.size)[f.tile] ?? [0, 0, 0, 0];
    const at = slotAt(slot, L);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) (sheets[at.sheet] ??= [])[(at.y + r) * sheetW + at.x + c] = p?.px[(y + r) * (p?.w ?? 0) + x + c] ?? -1;
  });
  const rebuilt = pics.map((p, i) => {
    const out = Array.from({ length: p.w * p.h }, () => -1);
    for (const o of drawOps({ w: p.w, h: p.h, slots: packed.slots[i] ?? [] }, L)) for (let r = 0; r < o.h; r++) for (let c = 0; c < o.w; c++) out[(o.dy + r) * p.w + o.dx + c] = o.fill ? Number.parseInt(o.fill.slice(1), 16) : (sheets[o.sheet]?.[(o.sy + r) * sheetW + o.sx + c] ?? -2);
    return out;
  });
  return { rebuilt, sheets: packed.sheets, endpointSheets: packed.endpointSheets, stored: packed.first.filter(Boolean).length };
}

describe("tiles", () => {
  it("cuts a picture row by row, the last tile of a row or column cut short", () => {
    expect(grid(10, 6, 4)).toEqual([
      [0, 0, 4, 4], [4, 0, 4, 4], [8, 0, 2, 4],
      [0, 4, 4, 2], [4, 4, 4, 2], [8, 4, 2, 2],
    ]);
  });

  it("rebuilds every screenshot pixel for pixel, storing a tile two screenshots share once", () => {
    const parent = picture(10, 12, (x, y) => x * 100 + y);
    const child = picture(10, 12, (x, y) => (y >= 4 && y < 8 && x < 4 ? 9999 + x : x * 100 + y)); // one tile changed
    const taller = picture(10, 14, (x, y) => x * 100 + y); // a page that grew: its top tiles are the parent's
    const { rebuilt, stored } = roundTrip([parent, child, taller], [true, false, false]);
    expect(rebuilt).toEqual([parent.px, child.px, taller.px]);
    // parent 9 tiles; child adds its changed one; taller shares its first rows and adds a new bottom row of 3 (14 = 3 rows of 4 + 2)
    expect(stored).toBe(9 + 1 + 3);
  });

  it("does not confuse a short edge tile with the start of a full one", () => {
    const narrow = picture(6, 4, (x) => x % 4); // tiles 4x4 and 2x4 that start alike
    const wide = picture(8, 4, (x) => x % 4); // two 4x4 tiles of the first
    const { rebuilt, stored } = roundTrip([narrow, wide], [false, false]);
    expect(rebuilt).toEqual([narrow.px, wide.px]);
    expect(stored).toBe(2);
  });

  it("fills a tile of one colour instead of storing it, exactly", () => {
    const page = picture(8, 8, (x, y) => (y < 4 ? 0xffffff : x * 1000 + y)); // a white band over a busy one
    const { rebuilt, stored } = roundTrip([page], [false]);
    expect(rebuilt).toEqual([page.px]);
    expect(stored).toBe(2); // only the busy tiles
    expect(fillOf(fillSlot(0x061a3f))).toBe("#061a3f");
    expect(fillOf(fillSlot(0))).toBe("#000000");
    expect(fillOf(0)).toBeNull();
  });

  it("puts every tile an endpoint uses on sheets of their own, even when history uses it too", () => {
    const end = picture(8, 8, (x, y) => x + y * 8); // 4 tiles: one sheet's worth
    const history = picture(8, 12, (x, y) => (y < 8 ? x + y * 8 : 500 + x)); // shares all 4, adds 2
    const { rebuilt, sheets, endpointSheets } = roundTrip([history, end], [false, true]);
    expect(rebuilt).toEqual([history.px, end.px]);
    expect(endpointSheets).toBe(1);
    expect(sheets).toBe(2);
    const packed = packTiles([{ hashes: hashes(history), endpoint: false, cols: 2 }, { hashes: hashes(end), endpoint: true, cols: 2 }], L);
    expect((packed.slots[1] ?? []).every((s) => s < L.perSheet)).toBe(true);
    expect((packed.slots[0] ?? []).slice(4).every((s) => s >= L.perSheet)).toBe(true);
  });

  it("lays a screenshot's new tiles in page-shaped, so each sits beside its real neighbours", () => {
    const page = picture(8, 8, (x, y) => x * 100 + y); // 2 x 2 tiles, all different
    const packed = packTiles([{ hashes: hashes(page), endpoint: false, cols: 2 }], L);
    const at = (tile: number): ReturnType<typeof slotAt> => slotAt(packed.slots[0]?.[tile] ?? -1, L);
    expect([at(0), at(1), at(2), at(3)]).toEqual([
      { sheet: 0, x: 0, y: 0 }, { sheet: 0, x: 4, y: 0 },
      { sheet: 0, x: 0, y: 4 }, { sheet: 0, x: 4, y: 4 },
    ]);
  });

  it("puts narrow pages side by side, and carries a band a sheet can't finish on to the next", () => {
    const tall = picture(4, 12, (x, y) => x + y * 10); // one column, three rows: a sheet holds two
    const other = picture(4, 8, (x, y) => 500 + x + y * 10); // one column, two rows
    const packed = packTiles([tall, other].map((p) => ({ hashes: hashes(p), endpoint: false, cols: 1 })), L);
    const at = (im: number, tile: number): ReturnType<typeof slotAt> => slotAt(packed.slots[im]?.[tile] ?? -1, L);
    expect([at(0, 0), at(0, 1)]).toEqual([{ sheet: 0, x: 0, y: 0 }, { sheet: 0, x: 0, y: 4 }]);
    expect(at(0, 2)).toEqual({ sheet: 0, x: 4, y: 0 }); // the third row goes on in the free column beside it
    expect(at(1, 0)).toEqual({ sheet: 0, x: 4, y: 4 }); // the next page takes the last free spot
    expect(at(1, 1)).toEqual({ sheet: 1, x: 0, y: 0 }); // and goes on in a new sheet
    expect(roundTrip([tall, other], [false, false]).rebuilt).toEqual([tall.px, other.px]);
  });

  it("names a tiled screenshot by its map, and nothing else", () => {
    expect(tiledIndex("tiles:12")).toBe(12);
    expect(tiledIndex("data:image/jpeg;base64,AAAA")).toBeNull();
    expect(tiledIndex("img/tiles:1.jpg")).toBeNull();
  });
});
