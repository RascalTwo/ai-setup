import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "START IT",
    rows: [
      ["daemon.py up", "also starts the decision engine", "ok"],
      ["already running", "a no-op", "ok"],
      ["openapi.json", "read once per session", "ok"],
      ["idle 30 minutes", "daemon exits, tab with it", "warn"],
    ],
    lede: "<b>Up</b> runs the daemon in its own environment and brings up the engine too. Its own <b>openapi.json</b> is the reference; this skill is the method.",
  },
  {
    t: "PLAN GOALS",
    rows: [
      ["one atomic outcome", "phrased as the end state", "ok"],
      ['"Show only completed items"', 'not "click the Completed link"', "ok"],
      ["a compound goal", "done fires on the first part", "bad"],
      ["values", "strings it may type, single box", "warn"],
    ],
    lede: "System One has <b>no plan and no sub-goal memory</b>, so sequencing is yours. Phrase goals as outcomes, small enough that one page change could achieve them.",
  },
  {
    t: "WRITE THE EXPECT",
    rows: [
      ["expect", "alone decides done", "ok"],
      ["checked before each step", "a true goal passes at step 0", "ok"],
      ["text, url, js", "new state, not leftovers", "warn"],
      ["no url in expect", "pins the goal to this page", "ok"],
    ],
    lede: "Write <b>expect</b> to tell new state from old: a count that must go up, the exact item marked. Look first with <b>/do eval</b> when the page may hold leftovers.",
  },
  {
    t: "RUN",
    rows: [
      ["POST /run", "goals in order", "ok"],
      ["each step", "the engine picks an action", "ok"],
      ["40 steps or page stops changing", "unmet", "warn"],
      ["first handback", "returns", "warn"],
    ],
    lede: "The daemon runs the goals in order on <b>one visible tab</b> and returns at the first handback, or when every validator has passed.",
  },
  {
    t: "READ THE HANDBACK",
    rows: [
      ["done", "you confirm, the sign-off is yours", "ok"],
      ["needs_text", "POST /answer by field name", "warn"],
      ["unmet, blocked", "answer, take the wheel, rephrase", "warn"],
      ["needs_human", "the user types the password", "bad"],
    ],
    lede: "A <b>status</b> tells the agent what to do next. For a multi-box form it answers by field name rather than trusting System One to match values to boxes.",
  },
  {
    t: "TAKE THE WHEEL",
    rows: [
      ["POST /do", "click, fill, press, eval, goto, text", "ok"],
      ["it never advances goals", "only /resume does", "warn"],
      ["widgets it's weak at", "yours from the start", "warn"],
    ],
    lede: "Date pickers, dropdown autocompletes, canvas and drag and drop are cheap for the agent and slow for System One: <b>/run before, /do the widget, /run the rest</b>.",
  },
  {
    t: "SIGN OFF",
    rows: [
      ["page.text", "confirm the task really is done", "ok"],
      ["a submit, payment or delete", "ask the user first, on a real site", "bad"],
      ["daemon.py down", "stops the daemon and engine", "ok"],
    ],
    lede: "System One can't tell when it's done, so <b>the agent confirms</b> before saying so, and stops the daemon when the task ends.",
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
