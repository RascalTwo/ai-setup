// A fitted export's screenshots as tiles: each screenshot is cut into SIZE-px squares, each distinct square is stored once in
// a sprite sheet, and a tile map says which stored square goes where. Exact matches only: every pixel shown is one captured.
// Pure, so the encoder (scripts/compare.ts) and the viewer (app.ts) share the arithmetic and a test can pin it.

/** How tiles are laid out: SIZE-px squares, `perRow` across a sheet and `perSheet` to a sheet. */
export type Layout = { size: number; perRow: number; perSheet: number };
export const LAYOUT: Layout = { size: 64, perRow: 32, perSheet: 1024 }; // 2048 x 2048 sheets: one per core when encoding

/** One screenshot as tiles: its size and, for each tile of `grid` in order, the slot its pixels are stored in (or a fill). */
export type TileMap = { w: number; h: number; slots: number[] };
/** What the export carries: the layout, the sheets (image URLs) and one map per screenshot. */
export type Tiles = Layout & { sheets: string[]; maps: TileMap[] };

/** A screenshot's tiles, row by row: [x, y, w, h], the last of a row or column cut short at the edge. */
export function grid(w: number, h: number, size: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) out.push([x, y, Math.min(size, w - x), Math.min(size, h - y)]);
  return out;
}

/**
 * A tile of one colour isn't stored: its slot is -1 - 0xRRGGBB and the viewer fills it. Exact, and kept out of WebP, which
 * tints a flat tile by its unrelated neighbours in a sheet (a white page showed faint off-white squares).
 */
export const fillSlot = (rgb: number): number => -1 - rgb;
/** The CSS colour of a fill slot, or null for a stored tile. */
export const fillOf = (slot: number): string | null => (slot < 0 ? `#${(-1 - slot).toString(16).padStart(6, "0")}` : null);

/** Where a slot sits: its sheet and its top-left in that sheet. */
export function slotAt(slot: number, { size, perRow, perSheet }: Layout): { sheet: number; x: number; y: number } {
  const k = slot % perSheet;
  return { sheet: Math.floor(slot / perSheet), x: (k % perRow) * size, y: Math.floor(k / perRow) * size };
}

/**
 * Each distinct tile (by hash) given one slot. A screenshot's new tiles go in page-shaped: its rows of new tiles stacked in
 * order, each tile in its own column, so the encoder sees the page's real neighbours and no seam between them. Narrow pages
 * sit side by side (each takes the lowest free spot, a skyline), and a band a sheet can't finish goes on in the next spot.
 * Tiles any endpoint screenshot uses come first, on sheets of their own (0 to `endpointSheets` - 1), so endpoints and
 * history can be encoded at their own qualities. `first[slot]` is the screenshot and tile whose pixels go in it; a slot with
 * none is a hole, left white. A hash `fill:<0xRRGGBB>` (a tile of one colour) gets its fill slot.
 */
export function packTiles(images: { hashes: string[]; endpoint: boolean; cols: number }[], { perRow, perSheet }: Layout = LAYOUT): { slots: number[][]; first: { image: number; tile: number }[]; endpointSheets: number; sheets: number } {
  const rowsPerSheet = perSheet / perRow;
  const endpointHash = new Set(images.flatMap((im) => (im.endpoint ? im.hashes : [])));
  const slotOf = new Map<string, number>();
  const first: { image: number; tile: number }[] = [];
  let sheet = -1;
  let sky: number[] = []; // per column of the current sheet, the first free row
  const newSheet = (): void => {
    sheet++;
    sky = Array.from({ length: perRow }, () => 0);
  };
  /** The lowest spot `w` columns wide (the leftmost of equals), opening a sheet when none has room. */
  const spot = (w: number): { x: number; y: number } => {
    const at = (x: number): { x: number; y: number } => ({ x, y: Math.max(...sky.slice(x, x + w)) });
    let best = at(0);
    for (let x = 1; x <= perRow - w; x++) {
      const c = at(x);
      if (c.y < best.y) best = c;
    }
    if (best.y < rowsPerSheet) return best;
    newSheet();
    return { x: 0, y: 0 };
  };
  let endpointSheets = 0;
  for (const pass of [true, false]) {
    if (pass || first.length > 0) newSheet(); // history starts on a sheet of its own
    // oxlint-disable-next-line eslint/no-loop-func -- the callback reads `sheet`, which spot() advances on purpose: the packing is sequential
    images.forEach((im, image) => {
      const strips = Math.ceil(im.cols / perRow); // a page wider than a sheet is cut into strips of the sheet's width
      const rows = new Map<number, number[]>(); // band row -> this screenshot's new tiles in it
      im.hashes.forEach((hash, tile) => {
        if (hash.startsWith("fill:")) slotOf.set(hash, fillSlot(Number(hash.slice(5))));
        if (endpointHash.has(hash) !== pass || slotOf.has(hash)) return;
        slotOf.set(hash, -1); // claimed here; its slot is set below
        const c = tile % im.cols;
        const r = Math.floor(tile / im.cols) * strips + Math.floor(c / perRow);
        (rows.get(r) ?? rows.set(r, []).get(r))?.push(tile);
      });
      const band = [...rows.keys()].toSorted((a, b) => a - b);
      // The band is only as wide as the columns its new tiles span: a commit that changed one heading takes a few columns.
      const cols = [...rows.values()].flat().map((tile) => (tile % im.cols) % perRow);
      const left = Math.min(...cols);
      const w = Math.max(...cols) - left + 1;
      for (let i = 0; i < band.length; ) {
        const { x, y } = spot(w);
        const n = Math.min(band.length - i, rowsPerSheet - y);
        for (let k = 0; k < n; k++)
          for (const tile of rows.get(band[i + k] ?? 0) ?? []) {
            const slot = sheet * perSheet + (y + k) * perRow + x + ((tile % im.cols) % perRow) - left;
            slotOf.set(im.hashes[tile] ?? "", slot);
            first[slot] = { image, tile };
          }
        for (let c = x; c < x + w; c++) sky[c] = y + n;
        i += n;
      }
    });
    if (pass) endpointSheets = first.length > 0 ? sheet + 1 : 0;
  }
  const sheets = first.length > 0 ? Math.floor((first.length - 1) / perSheet) + 1 : 0;
  return { slots: images.map((im) => im.hashes.map((h) => slotOf.get(h) ?? 0)), first, endpointSheets, sheets };
}

/** What rebuilds a screenshot, tile by tile: a copy from sheet `sheet` at (sx, sy), or a `fill` colour, to (dx, dy), w x h. */
export function drawOps(map: TileMap, layout: Layout): { sheet: number; sx: number; sy: number; fill: string | null; dx: number; dy: number; w: number; h: number }[] {
  return grid(map.w, map.h, layout.size).map(([dx, dy, w, h], i) => {
    const slot = map.slots[i] ?? 0;
    const fill = fillOf(slot);
    const { sheet, x, y } = fill ? { sheet: -1, x: 0, y: 0 } : slotAt(slot, layout);
    return { sheet, sx: x, sy: y, fill, dx, dy, w, h };
  });
}

/** A shot's `img` in a tiled export names its map: `tiles:<n>`. */
export const tiledIndex = (img: string): number | null => {
  const m = /^tiles:(\d+)$/u.exec(img);
  return m ? Number(m[1]) : null;
};
