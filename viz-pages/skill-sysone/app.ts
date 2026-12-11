import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "START THE ENGINE",
    rows: [
      ["cd ~/sysone/decision-engine", "./.venv/bin/python engine.py", "ok"],
      ["listens on", "localhost:8799", "ok"],
      ["curl /v1/models", "backends, caps, availability", "ok"],
    ],
    lede: "Everything lives in the <b>sysone</b> repo; its README comes first and each folder has its own with the measurements behind each choice.",
  },
  {
    t: "ASK",
    rows: [
      ["noul", "yes/no to a probability", "ok"],
      ["choice", "pick one to a distribution", "ok"],
      ["score", "ordered levels to an expected value", "ok"],
      ["several questions", "in one request", "ok"],
    ],
    lede: "A request is a <b>state</b> plus named, typed <b>questions</b>, each with its own instructions. The model never writes an answer; it is asked to pick among labels.",
  },
  {
    t: "ONE FORWARD PASS",
    rows: [
      ["label tokens", "Y/N, or A to Z for choices", "ok"],
      ["logits at those tokens", "read off the model, once", "ok"],
      ["text generation", "none", "bad"],
    ],
    lede: "The trick is to read the <b>logits of the label tokens</b> straight off an Ollama model after one pass, which is why a decision costs well under a second on the fast backend.",
  },
  {
    t: "WHICH BACKEND",
    rows: [
      ["the home PC's, 4-bit", "0.69 s, cap 26, tried first", "ok"],
      ["ollama on this machine", "5.8 s, cap 26", "warn"],
      ["in-process MLX", "about 2 s, cap 16", "warn"],
      ["the PC's server is down", "falls open, says fellback", "bad"],
    ],
    lede: "The fastest backend is <b>only alive while its server runs on the home PC</b>; it isn't a service yet. The engine falls open to the next and reports it.",
  },
  {
    t: "TRUST A BAND",
    rows: [
      ["the raw probability", "not calibrated: ECE 0.39 to 0.48", "bad"],
      ["p >= 0.95", "a band that measurably performs", "ok"],
      ["below it", "ask a bigger model or the user", "warn"],
    ],
    lede: "The numbers are <b>not honest probabilities</b> and no rescaling fixes that, so the skill uses a threshold that was measured to work, not the number itself.",
  },
  {
    t: "TOO MANY OPTIONS",
    rows: [
      ["more than ~25 candidates", "never widen: four attempts failed", "bad"],
      ["rank first", "an embedding ranker, then choice", "ok"],
      ["the 26-label cap", "single-token labels run out at Z", "warn"],
    ],
    lede: "Models get proportionally worse as options rise. <b>Improve the ranker, not the model</b>, then ask among the top handful.",
  },
  {
    t: "WHAT IT HANDS ON",
    rows: [
      ["a browser", "the sysone-browser skill", "ok"],
      ["native macOS apps", "os-agent, same engine", "ok"],
      ["extracting text", "not here: use a generative model", "bad"],
    ],
    lede: "For anything past one decision the skill points at the layer built on it. It chooses; it never reports what a page said.",
  },
];

const stage = need("#stage"),
  lede = need("#lede"),
  pos = need("#pos");
const MARKS: Record<Mark, [string, string]> = {
  ok: ["✓", "var(--good)"],
  warn: ["!", "var(--warn)"],
  bad: ["✗", "var(--danger)"],
};
const render = (i: number): void => {
  const s = S[i];
  if (!s) return; // the stepper only asks for 0 … n-1
  stage.innerHTML =
    `<div style="font-family:var(--mono);font-size:11px;letter-spacing:.14em;color:var(--c4);margin-bottom:12px">${i + 1} · ${s.t}</div>` +
    s.rows
      .map(([k, v, m]) => {
        const [glyph, colour] = MARKS[m];
        return `<div class="row" data-viz-id="row-${i + 1}" data-label="${esc(k)}"><span style="color:var(--text)">${esc(k)}</span><span style="color:${colour}">${glyph} ${esc(v)}</span></div>`;
      })
      .join("");
  lede.innerHTML = s.lede;
  pos.textContent = `${i + 1} / ${S.length}`;
};

const st = stepper({ n: S.length, onStep: render, autoplayMs: 3200, hashKey: "step" });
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
