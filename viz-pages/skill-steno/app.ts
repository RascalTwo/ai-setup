import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "RENDER THE FILE",
    rows: [
      ['steno render "<recording>"', "takes the media file itself", "ok"],
      ["a record id to look up", "not needed", "bad"],
      ["--format", "txt (default), srt, vtt, tsv", "ok"],
      ["output", "stdout; nothing derived is stored", "ok"],
    ],
    lede: "The <b>steno skill</b> starts with the file the person means. There is no record to look up first, and since nothing derived is stored, regenerating in another format is free.",
  },
  {
    t: "BRANCH ON THE CODE",
    rows: [
      ["0", "transcript on stdout: use it", "ok"],
      ["3", "watched, not done yet: say so", "warn"],
      ["4", "outside every watched root: transcribe-media", "warn"],
      ["5", "failed 3 times: steno retry", "bad"],
    ],
    lede: "The routing decision and the attempt are <b>the same command</b>. Branch on the exit code, never the message. On exit 3 do not transcribe it yourself.",
  },
  {
    t: "FIND THE RECORDING",
    rows: [
      ["steno recent -n 10", "this machine's newest, by when made", "ok"],
      ["the other machine's", "search or recordings, not recent", "warn"],
      ["search --meaning", "by topic, with @mm:ss", "ok"],
      ["plain search", "every word, for an exact name", "ok"],
    ],
    lede: "<b>recent</b> orders by when the recording was made, not when steno got to it. For the other machine, or a date range, use <b>search</b> and <b>recordings</b>, then <b>transcript</b> on the record they print.",
  },
  {
    t: "READ WITH TIMES",
    rows: [
      ["transcript --json", "index, start, end, text, speaker", "ok"],
      ["speaker", "named in review, else null", "warn"],
      ["a speaker label of your own", "never", "bad"],
    ],
    lede: "The JSON form is what to read for timestamps or who said what. <b>Most transcripts have no speaker names</b>; the agent does not make them up.",
  },
  {
    t: "CHECK THE QUEUE",
    rows: [
      ["steno status", "queue, failures, sync health", "ok"],
      ["steno progress", "what's left on both machines", "ok"],
      ["a file behind thousands", "say so, don't imply soon", "warn"],
    ],
    lede: "When a large backlog is draining, the honest answer for a queued file is <b>how much is ahead of it</b>, not that it will be ready shortly.",
  },
  {
    t: "WANT IT SOONER",
    rows: [
      ["launchctl kickstart (no -k)", "starts the Mac's sweep job", "ok"],
      ["Start-ScheduledTask over ssh", "starts the PC's sweep task", "ok"],
      ["both", "no-ops if a sweep is running", "ok"],
      ["running the sweep yourself", "never: no lock file", "bad"],
    ],
    lede: "A trigger starts a pass; it does not pick a file, and a sweep already running <b>won't notice a config change</b>. Both triggers are safe because they do nothing when a sweep is already going.",
  },
  {
    t: "TRULY URGENT",
    rows: [
      ["copy to the machine with no backlog", "scp -p, to keep the mtime", "ok"],
      ["or transcribe-media", "a text file, not a record", "warn"],
      ["editing the records", "never: the only copy", "bad"],
    ],
    lede: "If a file is urgent and deep in the queue there are two honest options: <b>copy it with scp -p</b> to the idle machine, or bypass steno with transcribe-media for a one-off.",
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
