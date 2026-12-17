// GENERATED from kit/src/image-diff.ts by `npm run sync:kit` — edit that file, not this one.
// image-diff.js — how two pictures differ, pixel by pixel: the % that differ and a heatmap. Shared by visual-diff-viz
// (its % different and diff mode) and hunk-review-viz (a changed image's diff mode), so both count a pixel the same way.
// A pixel counts as different when its red, green and blue differences add up past this (out of 765):
// JPEG noise and font antialiasing stay under it, a real colour or position change does not.
export const THRESHOLD = 60;
export const MAX_SHIFT = 24; // px: a section that only moved this far up or down is aligned before it's compared
/** Whether pixel (x, ya) of a and (x, yb) of b differ; a row outside either image always differs. */
function differs(a, b, x, ya, yb) {
    if (ya < 0 || yb < 0 || ya >= a.height || yb >= b.height)
        return true;
    const ia = (ya * a.width + x) * 4;
    const ib = (yb * b.width + x) * 4;
    const d = Math.abs((a.data[ia] ?? 0) - (b.data[ib] ?? 0)) +
        Math.abs((a.data[ia + 1] ?? 0) - (b.data[ib + 1] ?? 0)) +
        Math.abs((a.data[ia + 2] ?? 0) - (b.data[ib + 2] ?? 0));
    return d > THRESHOLD;
}
/** The vertical offset of b against a, within ±MAX_SHIFT, that makes a sample of their pixels agree most. */
export function bestShift(a, b) {
    const w = Math.min(a.width, b.width);
    const h = Math.max(a.height, b.height);
    let best = 0;
    let bestN = Infinity;
    for (let dy = -MAX_SHIFT; dy <= MAX_SHIFT; dy++) {
        let n = 0;
        // A sparse sample (1 pixel in 48) is enough to find the shift, and keeps a whole page under a second.
        for (let y = 0; y < h; y += 6)
            for (let x = 0; x < w; x += 8)
                if (differs(a, b, x, y, y + dy))
                    n++;
        if (n < bestN || (n === bestN && Math.abs(dy) < Math.abs(best)))
            [best, bestN] = [dy, n];
    }
    return best;
}
/** % of pixels that differ once b is aligned to a (rows only one side has count as different), and the heatmap. */
/** Just the % of pixels that differ once aligned: what the rail needs, without painting a heatmap it would throw away. */
export function pctDiff(a, b) {
    const { differing, total } = countDiff(a, b);
    return (100 * differing) / total;
}
/** How many pixels differ once b is aligned to a, and how many were compared. */
export function countDiff(a, b) {
    const shift = bestShift(a, b);
    const w = Math.min(a.width, b.width);
    const h = Math.max(a.height, b.height);
    let n = 0;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
            if (differs(a, b, x, y, y + shift))
                n++;
    return { differing: n, total: w * h };
}
/**
 * % of pixels that differ once b is aligned to a, and the heatmap: the right-hand source faded, with every pixel that
 * differs painted solid red, so what changed reads at the exact pixel.
 */
export function diff(a, b) {
    const shift = bestShift(a, b);
    const w = Math.min(a.width, b.width);
    const h = Math.max(a.height, b.height);
    const heat = new ImageData(w, h);
    let n = 0;
    for (let y = 0; y < h; y++) {
        const yb = Math.min(b.height - 1, Math.max(0, y + shift));
        for (let x = 0; x < w; x++) {
            let px;
            if (differs(a, b, x, y, y + shift)) {
                n++;
                px = [230, 30, 30, 255];
            }
            else {
                const ib = (yb * b.width + x) * 4;
                const g = ((b.data[ib] ?? 0) + (b.data[ib + 1] ?? 0) + (b.data[ib + 2] ?? 0)) / 3;
                const v = 255 - Math.round((255 - g) * 0.35);
                px = [v, v, v, 255];
            }
            heat.data.set(px, (y * w + x) * 4);
        }
    }
    return { pct: (100 * n) / (w * h), heat, shift };
}
