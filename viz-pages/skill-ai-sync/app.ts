import { stepper, need, esc } from "@viz/kit";

type Mark = "ok" | "warn" | "bad";
interface Step {
  t: string;
  rows: [string, string, Mark][];
  lede: string;
}

const S: Step[] = [
  {
    t: "WAKE",
    rows: [
      ["launchd StartInterval", "1800 s, on the Mac", "ok"],
      ["Task Scheduler repeat", "30 min, on the PC", "ok"],
      ["loadConfig ~/.agents/ai-sync.json", "hub + repos", "ok"],
      ["a repo not on disk yet", "git clone --origin hub", "warn"],
    ],
    lede: "The <b>same ai-sync.ts</b> runs on both machines. launchd also fires it at load; on the PC a small .ps1 just calls node on it. A configured repo that isn't there is cloned from the hub, so a fresh machine fills itself.",
  },
  {
    t: "GUARD",
    rows: [
      ["branch --show-current", "= the configured branch", "ok"],
      ["rebase-merge, rebase-apply", "absent", "ok"],
      ["MERGE_HEAD, CHERRY_PICK_HEAD", "absent", "ok"],
      ["anything else", "skipped, one line says why", "bad"],
    ],
    lede: "Only the <b>one configured branch</b> is ever touched. On a feature branch, or mid-rebase, the repo is left alone: your work in progress is not ai-sync's to move.",
  },
  {
    t: "FETCH",
    rows: [
      ["git fetch --quiet hub <branch>", "FETCH_HEAD = theirs", "ok"],
      ["rev-parse HEAD", "kept as before", "ok"],
      ["hub unreachable", "skipped, nothing changed", "bad"],
    ],
    lede: "This is the whole failure mode of the NAS being down or the tailnet being off: the fetch fails, the repo is skipped and logged, and <b>nothing is lost or guessed</b>.",
  },
  {
    t: "STASH",
    rows: [
      ["status --porcelain --untracked-files=no", "dirty?", "ok"],
      ["stash push -m 'ai-sync: edits set aside…'", "yes: set aside", "warn"],
      ["untracked files", "never touched", "ok"],
    ],
    lede: "Uncommitted tracked edits are <b>set aside, not discarded</b>, so the rebase has a clean tree to work on. Untracked files don't need it: a rebase never touches them.",
  },
  {
    t: "COMPARE",
    rows: [
      ["theirs is an ancestor of HEAD", "in step, or ahead", "ok"],
      ["HEAD is an ancestor of theirs", "merge --ff-only: pulled", "ok"],
      ["diverged", "git rebase theirs", "warn"],
      ["the rebase fails", "rebase --abort: CONFLICT", "bad"],
    ],
    lede: "Two <b>merge-base --is-ancestor</b> tests pick the outcome. A failed rebase is aborted, so this machine's commits stay exactly as they were, and the line in the log carries the command to resolve it.",
  },
  {
    t: "PUSH + RESTORE",
    rows: [
      ["push --quiet hub HEAD:<branch>", "when ahead", "ok"],
      ["stash apply, then drop", "edits are back", "ok"],
      ["apply conflicts", "reset --merge: edits stay in stash@{0}", "warn"],
    ],
    lede: "A failed push keeps the local commits and the next run retries. If the edits clash with what came in, the tree stays at the <b>new commit</b> and your edits wait in the stash with a line telling you to pop it.",
  },
  {
    t: "LOG + REINSTALL",
    rows: [
      ["run on <host>: 4 in step, 1 pulled", "one line per run", "ok"],
      ["ensureLinks(config.links)", "makes missing symlinks", "ok"],
      ["ai-setup HEAD moved", "install.ts re-run", "ok"],
      ["external-skills.json changed", "with --externals", "warn"],
    ],
    lede: "A quiet run still writes its summary line, so <b>no line at all means the job never started</b>. If ai-setup itself moved, install.ts runs so a new skill pulled onto this machine is linked, not just present.",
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
