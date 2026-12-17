import { stepper, need, esc, arrowMarkers, connect, labelBox, type Box } from "@viz/kit";

// ── 1. the sorter: which repo does a skill belong in? ─────────────────────────────────────────

type RepoId = "core" | "acme" | "globex" | "initech";
interface Skill {
  id: string;
  ask: string;
  lands: RepoId;
  as: string;
  why: string;
}

const REPOS: Record<RepoId, { name: string; who: string; open: boolean }> = {
  core: { name: "ai-setup", who: "anyone: it is public", open: true },
  acme: { name: "ai-setup-acme", who: "everyone at Acme Corp", open: false },
  globex: { name: "ai-setup-acme-globex", who: "whoever may see Globex's details", open: false },
  initech: { name: "ai-setup-acme-initech", who: "whoever may see Initech's details", open: false },
};

const SKILLS: Skill[] = [
  {
    id: "generic",
    ask: "Get AWS credentials for any account",
    lands: "core",
    as: "aws-creds",
    why: "Nothing in it is secret and every machine benefits. <b>A skill that is generic stays in the core.</b>",
  },
  {
    id: "org",
    ask: "Acme's AWS accounts and release process",
    lands: "acme",
    as: "acme-aws",
    why: "It names Acme's things and everyone at Acme may read it: <b>an organisation's skill</b> goes in <code>ai-setup-&lt;org&gt;</code>.",
  },
  {
    id: "client",
    ask: "Globex's hostnames and ticket queues",
    lands: "globex",
    as: "globex-tickets",
    why: "Only people who may see Globex's details may read it: <b>a client's skill</b> goes in <code>ai-setup-&lt;org&gt;-&lt;client&gt;</code>, never in the org-wide overlay.",
  },
  {
    id: "child-globex",
    ask: "Globex's flavour of aws-creds",
    lands: "globex",
    as: "aws-creds-globex",
    why: "A client-specific child of a generic skill. The parent stays in the core; the child is <b><code>&lt;parent&gt;-&lt;client&gt;</code></b> in that client's overlay.",
  },
  {
    id: "child-initech",
    ask: "Initech's flavour of aws-creds",
    lands: "initech",
    as: "aws-creds-initech",
    why: "Same parent, a different client, so a <b>different overlay</b>. A client never shares an overlay with another client.",
  },
];

const sortBtns = need("#sort-skills");
const sortRepos = need("#sort-repos");
const sortWhy = need("#sort-why");

function renderSort(pick: Skill): void {
  for (const b of sortBtns.querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset["id"] === pick.id));
  for (const r of sortRepos.querySelectorAll<HTMLElement>(".repo")) {
    const hit = r.dataset["repo"] === pick.lands;
    r.classList.toggle("hit", hit);
    const slot = need(".slot", r);
    slot.innerHTML = hit ? `<code>${esc(pick.as)}</code>` : "";
  }
  sortWhy.innerHTML = pick.why;
}

sortBtns.innerHTML = SKILLS.map(
  (s) =>
    `<button type="button" data-id="${s.id}" data-viz-id="sort-${s.id}" data-label="${esc(s.ask)}" aria-pressed="false">${esc(s.ask)}</button>`,
).join("");
sortRepos.innerHTML = Object.entries(REPOS)
  .map(([id, r]) => {
    return `<div class="repo ${r.open ? "pub" : "priv"}" data-repo="${id}" data-viz-id="sort-repo-${id}" data-label="${esc(r.name)}">
      <div class="rn"><span class="lock">${r.open ? "PUBLIC" : "PRIVATE"}</span><code>${esc(r.name)}</code></div>
      <div class="rw">${esc(r.who)}</div><div class="slot"></div></div>`;
  })
  .join("");
sortBtns.addEventListener("click", (ev) => {
  const t = ev.target;
  if (!(t instanceof HTMLElement)) return;
  const id = t.closest("button")?.dataset["id"];
  const s = SKILLS.find((x) => x.id === id);
  if (s) renderSort(s);
});
const first = SKILLS[3] ?? SKILLS[0];
if (first) renderSort(first);

