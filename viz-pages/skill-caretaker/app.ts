import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "READ THE FACTS",
    rows: [
      ["basic-memory PC note", "script path, machine names", "ok"],
      ["file missing", "ask, don't guess", "warn"],
      ["the PC's address", "not in this public repo", "ok"],
    ],
    lede: "The caretaker's paths and the lab's machine names are kept <b>out of this public skill</b>, in a private file the agent reads first.",
  },
  {
    t: "WRITE A BRIEF",
    rows: [
      ["what you want", "done or found out", "ok"],
      ["why", "and anything it can't know", "ok"],
      ["what you already tried", "and what the user said", "ok"],
      ["explaining the NAS to it", "unneeded: it knows the lab", "bad"],
    ],
    lede: "The brief goes in a <b>file</b>, so quoting can't go wrong. The caretaker already knows the lab and its own history; the brief only carries what it can't know.",
  },
  {
    t: "SEND",
    rows: [
      ['ssh <alias> "$C send" < message.txt', "message on stdin", "ok"],
      ["no session running", "opens one, about a minute", "warn"],
      ["output", "its pane, as it stands", "ok"],
    ],
    lede: "The script on the PC <b>opens the caretaker session if none is running</b>, types the message, and prints its pane. A follow-up is another send: it continues the same conversation.",
  },
  {
    t: "IT WORKS",
    rows: [
      ["own memory", "everything it has done there", "ok"],
      ["own credentials", "to act on the lab", "ok"],
      ["a hard-to-undo idea of its own", "comes back as a question", "warn"],
    ],
    lede: "The session does what it's told without asking, except for <b>its own hard-to-undo ideas</b>. The user can watch it in its tab on the PC.",
  },
  {
    t: "WAIT",
    rows: [
      ["wait", "blocks, then prints its last answer", "ok"],
      ["run in the background", "carry on meanwhile", "ok"],
      ["read", "its last answer, right now", "ok"],
    ],
    lede: "A quick question takes a minute or two; a big job much longer. <b>Wait the way you wait for any slow job</b>: in the background, and read the answer when it lands.",
  },
  {
    t: "RELAY",
    rows: [
      ["its answer", "relayed as its answer", "ok"],
      ["a question in it", "put to the user", "warn"],
      ["the user's reply", "sent back with another send", "ok"],
    ],
    lede: "The agent doesn't rewrite the caretaker's answer as its own. When the answer is a question, <b>the user answers it</b> and the reply goes back as the next send.",
  },
  {
    t: "WHEN IT FAILS",
    rows: [
      ["ssh hangs, PC offline", "the home-pc skill's gotchas", "warn"],
      ["send errors", "read its log on the PC", "bad"],
      ["wait says it's on a prompt", "the user sees its tab there", "warn"],
    ],
    lede: "Connection trouble is the <b>home-pc</b> skill's business. A session stuck on a prompt is visible in its tab on the PC, and its log lives in that machine's agent state folder.",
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
