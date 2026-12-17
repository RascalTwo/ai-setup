import { esc, need, stepper } from "@viz/kit";

type Who = "generic" | "caller";
type Status = "ok" | "bad";
interface Step {
  t: string;
  lane: 0 | 1 | 2;
  who: Who;
  label: string;
  small: string;
  facts: [string, string, Status][];
  lede: string;
}

// Row = what the code may do, column = when it runs (one column per step), colour = who owns it.
const LANES = [
  ["CALLER", "its own workflow"],
  ["AGENT JOB", "read-only token"],
  ["PUBLISH JOB", "the only write token"],
];

const S: Step[] = [
  {
    t: "REQUEST",
    lane: 0,
    who: "caller",
    label: "request",
    small: "trigger",
    facts: [
      ["push changes .claude-run/request.json", "owner-only branch", "ok"],
      ["uses: .../agent-run.yml@<sha>", "issue, prompt, harness-ref", "ok"],
      ["a push made with GITHUB_TOKEN", "starts no workflow", "ok"],
    ],
    lede: "The caller owns the doorway and the secrets. Its first job reads the request and calls the harness with <b>issue</b>, <b>prompt</b> and the commit of ai-setup it is pinned to.",
  },
  {
    t: "INSTALL PINNED SKILLS",
    lane: 1,
    who: "generic",
    label: "install",
    small: "skills",
    facts: [
      ["owner/repo@<sha>[:dir]", "fetched without a token first", "ok"],
      ["SKILLS_READ_TOKEN", "sent for one fetch, never stored", "ok"],
      ["npm ci in skill-packages", "no secrets in the environment", "ok"],
      ["Claude Code version", "pinned in the workflow", "ok"],
    ],
    lede: "Every skill the caller names is linked into <code>~/.claude/skills</code> at a pinned commit, so a run cannot pick up a skill that changed after review.",
  },
  {
    t: "SETUP HOOK",
    lane: 1,
    who: "caller",
    label: "setup",
    small: "hook",
    facts: [
      ["runs once, before Claude", "as the runner user", "ok"],
      ["the caller's secrets", "visible to the hook only", "ok"],
      ["NAME=value lines to $AGENT_ENV_FILE", "mode 0600, then deleted", "ok"],
      ["non-zero exit", "fails the run before Claude", "bad"],
    ],
    lede: "The caller's own non-AI preparation, such as minting a <b>short-lived token</b>. Claude gets that token, not the long-lived secret behind it.",
  },
  {
    t: "ADAPTER: START, ATTACH, REVISE",
    lane: 1,
    who: "caller",
    label: "adapter",
    small: "start",
    facts: [
      ["state-<issue> artifact", "newest one unpacked into $HOME", "ok"],
      ["start <issue> --branch ...", "first round", "ok"],
      ["attach <issue> <file>...", "files from attachments/**", "ok"],
      ["revise <issue> <file>", "once per distinct feedback text", "ok"],
    ],
    lede: "The skill's own CLI, called through <code>bash -c</code>. The harness holds the contract; the <b>adapter</b> holds everything about this skill's run.",
  },
  {
    t: "CLAUDE SESSIONS UNTIL AT REST",
    lane: 1,
    who: "generic",
    label: "Claude",
    small: "sessions",
    facts: [
      ["runs as the agent user", "iptables rejects direct traffic", "ok"],
      ["tinyproxy 127.0.0.1:8888", "host allowlist", "ok"],
      ["status --json atRest", "false: another session, up to 3", "bad"],
      ["narrate.mjs", "check run rewritten every 15 s", "ok"],
    ],
    lede: "Claude's shell holds its own credential, the job's <b>read-only</b> token and the hook's values, nothing else. After each session the harness asks the adapter whether the run is <b>at rest</b>.",
  },
  {
    t: "PACK STATE",
    lane: 1,
    who: "caller",
    label: "adapter",
    small: "pack",
    facts: [
      ["pack <issue> <dir>", "laid out by path under $HOME", "ok"],
      ["upload state-<issue>", "kept 90 days", "ok"],
      ["git format-patch BASE..HEAD", "commits artifact, kept 1 day", "ok"],
    ],
    lede: "Pages and drafts ride in an artifact, not on the branch, so the next round <b>resumes</b> instead of starting over. Claude's commits leave as one patch.",
  },
  {
    t: "PUBLISH, NO AI",
    lane: 2,
    who: "generic",
    label: "publish",
    small: "push",
    facts: [
      ["patch touches .github/ or .env", "refused", "bad"],
      ["patch touches the setup hook", "refused", "bad"],
      ["git am, then git push", "one ref: <prefix><issue>", "ok"],
    ],
    lede: "The only job with <code>contents: write</code> runs no AI. It replays the patch and pushes the <b>run branch</b>. The caller reviews it; no PR is opened.",
  },
];

const stage = need("#stage"),
  lede = need("#lede"),
  pos = need("#pos");

const render = (i: number): void => {
  const s = S[i];
  if (!s) return; // the stepper only asks for 0 … n-1
  const bands = LANES.map(
    ([name, sub], r) =>
      `<div class="band${r === 1 ? " rw" : ""}" style="--r:${r + 1}"></div>` +
      `<div class="lane" style="--r:${r + 1}"><b>${name}</b>${sub}</div>`,
  ).join("");
  const nodes = S.map(
    (n, c) =>
      `<div class="node ${n.who}${c === i ? " on" : c < i ? " past" : ""}" style="--r:${n.lane + 1};--c:${c + 2}"
        data-viz-id="node-${c + 1}" data-label="${esc(n.t.toLowerCase())} (${n.who})"><i class="num">${c + 1}</i><span class="lbl">${n.label}<small>${n.small}</small></span></div>`,
  ).join("");
  const facts = s.facts
    .map(
      ([k, v, st]) => `
      <div><span class="k">${esc(k)}</span>
        <span class="v ${st}">${st === "ok" ? "✓" : "✗"} ${esc(v)}</span></div>`,
    )
    .join("");
  stage.innerHTML =
    `<div style="font-family:var(--mono);font-size:11px;letter-spacing:.14em;color:var(--accent);margin-bottom:10px">${i + 1} · ${s.t}</div>` +
    `<div class="lanes">${bands}${nodes}</div><div class="key">${S.map((n, c) => `<span class="${c === i ? "cur" : ""}">${c + 1} ${n.label} ${n.small}</span>`).join("")}</div><div class="facts">${facts}</div>`;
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
