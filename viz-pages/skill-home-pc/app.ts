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
      ["basic-memory PC note", "alias, tailnet name, user, shell", "ok"],
      ["file missing", "ask for alias and user", "warn"],
      ["re-deriving the connection", "never", "bad"],
    ],
    lede: "The machine's facts are kept <b>out of this public skill</b>, in a private file. The connection already works, so the agent reads it instead of probing for hostnames.",
  },
  {
    t: "IS IT AWAKE",
    rows: [
      ["tailscale status", "node online?", "ok"],
      ["node shows offline", "PC is off: say so, stop", "bad"],
      ["ssh hangs", "almost always Tailscale", "warn"],
    ],
    lede: "A sleeping or powered-off PC is simply unreachable, and there is no remote wake. Checking <b>before</b> touching the ssh config saves the usual wrong hour.",
  },
  {
    t: "CONNECT",
    rows: [
      ["ssh <alias>", "~/.ssh/config, key auth", "ok"],
      ["name resolution", "MagicDNS resolver file or IP", "warn"],
      ["route", "Tailscale tunnel, any network", "ok"],
    ],
    lede: "The alias goes over Tailscale, not the home LAN, so it works from a hotel. On the Mac, <b>.ts.net names resolve only through a hand-placed /etc/resolver file</b>; putting the IP in the ssh config avoids needing it.",
  },
  {
    t: "PICK THE SHELL",
    rows: [
      ["default shell", "cmd.exe, not POSIX", "warn"],
      ["a && b", "chains", "ok"],
      ["a; b", "printed literally: silent no-op", "bad"],
      ["anything bigger", "powershell -NoProfile -c (5.1)", "ok"],
    ],
    lede: "Windows OpenSSH hands the string to <b>cmd.exe</b>. Outer single quotes for the Mac, inner double quotes for PowerShell; past that, write a .ps1 locally and scp it over.",
  },
  {
    t: "RUN",
    rows: [
      ["stdout and exit code", "come back over ssh", "ok"],
      ["admin user's session", "already elevated", "warn"],
      ["network shares, mapped drives", "unreachable: no credentials", "bad"],
    ],
    lede: "Local disk and the GPU are fair game. The session carries <b>no user credentials</b>, so anything needing the user's network identity fails by design, and destructive commands succeed with no UAC step.",
  },
  {
    t: "MOVE FILES",
    rows: [
      ["scp ./a <alias>:'C:/Users/<user>/'", "forward slashes work", "ok"],
      ["scp <alias>:'C:/…/x.log' ./", "pull back", "ok"],
      ["quoting a JSON blob through ssh", "mangled: copy a file instead", "bad"],
    ],
    lede: "When content has colons or JSON quotes, <b>write it to a local file and scp it</b>. Nested quoting through ssh, cmd and PowerShell is where commands quietly do the wrong thing.",
  },
  {
    t: "OUTLIVE THE CALL",
    rows: [
      ["ssh session closes", "OpenSSH kills its children", "bad"],
      ["WSL with nothing holding it", "VM shuts down", "bad"],
      ["schtasks /create … then /run", "task owns the process", "ok"],
      ["log file", "check it grows twice", "ok"],
    ],
    lede: "Anything that must keep running is registered as a <b>Scheduled Task</b>, logs to a file, and is confirmed by seeing the file grow between two checks, not by the connection.",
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