// ── 2. a generic stepper figure: optional diagram, a table of rows, a lede ───────────────────

type Row = [string, string, "ok" | "bad"];
interface Step {
  t: string;
  rows: Row[];
  lede: string;
  on?: string[]; // diagram ids lit in this step
}

function figure(root: HTMLElement, steps: Step[], hashKey: string): void {
  const rowsEl = need(".rows", root);
  const lede = need(".lede", root);
  const pos = need(".pos", root);
  const play = need(".play", root);
  const render = (i: number): void => {
    const s = steps[i];
    if (!s) return;
    for (const el of root.querySelectorAll<SVGElement | HTMLElement>("[data-node]")) {
      const lit = s.on?.includes(el.dataset["node"] ?? "") ?? false;
      el.classList.toggle("lit", lit);
      el.classList.toggle("dim", !lit);
    }
    rowsEl.innerHTML =
      `<div class="st-t">${i + 1} · ${esc(s.t)}</div>` +
      s.rows
        .map(
          ([k, v, st]) =>
            `<div class="row"><span>${k}</span><span class="${st}">${st === "ok" ? "✓" : "✗"} ${v}</span></div>`,
        )
        .join("");
    lede.innerHTML = s.lede;
    pos.textContent = `${i + 1} / ${steps.length}`;
  };
  const st = stepper({ n: steps.length, onStep: render, autoplayMs: 3200, hashKey, target: root });
  let on = false;
  const stopPlay = (): void => {
    on = false;
    play.textContent = "▶ play";
  };
  need(".next", root).addEventListener("click", () => {
    st.next();
    stopPlay();
  });
  need(".prev", root).addEventListener("click", () => {
    st.prev();
    stopPlay();
  });
  play.addEventListener("click", () => {
    on = !on;
    if (on) st.play();
    else st.pause();
    play.textContent = on ? "❚❚ pause" : "▶ play";
  });
  render(st.current);
}

// ── 3. the install diagram: every box defined once, every edge derived from them ─────────────

const N: Record<string, Box> = {
  list: { x: 195, y: 2, w: 170, h: 52 },
  flag: { x: 385, y: 2, w: 170, h: 52 },
  core: { x: 0, y: 112, w: 170, h: 50 },
  acme: { x: 0, y: 172, w: 170, h: 50 },
  globex: { x: 0, y: 232, w: 170, h: 50 },
  install: { x: 250, y: 100, w: 200, h: 200 },
  claude: { x: 500, y: 56, w: 200, h: 50 },
  agents: { x: 500, y: 112, w: 200, h: 50 },
  codex: { x: 500, y: 168, w: 200, h: 50 },
  ext: { x: 500, y: 224, w: 200, h: 50 },
  listing: { x: 500, y: 280, w: 200, h: 50 },
};
const LABEL: Record<string, string> = {
  list: "<b>~/.agents/overlays.json</b><i>paths, this machine</i>",
  flag: "<b>--overlay &lt;dir&gt;</b><i>one run only</i>",
  core: "<b>ai-setup</b><i>the public core</i>",
  acme: "<b>ai-setup-acme</b><i>private overlay</i>",
  globex: "<b>ai-setup-acme-globex</b><i>private overlay</i>",
  install:
    "<b>node install.ts</b><i>roots = [core, …overlays]</i><u>linkSkills(root)</u><u>skills CLI per lock</u><u>prefs merge, in order</u><u>--list</u>",
  claude: "<b>~/.claude/skills/&lt;name&gt;</b><i>symlink into the checkout</i>",
  agents: "<b>~/.agents/skills/&lt;name&gt;</b><i>if ~/.codex exists</i>",
  codex: "<b>~/.codex/config.toml</b><i>prefs, overlay wins</i>",
  ext: "<b>third-party skills</b><i>--externals, a lock per root</i>",
  listing: "<b>--list report</b><i>each source, and strays</i>",
};
const EDGES: [string, string][] = [
  ["list", "install"],
  ["flag", "install"],
  ["core", "install"],
  ["acme", "install"],
  ["globex", "install"],
  ["install", "claude"],
  ["install", "agents"],
  ["install", "codex"],
  ["install", "ext"],
  ["install", "listing"],
];
const box = (id: string): Box => {
  const b = N[id];
  if (!b) throw new Error(`no node ${id}`);
  return b;
};
need("#flow").innerHTML =
  arrowMarkers({ "ah-dim": "#30363d", "ah-lit": "#4ec9b0" }) +
  EDGES.map(
    ([a, b]) =>
      `<path data-node="e-${a}-${b}" data-viz-id="edge-${a}-${b}" data-label="${a} to ${b}" d="${connect(box(a), box(b))}" fill="none" marker-end="url(#ah-dim)" />`,
  ).join("") +
  Object.keys(N)
    .map((id) => {
      const b = box(id);
      return `<g data-node="${id}" data-viz-id="node-${id}" data-label="${id}"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" />${labelBox(b, LABEL[id] ?? "", "nd")}</g>`;
    })
    .join("");

