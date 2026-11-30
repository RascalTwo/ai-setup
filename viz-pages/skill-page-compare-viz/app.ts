import { stepper, need } from "@viz/kit";

type Row = [string, string, "ok" | "bad"];
interface Step {
  t: string;
  rows: Row[];
  lede: string;
}

const S: Step[] = [
  {
    t: "READ THE COMPARISON",
    rows: [
      ["compare.json", "sources, path, pairs, viewports", "ok"],
      ["an old file with snapshots", "each becomes a source", "ok"],
      ["a new source, or one whose URL changed", "captured", "ok"],
      ["a source already captured", "kept", "ok"],
    ],
    lede: "<code>cmdRun()</code> reads <code>~/.agents/state/page-compare-viz/&lt;name&gt;/compare.json</code> through <code>normalize()</code>, and <code>due()</code> in <code>lib/config.ts</code> picks what to capture: each source that is <b>new</b> or whose URL changed. Everything else is kept.",
  },
  {
    t: "CAPTURE",
    rows: [
      ["URL source", "base + page path", "ok"],
      ["file source (a mockup)", "opened as it is", "ok"],
      ["scroll to the bottom and back", "lazy images load", "ok"],
      ["animations and transitions", "turned off", "ok"],
      ["a page that looks like a 404", "warned, not hidden", "bad"],
    ],
    lede: "<code>capture()</code> drives headless Chrome through the viz skill's <code>puppeteer-core</code> at 1440 and 390 px, waits for fonts, records where every <code>h1, h2</code> sits, and saves one full-length JPEG per viewport into <code>shots/</code>.",
  },
  {
    t: "SPLIT INTO SECTIONS",
    rows: [
      ["each heading", "starts a section at its widest block", "ok"],
      ['"Partners" ↔ "Our partners"', "paired by words", "ok"],
      ['"Partners" ↔ "Technology partners"', "paired by pairLoose()", "ok"],
      ["a rename it can't see", "pairs in compare.json", "ok"],
    ],
    lede: "<code>toSections()</code> in <code>lib/sections.ts</code> runs each section from its heading to the next, so the sections tile the page. <code>rows()</code> merges every source's sections into one list in page order: the rail.",
  },
  {
    t: "BUILD THE VIEWER",
    rows: [
      ["template/ → viz page page-compare-<name>", "copied fresh every run", "ok"],
      ["data.js", "captures, sections, rows, the config", "ok"],
      ["still.png + stats.json", "read back from the page", "ok"],
      ["<name>.html", "one file, every image inlined", "ok"],
    ],
    lede: "The viewer is the skill's, not the comparison's, so a page made by an older version gets the current one. <code>report()</code> loads the page headless to read the numbers it computed; <code>exportFile()</code> writes the copy to share.",
  },
  {
    t: "DIFF IN THE PAGE",
    rows: [
      ["any Left and Right", "diffed on demand, nothing precomputed", "ok"],
      ["a section that only moved", "aligned by up to 24 px first", "ok"],
      ["a pixel", "differs past 60 of 765 in colour", "ok"],
      ["the heatmap", "each differing pixel red over the faded page", "ok"],
    ],
    lede: "The viewer reads each screenshot's pixels from a canvas. <code>bestShift()</code> finds the vertical offset that agrees most, <code>pctDiff()</code> counts what still differs, and each bar in the rail fills as its section finishes, with a turn for the browser between sections.",
  },
  {
    t: "SAVE FROM THE PAGE",
    rows: [
      ["POST /api/<name>/run from the viewer", "new config saved, then cmdRun()", "ok"],
      ["a new source added in Setup", "captured on Save", "ok"],
      ["a renamed source", "keeps its captures", "ok"],
      ["a POST from any other site", "403", "bad"],
      ["a second run while one runs", "409", "bad"],
    ],
    lede: "<code>compare.ts serve</code> listens on <code>127.0.0.1:5190</code>. The viewer polls the run, shows its latest line in the header and <b>reloads onto the new captures</b> when it ends.",
  },
];

const stage = need("#stage"),
  lede = need("#lede"),
  pos = need("#pos");
const render = (i: number) => {
  const s = S[i];
  if (!s) return; // the stepper only asks for 0 … n-1
  stage.innerHTML =
    `<div style="font-family:var(--mono);font-size:11px;letter-spacing:.14em;color:var(--accent);margin-bottom:12px">${i + 1} · ${s.t}</div>` +
    s.rows
      .map(
        ([k, v, st]) => `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 14px;font-family:var(--mono);font-size:13px;
                  padding:7px 0;border-bottom:1px solid var(--border)">
        <span style="color:var(--text)">${k.replaceAll("<", "&lt;")}</span>
        <span style="color:${st === "ok" ? "var(--good)" : "var(--danger)"}">${st === "ok" ? "✓" : "✗"} ${v.replaceAll("<", "&lt;")}</span>
      </div>`,
      )
      .join("");
  lede.innerHTML = s.lede;
  pos.textContent = `${i + 1} / ${S.length}`;
};

const st = stepper({ n: S.length, onStep: render, autoplayMs: 3200, hashKey: "flow" });
need("#next").addEventListener("click", () => st.next());
need("#prev").addEventListener("click", () => st.prev());
const play = need("#play");
let on = false;
play.addEventListener("click", () => {
  on = !on;
  if (on) st.play();
  else st.pause();
  play.textContent = on ? "❚❚ pause" : "▶ play";
});
const stopPlay = (): void => {
  on = false;
  play.textContent = "▶ play";
};
for (const el of [need("#next"), need("#prev")]) el.addEventListener("click", stopPlay);
