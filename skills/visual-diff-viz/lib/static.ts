// The static copy: one HTML file with no script and no external URL, for places that show a page but run none (a GitHub Pull
// Request Artifact: inline `oninput` runs, <script> doesn't, data: images load). Pure: compare.ts reads the images and does the pixel work.
import type { Row } from "./sections.ts";

/** One source's capture of a page at a width. `pct` is its % different from the first source's, per part key (`__page` the whole page), or the words when only one side has it. */
export type StaticShot = { source: string; img: string; heat?: string; w: number; h: number; pct: Record<string, number | string> };
export type StaticGroup = { page: string; vp: string; shots: StaticShot[]; rows: Row[] };

const esc = (s: string): string => s.replace(/[&<>"']/gu, (c) => `&#${c.charCodeAt(0)};`);
const barColor = (p: number): string => (p < 2 ? "#3a9d5d" : p < 15 ? "#d9a21b" : "#d64545"); // the viewer's good, warn, danger

/** The rules for `n` sources: a mode shows its stage by what is :checked, and the source radios pick which source flip, swipe and diff show. */
function css(n: number): string {
  const each = (f: (j: number) => string, from = 0): string => Array.from({ length: n - from }, (_, i) => f(i + from)).join("\n");
  return `
body{font:14px/1.4 system-ui,sans-serif;margin:16px;background:#fff;color:#1b1f24}
h1{font-size:20px;margin:0 0 4px}.sub{color:#59636e;margin:0 0 12px}
details.g{border:1px solid #d0d7de;border-radius:6px;margin:0 0 12px;padding:0 12px}
summary{cursor:pointer;font-weight:600;padding:10px 0}
.grp>input{position:absolute;opacity:0;pointer-events:none}
.bar{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;margin:0 0 10px}
.bar>div{display:flex;gap:4px;align-items:center}
.bar label{border:1px solid #d0d7de;border-radius:5px;padding:2px 10px;cursor:pointer;background:#f6f8fa}
.bar b{font-weight:500;color:#59636e}
.m-side:checked~.bar label[data-m=side],.m-flip:checked~.bar label[data-m=flip],.m-swipe:checked~.bar label[data-m=swipe],.m-diff:checked~.bar label[data-m=diff]${each((j) => `,.s${j}:checked~.bar label[data-s="${j}"]`)}{background:#0969da;color:#fff;border-color:#0969da}
.m-side:checked~.bar .srcs,.bar>.sw{display:none}.m-swipe:checked~.bar>.sw{display:flex}
.hint{display:none;color:#59636e}.m-diff:checked~.s0:checked~.hint{display:block}
.stage{display:flex;gap:12px;align-items:flex-start;overflow-x:auto;position:relative;margin:0 0 12px}
.stage figure{margin:0;flex:1 0 260px;min-width:0}
.stage figcaption{font-weight:600;margin:0 0 4px}
.stage img{display:block;width:100%;height:auto;border:1px solid #d0d7de}
.heat,.m-flip:checked~.stage .shot,.m-diff:checked~.stage .shot,.m-swipe:checked~.stage .shot{display:none}
.m-flip:checked~.stage,.m-swipe:checked~.stage,.m-diff:checked~.stage{display:block;max-width:1100px}
.m-flip:checked~.stage label{cursor:pointer}
${each((j) => `.m-flip:checked~.s${j}:checked~.stage .shot.k${j},.m-diff:checked~.s${j}:checked~.stage .heat.k${j}{display:block}`)}
.m-swipe:checked~.stage .shot.k0{display:block}
.m-swipe:checked~.stage figcaption{display:none}
.m-swipe:checked~.stage::after{content:"";position:absolute;top:0;bottom:0;left:var(--p,50%);width:2px;background:#d64545}
${each((j) => `.m-swipe:checked~.s${j}:checked~.stage .shot.k${j}{display:block;position:absolute;top:0;left:0;width:100%;clip-path:inset(0 0 0 var(--p,50%))}`, 1)}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:3px 8px;border-top:1px solid #eaeef2;vertical-align:top}
th{color:#59636e;font-weight:500}
.pct{display:inline-block;min-width:3.5em}
.bg{display:inline-block;width:120px;height:8px;background:#eaeef2;border-radius:4px;vertical-align:middle}.bg i{display:block;height:8px;border-radius:4px}
.na{color:#59636e}`;
}

const modes: [string, string][] = [["side", "Side by side"], ["flip", "Flip (click the picture)"], ["swipe", "Swipe"], ["diff", "Diff heatmap"]];

function group(g: StaticGroup, i: number): string {
  const [base, ...others] = g.shots;
  if (!base) return "";
  const n = g.shots.length;
  const pick = n > 1 ? 1 : 0; // the source flip, swipe and diff open on: the first compared with the base
  const radios = [
    ...modes.map(([m]) => `<input type="radio" class="m-${m}" name="m${i}" id="m${i}-${m}"${m === "side" ? " checked" : ""}>`),
    ...g.shots.map((_, j) => `<input type="radio" class="s${j}" name="s${i}" id="s${i}-${j}"${j === pick ? " checked" : ""}>`),
  ].join("");
  const bar = `<div class="bar"><div><b>View</b>${modes.map(([m, t]) => `<label for="m${i}-${m}" data-m="${m}">${t}</label>`).join("")}</div>` +
    `<div class="srcs"><b>Source</b>${g.shots.map((s, j) => `<label for="s${i}-${j}" data-s="${j}">${esc(s.source)}</label>`).join("")}</div>` +
    `<div class="sw"><b>Swipe</b><input type="range" min="0" max="100" value="50" oninput="this.closest('.grp').style.setProperty('--p',this.value+'%')"></div></div>`;
  const figs = g.shots.map((s, j) => `<figure class="shot k${j}"><figcaption>${esc(s.source)}${j === 0 ? " (base)" : ""}</figcaption>${n > 1 ? `<label for="s${i}-${(j + 1) % n}">` : ""}<img src="${s.img}" width="${s.w}" height="${s.h}" alt="${esc(s.source)}, ${esc(g.page)}, ${esc(g.vp)}">${n > 1 ? "</label>" : ""}</figure>`).join("") +
    g.shots.map((s, j) => (s.heat ? `<figure class="heat k${j}"><figcaption>${esc(s.source)} against ${esc(base.source)}: red is every pixel that differs</figcaption><img src="${s.heat}" alt="difference of ${esc(s.source)} from ${esc(base.source)}"></figure>` : "")).join("");
  const head = `<tr><th>Part</th>${others.map((s) => `<th>${esc(s.source)} vs ${esc(base.source)}</th>`).join("")}</tr>`;
  const cell = (v: number | string | undefined): string =>
    typeof v === "number" ? `<span class="pct">${v.toFixed(1)}%</span><span class="bg"><i style="width:${Math.max(1, Math.min(100, v))}%;background:${barColor(v)}"></i></span>` : `<span class="na">${esc(v ?? "")}</span>`;
  const line = (key: string, label: string, depth: number): string => `<tr><td style="padding-left:${8 + depth * 16}px">${esc(label)}</td>${others.map((s) => `<td>${cell(s.pct[key])}</td>`).join("")}</tr>`;
  const table = others.length ? `<table>${head}${line("__page", "Whole page", 0)}${g.rows.map((r) => line(r.key, r.label, r.depth ?? 0)).join("")}</table>` : "";
  return `<details class="g"${i === 0 ? " open" : ""}><summary>${esc(g.page)} · ${esc(g.vp)} · ${g.shots.map((s) => esc(s.source)).join(", ")}</summary><div class="grp">${radios}${bar}<p class="hint">The base has nothing to differ from: pick another source.</p><div class="stage">${figs}</div>${table}</div></details>`;
}

/** The whole file. The groups are a page at a width each; the first opens. */
export function staticPage(name: string, groups: StaticGroup[]): string {
  const most = Math.max(1, ...groups.map((g) => g.shots.length));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Visual diff: ${esc(name)}</title><style>${css(most)}</style></head><body><h1>Visual diff: ${esc(name)}</h1><p class="sub">% different is each source against the first of its group; a pixel counts when its colour moved by more than 60 of 765, after aligning by up to 24 px vertically.</p>${groups.map(group).join("\n")}</body></html>`;
}
