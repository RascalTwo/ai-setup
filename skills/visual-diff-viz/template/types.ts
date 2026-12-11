// The layout types the viewer and lib/layout.ts share. They live here because the viewer page is a copy of template/ alone, so
// setup.ts and edit.ts cannot import from ../lib; lib/layout.ts re-exports them.
export type Rect = [x: number, y: number, w: number, h: number];
/** A named part of the page. `selector` is for live and HTML sources (a child's is looked up inside its parent's element
 * when the parent has one); `rect` is for image sources, one for every width or one per width. Children nest. */
export type Region = { name: string; selector?: string; rect?: Rect | Record<string, Rect>; children?: Region[] };
/** Label → top in px for every width, or width → (label → top) for bands that move when the layout stacks. */
export type Bands = Record<string, number> | Record<string, Record<string, number>>;