const flowSteps: Step[] = [
  {
    t: "READ THE LIST",
    on: ["list", "flag", "install", "e-list-install", "e-flag-install"],
    rows: [
      ["~/.agents/overlays.json", "{ overlays: […] }", "ok"],
      ["~/ in a path", "expanded to $HOME", "ok"],
      ["--overlay &lt;dir&gt;", "pushed on, this run", "ok"],
      ["no overlays.json", "core only, as before", "ok"],
    ],
    lede: "The list is a plain file of paths. <b>It lives on the machine, not in any repo</b>, because paths are per machine and the core is public. Missing file: <code>install.ts</code> behaves exactly as it did before overlays existed.",
  },
  {
    t: "LINK EVERY SKILL",
    on: [
      "core",
      "acme",
      "globex",
      "install",
      "claude",
      "agents",
      "e-core-install",
      "e-acme-install",
      "e-globex-install",
      "e-install-claude",
      "e-install-agents",
    ],
    rows: [
      ["linkSkills(core)", "skills/* → both paths", "ok"],
      ["linkSkills(ai-setup-acme)", "same function, same links", "ok"],
      ["linkSkills(ai-setup-acme-globex)", "same function, same links", "ok"],
      ["a real file where a link goes", "SKIP, never clobbered", "bad"],
    ],
    lede: "Core first, then each overlay in list order, <b>through the one function</b>. Every folder under a root's <code>skills/</code> becomes a symlink in <code>~/.claude/skills/</code>, and in <code>~/.agents/skills/</code> when Codex is installed. An existing symlink is replaced; a real file is left alone with a warning.",
  },
  {
    t: "MERGE CODEX PREFS",
    on: [
      "core",
      "acme",
      "globex",
      "install",
      "codex",
      "e-core-install",
      "e-acme-install",
      "e-globex-install",
      "e-install-codex",
    ],
    rows: [
      ["core settings/codex/config-prefs.toml", "applied first", "ok"],
      ["each overlay's, in list order", "applied after", "ok"],
      ["same key in both", "the overlay's value", "ok"],
      ["written above the first [table]", "managed tables untouched", "ok"],
    ],
    lede: "<code>config.toml</code> mixes your prefs with tables Codex manages, so it can't be a symlink. The prefs from every root are merged key by key, <b>later roots overwriting earlier ones</b>, then written into the top of the file. That is how an overlay carries a value the public core must not.",
  },
  {
    t: "RESTORE THIRD-PARTY SKILLS",
    on: [
      "core",
      "acme",
      "globex",
      "install",
      "ext",
      "e-core-install",
      "e-acme-install",
      "e-globex-install",
      "e-install-ext",
    ],
    rows: [
      ["roots with a skills-lock.json", "each restored on its own", "ok"],
      ["patches/&lt;skill&gt;.patch", "reapplied after restore", "ok"],
      ["needs the network", "opt-in: --externals", "bad"],
    ],
    lede: "A lock and its patches belong to <b>the repo that wrote them</b>. The core restores its own; an overlay with a <code>skills-lock.json</code> restores its own. Only with <code>--externals</code>, since it reaches the network.",
  },
  {
    t: "SEE WHERE EVERYTHING CAME FROM",
    on: [
      "core",
      "acme",
      "globex",
      "install",
      "listing",
      "e-core-install",
      "e-acme-install",
      "e-globex-install",
      "e-install-listing",
    ],
    rows: [
      ["ai-setup", "its skills listed", "ok"],
      ["ai-setup-acme", "its skills listed", "ok"],
      ["a link no source claims", "NOT IN ANY SOURCE", "bad"],
    ],
    lede: "<code>--list</code> changes nothing. It names each source and the skills it contributes, then looks at what is <b>actually linked</b> and shouts about any link no source accounts for: a skill a rebuild would silently lose.",
  },
];
figure(need("#fig-flow"), flowSteps, "flow");

