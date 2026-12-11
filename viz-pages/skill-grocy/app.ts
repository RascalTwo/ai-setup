import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "RESOLVE THE WORDS",
    rows: [
      ["dictated name", "'Grossy' is Grocy; names may be misheard", "warn"],
      ["every word in the name", "matches active products only", "ok"],
      ["two or more match", "refuses, lists id:12 and id:15", "warn"],
      ["picking one itself", "never", "bad"],
    ],
    lede: "The script matches every word against active product names. When more than one fits, even for an exact name, it <b>refuses and lists ids</b>; the person chooses and the choice comes back as <b>id:12</b>.",
  },
  {
    t: "RESOLVE THE PLACE",
    rows: [
      ["--at <location>", "named place, exactly one", "ok"],
      ["no --at", "the product's own location", "ok"],
      ["set or move, several places", "ask which: --at or --from", "warn"],
      ["weighed with its container", "refuses: use Grocy's page", "bad"],
    ],
    lede: "A product held in several places is a question for the person, never a default. Products counted by <b>weighing them with their container</b> can't be changed safely from here.",
  },
  {
    t: "SNAPSHOT",
    rows: [
      ["GET /stock/products/<id>/entries", "every entry, with place and due date", "ok"],
      ["by_location(entries)", "per-place totals before the change", "ok"],
      ["total, opened", "also kept, for consume and open", "ok"],
    ],
    lede: "Before touching anything, the script records <b>what Grocy holds right now</b>. The check at the end compares the new state with this one, not with what was typed.",
  },
  {
    t: "CHANGE",
    rows: [
      ["add", "POST .../add, transaction_type purchase", "ok"],
      ["consume, open, transfer", "their own endpoints", "ok"],
      ["set N", "adds or consumes the difference", "ok"],
      ["--due missing", "product's default, else 2999-12-31", "warn"],
    ],
    lede: "One request per command. <b>set</b> is an inventory correction for that place only. With no date the product's own default applies, else Grocy's own <b>never due</b>, so an expiry date is never invented.",
  },
  {
    t: "READ BACK",
    rows: [
      ["GET entries again", "what Grocy says now", "ok"],
      ["before + amount == after?", "per place, or in total", "ok"],
      ["other places", "unchanged on set", "ok"],
      ["a write that errors", "may or may not have happened", "warn"],
    ],
    lede: "<b>report()</b> prints each entry with its amount, place and due date, then tests the expectations. A write that failed to reach the server says so and tells the agent to look at <b>history</b> before retrying.",
  },
  {
    t: "REPORT",
    rows: [
      ["last line", "confirmed, or NOT confirmed: <what failed>", "ok"],
      ["exit code", "0 or 1", "ok"],
      ["undo with: undo <id>", "one line per transaction", "ok"],
    ],
    lede: "The agent repeats the <b>amount and place the script printed</b>. If it says NOT confirmed, that is what gets reported, with a look at <b>history</b> and <b>find</b> before another attempt.",
  },
  {
    t: "UNDO",
    rows: [
      ["undo <transaction>", "POST /stock/transactions/<id>/undo", "ok"],
      ["re-read bookings", "any still not undone?", "ok"],
      ["a change later ones build on", "undo those first", "warn"],
    ],
    lede: "Each change prints its transaction id and <b>history</b> lists the recent ones. Undo reads the bookings back too, and ends <b>undone (confirmed)</b> or <b>NOT confirmed</b> the same way.",
  },
  {
    t: "KEY STAYS PUT",
    rows: [
      ["~/.config/grocy/url, token", "token file locked to its owner", "ok"],
      ["setup", "key typed hidden, never in chat", "ok"],
      ["redirects", "refused: the key can't be sent elsewhere", "ok"],
      ["api path", "must start with /api/", "warn"],
    ],
    lede: "The API key has full rights, so the script never follows a redirect and only appends paths to the saved URL. A 401 says <b>the key was rejected</b> and points at making a new one.",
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
