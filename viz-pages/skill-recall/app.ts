import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "PICK THE STORE",
    rows: [
      ["recall.py stores", "each store, per machine, with counts", "ok"],
      ["steno", "the steno skill is its front door", "warn"],
      ["sessions, frames, others", "this skill", "ok"],
    ],
    lede: "recall holds <b>stores</b>. Some have their own front door; this skill is the door for chat sessions, what was on screen, and any store with no skill of its own.",
  },
  {
    t: "PHRASE IT",
    rows: [
      ["the way you remember the moment", "not as keywords", "ok"],
      ["--since, --until, --machine", "cut before the top N", "ok"],
      ["a search", "takes about 10 s", "warn"],
    ],
    lede: "Meaning and keyword rank <b>together</b>, so the query can be the way the user would say it. Filters cut before the top <b>-n</b>, so <b>-n 10</b> still returns ten matches.",
  },
  {
    t: "READ THE HITS",
    rows: [
      ["doc, machine", "the session file and which machine", "ok"],
      ["chunk.turn, meta", "tool, session id, cwd, started", "ok"],
      ["best and latest per session", "the later turn wins for a decision", "warn"],
      ["several hits in one session", "one finding", "ok"],
    ],
    lede: "Each session returns its <b>best</b> passage and its <b>latest</b>: the best may be a first proposal and the latest a reversal, so for what was decided, trust the later turn.",
  },
  {
    t: "WIDEN IN STEPS",
    rows: [
      ["the hit's text", "often enough", "ok"],
      ["sessions.py turns --around N", "K turns either side, default 3", "ok"],
      ["without --around", "the whole session", "warn"],
    ],
    lede: "A hit is a passage. Widen it one step at a time and <b>stop at the first step that answers</b>. A peer machine's file is at <b>~/.cache/recall/peers/&lt;machine&gt;/&lt;doc&gt;</b>, a mirror of its chats.",
  },
  {
    t: "ANSWER",
    rows: [
      ["the date and cwd", "when and where", "ok"],
      ["what was concluded", "in that session", "ok"],
      ["cd <cwd> && claude --resume <session>", "or codex resume <session>", "ok"],
    ],
    lede: "The answer names the session's <b>date and working folder</b>, what was concluded there, and the exact command to reopen it.",
  },
  {
    t: "WHEN IT MISSES",
    rows: [
      ["--mode keyword", 'name, error text or "exact phrase"', "ok"],
      ["still nothing", "say plainly no past chat matches", "bad"],
      ["an expected chat is missing", "sync on the machine that holds it", "warn"],
    ],
    lede: "If meaning search misses, try an exact search. If that misses too, <b>say so plainly</b>; a chat from any other machine is never in the store.",
  },
  {
    t: "ON SCREEN",
    rows: [
      ["search --store frames", "best moment per recording", "ok"],
      ["the hit's text", "OCR of the frame, read first", "ok"],
      ["ffmpeg -ss <chunk.start>", "pull one frame only if needed", "warn"],
      ["five hits, no answer", "stop and list them", "bad"],
    ],
    lede: "Frames are OCR text per kept frame; <b>no pictures are stored</b>. The frame is pulled from the video only when the text doesn't answer, and the search ends at the first hit that does.",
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