// ── 4. the strict check ───────────────────────────────────────────────────────────────────────

const checkSteps: Step[] = [
  {
    t: "FIND THE OVERLAYS",
    rows: [
      ["~/code/ai-setup-acme", "listed", "ok"],
      ["~/code/ai-setup-acme-globex", "listed", "ok"],
      ["--overlay &lt;dir&gt;", "just that one", "ok"],
    ],
    lede: "Every overlay in <code>~/.agents/overlays.json</code>, or the one directory you hand it. It is <b>the same list <code>install.ts</code> links from</b>, so the check cannot be about different overlays than the install.",
  },
  {
    t: "READ overlay.json",
    rows: [
      ["name", "matches the folder", "ok"],
      ["description", "one sentence", "ok"],
      ["audience", "who may read it", "ok"],
      ["repo", "only optional until it is committed", "ok"],
      ["name: ai-setup-acm in folder ai-setup-acme", "must match", "bad"],
    ],
    lede: "The overlay's identity. <b>Any problem fails the run</b>, there is no warning tier. The last row is an example of a failure, not a finding.",
  },
  {
    t: "README AND OVERLAY POSTER",
    rows: [
      ["README.md", "what for, who reads, why separate", "ok"],
      ["viz-pages/overlay-&lt;name&gt;/", "the overlay's own poster", "ok"],
      ["no overlay poster", "fail", "bad"],
    ],
    lede: "The README says who may read the overlay and why it is separate from the core and from other overlays. The overlay's poster says what it is for, who it is for, and what skills it holds.",
  },
  {
    t: "EVERY SKILL, AS IN THE CORE",
    rows: [
      ["skills/&lt;name&gt;/SKILL.md", "a rascaltwo-ai-setup manifest", "ok"],
      ["requires", "resolves, in core or any overlay", "ok"],
      ["viz-pages/skill-&lt;skill&gt;/", "a poster to the poster standard", "ok"],
      ["a skill with no poster", "fail", "bad"],
    ],
    lede: "The same checks the core's own skills pass, which is how an overlay skill is a <b>first-class member</b>. The poster half is <code>check-posters.ts --overlays</code>, so the poster standard stays one rule in one place.",
  },
  {
    t: "FAIL THE COMMIT",
    rows: [
      ["ai-setup pre-commit", "when a staged file touches overlay machinery", "ok"],
      ["each overlay's pre-commit", "on every commit", "ok"],
      ["exit code", "non-zero on any problem", "bad"],
    ],
    lede: "Both ends run it, so <b>an overlay can't drift from the contract</b> whichever side changed. It exits non-zero on any problem, which is what lets it gate a commit.",
  },
];
figure(need("#fig-check"), checkSteps, "check");
