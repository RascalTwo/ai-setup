#!/usr/bin/env node
// Deterministic installer for this AI-agent setup. Requires Node 24+ (and `npm ci` once, for smol-toml).
//
// Links this repo's skills + rules into Claude Code (~/.claude) and Codex
// (~/.codex, ~/.agents) via symlinks, so editing a live file edits the repo.
//
// Nothing of ours goes in ~/.claude by choice. The only entries there are the ones
// Claude Code looks up by name (CLAUDE.md, settings.json, agents/, skills/);
// everything else is addressed through ~/.agents/ai-setup, the single pointer.
// Idempotent, safe to re-run, never overwrites a real (non-symlink) file, and
// self-heals if the repo moves (re-run it from the new location).
//
//   npm ci && node install.ts
//
// Machine-local options live in ~/.agents/install.json, which is in no repo, so a sync never
// overwrites it. {"skip": ["app-panel"]} leaves app-panel off this machine; {"personal": true}
// installs personal skills (below), which a stranger's install leaves out.
//
// "Full setup = layer both repos": run this repo's installer, then the private
// overlay's. Each links its own skills; order doesn't matter.

import { existsSync, lstatSync, statSync, unlinkSync, mkdirSync, readdirSync, symlinkSync,
         readFileSync, writeFileSync, appendFileSync, readlinkSync, renameSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";

const REPO = import.meta.dirname;
const HOME = homedir();
const CLAUDE_DIR = join(HOME, ".claude");
const CODEX_DIR = join(HOME, ".codex");
const AGENTS_SKILLS = join(HOME, ".agents", "skills"); // Codex user skill path
const POINTER = join(HOME, ".agents", "ai-setup");     // the one machine-local path
const haveCodex = existsSync(CODEX_DIR);

function lstatSafe(p: string) { try { return lstatSync(p); } catch { return null; } }
function statSafe(p: string) { try { return statSync(p); } catch { return null; } } // follows symlinks

// Idempotent symlink; refuses to clobber a real (non-symlink) file.
function link(target: string, name: string): void {
  const st = lstatSafe(name); // lstat: does not follow the link
  if (st?.isSymbolicLink()) unlinkSync(name);
  else if (st) { console.warn(`  SKIP (real file, not a symlink): ${name}`); return; }
  mkdirSync(dirname(name), { recursive: true });
  symlinkSync(target, name);
  console.log(`  ${name} -> ${target}`);
}

const installOpts: { skip?: string[]; personal?: boolean } =
  (() => { try { return JSON.parse(readFileSync(join(HOME, ".agents", "install.json"), "utf8")); } catch { return {}; } })();
// Personal skills (`personal: true` in the manifest) are published to read, not installed:
// they serve only this setup's owner. Opt in per machine, or once with --personal.
// Why: docs/adr/2026-12-09-publish-personal-skills-without-installing-them.md
const withPersonal = installOpts.personal === true || process.argv.includes("--personal");
const skippedPersonal: string[] = [];
function isPersonal(skillDir: string): boolean {
  try {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(skillDir, "SKILL.md"), "utf8"));
    return fm ? (parseYaml(fm[1]) as any)?.["rascaltwo-ai-setup"]?.personal === true : false;
  } catch { return false; } // no SKILL.md or unparsable frontmatter: install it, as before
}

// Link every skill dir under <root>/skills into both agents' skill paths.
function linkSkills(root: string): void {
  const d = join(root, "skills");
  for (const name of existsSync(d) ? readdirSync(d) : []) {
    const src = join(d, name);
    if (!statSafe(src)?.isDirectory()) continue; // follow symlinks: overlays may gather skills via links
    if (!withPersonal && isPersonal(src)) { skippedPersonal.push(name); continue; }
    link(src, join(CLAUDE_DIR, "skills", name));
    if (haveCodex) link(src, join(AGENTS_SKILLS, name));
  }
}

// Overlays: private/company repos reuse THIS installer instead of shipping their
// own — one source of truth, no drift. An overlay is any repo with a `skills/`
// dir; there is no second shape, so a repo that is itself one skill puts it at
// `skills/<name>/` like everyone else.
//
// The LIST cannot live in this file: it is machine-local paths, and this repo is
// public. It lives at ~/.agents/overlays.json — a real file, or a symlink into a
// private repo if you want it versioned; readFileSync neither knows nor cares.
// No manifest → this installer behaves exactly as it did before.
//
//   { "overlays": ["~/code/my-private-setup", "~/code/some-tool"] }
const OVERLAYS_MANIFEST = join(HOME, ".agents", "overlays.json");
const untilde = (p: string) => (p.startsWith("~/") ? join(HOME, p.slice(2)) : resolve(p));

const overlays: string[] = existsSync(OVERLAYS_MANIFEST)
  ? (JSON.parse(readFileSync(OVERLAYS_MANIFEST, "utf8")).overlays ?? []).map(untilde)
  : [];
for (let i = 2; i < process.argv.length; i++) // `--overlay <dir>` still works, for one-offs
  if (process.argv[i] === "--overlay" && process.argv[i + 1]) overlays.push(resolve(process.argv[++i]));

const skillsOf = (root: string): string[] =>
  (existsSync(join(root, "skills")) ? readdirSync(join(root, "skills")) : [])
    .filter((n) => statSafe(join(root, "skills", n))?.isDirectory());

// What `--list` says about an overlay besides its skills: its overlay.json description and audience, and its poster (docs/overlays.md).
function overlayIdentity(root: string): string[] {
  let id: { description?: string; audience?: string } | null = null;
  try { id = JSON.parse(readFileSync(join(root, "overlay.json"), "utf8")); } catch { /* shown as missing below */ }
  const poster = join(root, "viz-pages", `overlay-${basename(root)}`, "index.html");
  return [
    ...(id ? [`description: ${id.description ?? "✗ none"}`, `audience: ${id.audience ?? "✗ none"}`] : ["✗ overlay.json missing or unreadable"]),
    existsSync(poster) ? `poster: ${poster}` : `✗ poster missing: ${poster}`,
  ];
}

// `--list`: what is installed, and from where. Changes nothing.
if (process.argv.includes("--list")) {
  const known = new Map<string, string>(); // skill name -> source repo
  for (const root of [REPO, ...overlays]) {
    const skills = skillsOf(root);
    console.log(`${root}  — ${skills.length}`);
    if (root !== REPO) for (const l of overlayIdentity(root)) console.log(`    ${l}`);
    for (const n of skills) {
      known.set(n, root);
      console.log(`    ${n}${!withPersonal && isPersonal(join(root, "skills", n)) ? "  (personal: not installed)" : ""}`);
    }
  }
  // Live but unaccounted for: hand-linked, or from a repo nobody wrote down. This
  // is the part with teeth — an unlisted skill is one a rebuild silently loses.
  const live = existsSync(AGENTS_SKILLS) ? readdirSync(AGENTS_SKILLS) : [];
  const strays = live.filter((n) => lstatSafe(join(AGENTS_SKILLS, n))?.isSymbolicLink() && !known.has(n));
  console.log(strays.length ? `\nNOT IN ANY SOURCE (${strays.length}) — add to ${OVERLAYS_MANIFEST}:` : "\nNo strays.");
  for (const n of strays) console.log(`    ${n} -> ${readlinkSync(join(AGENTS_SKILLS, n))}`);
  process.exit(0);
}

// Third-party skills, restored from each root's committed skills-lock.json (this repo's, then every
// overlay's) by the skills CLI. Opt-in (network): `node install.ts --externals [--dry-run] [--force]
// [--frozen-lockfile]`; add or refresh one with `node install.ts --externals-add [--in <root>] <skills add args>`
// (e.g. `--externals-add owner/repo -s name`; re-adding refreshes the lock entry). ADR 2026-11-14.
// A local edit to an external skill lives in <root>/patches/<skill>.patch and is reapplied after both. ADR 2026-11-21.
// Does only this and exits, before any link is touched: run from a worktree, a full install
// would point ~/.agents/ai-setup and every link at that worktree.
const SKILLS_CLI = "skills@1.10.1"; // pinned: the lock format and restore behaviour are this version's
// Since 1.10.0 `add` and `update` run a skills.sh security audit (shown before install, never bypassed here: no
// --bypass-audit). `add --yes` shows flagged findings and installs anyway; `install` (restore) audits nothing, it
// puts back the locked hashes, and it records any missing commit pin in the lock. ADR 2026-12-03.
const AGENT_ARGS = ["-a", "claude-code", "-a", "codex"];

// The CLI is project-scoped: lock at <cwd>/skills-lock.json, skills at <cwd>/.agents/skills (and per-agent links
// in <cwd>/.claude/skills). So run it with cwd=$HOME and the root's lock copied in for the duration: skills land in
// the real global dirs with correct relative links, and the lock is copied back into the repo afterwards. A copy,
// not a symlink: since 1.9.0 the CLI writes the lock atomically (temp file + rename), which replaces a symlink.
// Returns the CLI's exit code.
function skillsCli(root: string, args: string[]): number {
  // The audit is part of the telemetry switch: with either variable set it is skipped without a word.
  if (args[0] === "add" && (process.env.DO_NOT_TRACK || process.env.DISABLE_TELEMETRY))
    console.error("  warning: DO_NOT_TRACK/DISABLE_TELEMETRY is set, so the CLI skips its security audit of this skill");
  const lock = join(HOME, "skills-lock.json"), aside = `${lock}.moved`, rootLock = join(root, "skills-lock.json");
  if (lstatSafe(aside)) { console.error(`  ${aside} exists (an earlier run died?): put it back or delete it first`); return 1; }
  const moved = lstatSafe(lock) !== null; // a stray project lock from an old `skills add` run in $HOME
  if (moved) renameSync(lock, aside);
  copyFileSync(rootLock, lock);
  // Windows: npx is npx.cmd, which Node only starts through a shell; without one spawnSync fails with ENOENT and prints nothing.
  try { return spawnSync("npx", ["-y", SKILLS_CLI, ...args], { cwd: HOME, stdio: "inherit", shell: process.platform === "win32" }).status ?? 1; }
  finally { copyFileSync(lock, rootLock); unlinkSync(lock); if (moved) renameSync(aside, lock); }
}

// A restore puts back the upstream files, and a patched skill never matches its lock, so every restore undoes the edit.
// Returns the number of patches that failed to apply.
function applyPatches(root: string): number {
  const dir = join(root, "patches");
  let failed = 0;
  for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".patch")) : []) {
    const patch = join(dir, f), cwd = join(AGENTS_SKILLS, f.slice(0, -".patch".length));
    if (spawnSync("git", ["apply", "--reverse", "--check", patch], { cwd }).status === 0) { console.log(`  ${f}: already applied`); continue; }
    const ok = spawnSync("git", ["apply", patch], { cwd, stdio: "inherit" }).status === 0;
    console.log(ok ? `  ${f}: applied` : `  ${f}: FAILED (upstream changed under it? regenerate the patch)`);
    if (!ok) failed++;
  }
  return failed;
}

if (process.argv.includes("--externals")) {
  console.log("== External skills (skills-lock.json) ==");
  const flags = process.argv.filter((a) => ["--dry-run", "--force", "--frozen-lockfile"].includes(a));
  let failed = 0;
  for (const root of [REPO, ...overlays].filter((r) => existsSync(join(r, "skills-lock.json")))) {
    console.log(`  ${root}`);
    failed += skillsCli(root, ["install", ...AGENT_ARGS, ...flags]) ? 1 : 0;
    if (!flags.includes("--dry-run")) failed += applyPatches(root);
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv.includes("--externals-add")) {
  const rest = process.argv.slice(process.argv.indexOf("--externals-add") + 1);
  const at = rest.indexOf("--in");
  const root = at >= 0 ? resolve(rest.splice(at, 2)[1]) : REPO;
  const code = skillsCli(root, ["add", ...rest, ...AGENT_ARGS, "--yes"]);
  process.exit(applyPatches(root) || code);
}

console.log(`Installing from: ${REPO}`);

console.log("== Pointer ==");
// The ONE place this machine records where the repo lives. Everything this repo
// installs is addressed through it as $HOME/.agents/ai-setup/<tool>/..., which is
// a machine-independent address a PUBLIC settings.json can safely name. It sits
// beside overlays.json because that file solved the same problem first: a list of
// absolute local paths that must not be published.
//
// A symlink and not an env var: hooks inherit the environment of whoever launched
// Claude Code, and launchd does not read a shell profile — a nightly job that
// runs `claude -p` would find an env var unset exactly there. A dangling symlink
// is also visible to ls; an unset variable is visible to nobody.
link(REPO, POINTER);

console.log("== Git hooks ==");
// The repo's hooks live in .githooks/ (tracked), not .git/hooks/ (per clone, never reviewed):
// pre-commit runs scripts/check.ts --staged, pre-push is the drop guard.
spawnSync("git", ["-C", REPO, "config", "core.hooksPath", ".githooks"]);
console.log("  core.hooksPath = .githooks");

console.log("== Rules ==");
link(join(REPO, "CLAUDE.md"), join(CLAUDE_DIR, "CLAUDE.md")); // Claude reads CLAUDE.md (-> AGENTS.md)
if (haveCodex) link(join(REPO, "AGENTS.md"), join(CODEX_DIR, "AGENTS.md")); // Codex reads AGENTS.md

console.log("== Skills ==");
linkSkills(REPO);
for (const root of overlays) { console.log(`  overlay: ${root}`); linkSkills(root); }
if (skippedPersonal.length) console.log(`  skipped ${skippedPersonal.length} personal skill(s): ${skippedPersonal.join(", ")} (--personal, or "personal": true in ~/.agents/install.json, to include)`);

console.log("== Subagents ==");
// Authored once in subagents/.ruler/agents/, compiled by Ruler to each native
// format (committed), symlinked here. Editing them needs Ruler; installing does not.
// Claude Code gets NO ~/.claude/agents link: every listed agent costs context in every
// session and subagent. r2-gauntlet / r2-sdlc start a general-purpose agent that reads
// subagents/.claude/agents/<name>.md instead.
if (haveCodex) {
  const codexAgents = join(REPO, "subagents", ".codex", "agents");
  for (const f of existsSync(codexAgents) ? readdirSync(codexAgents) : [])
    if (f.endsWith(".toml")) link(join(codexAgents, f), join(CODEX_DIR, "agents", f));
}

console.log("== Statusline (Claude Code) ==");
const settingsDir = join(REPO, "settings", "claude-code");
// The widget scripts are never linked: ccstatusline.json names them through the
// pointer, and they find each other with dirname "$0". Only the config itself is
// linked, to ccstatusline's own default path — machine-independent already, so the
// tracked settings.json needs no --config and names no path at all.
//
// Keep that link pointing at a file that EXISTS. ccstatusline does not error on a
// missing config — it writes a fresh default one at the path, which through a
// dangling symlink means silently replacing your widgets with the stock set, in
// the repo. Move this file and re-run the installer in the same breath.
const ccConfig = join(REPO, "tools", "statusline", "ccstatusline.json");
// Windows: ccstatusline runs each widget command through cmd.exe, which can't run a
// .sh or expand $HOME. So write a real file there instead of the link, with every
// widget wrapped in Git Bash. Re-generated on every install, so edits to
// ccstatusline.json still reach this machine.
if (existsSync(ccConfig) && process.platform === "win32") {
  const git = spawnSync("where", ["git"], { encoding: "utf8" }).stdout?.split(/\r?\n/)[0]?.trim() ?? "";
  const bash = git ? join(dirname(dirname(git)), "bin", "bash.exe") : "";
  if (!existsSync(bash)) console.warn("  Git Bash not found — statusline widgets will show exit:1");
  else {
    const cc = JSON.parse(readFileSync(ccConfig, "utf8"));
    for (const line of cc.lines ?? [])
      for (const w of line)
        if (w.type === "custom-command" && w.commandPath)
          w.commandPath = `"${bash}" -c "${w.commandPath.replaceAll('"', '\\"')}"`;
    const dest = join(HOME, ".config", "ccstatusline", "settings.json");
    mkdirSync(dirname(dest), { recursive: true });
    if (existsSync(dest) || lstatSync(dest, { throwIfNoEntry: false })) unlinkSync(dest);
    writeFileSync(dest, JSON.stringify(cc, null, 2) + "\n");
    console.log(`  wrote ${dest} (widgets via Git Bash)`);
  }
} else if (existsSync(ccConfig))
  link(ccConfig, join(HOME, ".config", "ccstatusline", "settings.json"));

console.log("== settings.json (Claude Code) ==");
// No machine-specific paths remain (marketplace removed) → symlink for write-through,
// like everything else. link() refuses to clobber an existing real settings.json.
link(join(settingsDir, "settings.json"), join(CLAUDE_DIR, "settings.json"));

// Claude Code keeps MCP servers in ~/.claude.json, which it rewrites constantly and
// fills with per-project state — not a file to symlink or hand-edit. Go through the
// CLI instead; `mcp get` is a clean 0/1 probe, so this stays idempotent.
// Codex keeps its servers in config.toml, which we already merge into. Mirror there.
const MCP_SERVERS: Record<string, string[]> = {   // name → uvx args, identical on both agents
  "basic-memory": ["basic-memory", "mcp"],
  voicemode: ["--refresh", "--from", "voice-mode", "voicemode-mcp-launcher"],
};
for (const [name, args] of Object.entries(MCP_SERVERS)) {
  console.log(`== MCP: ${name} ==`);
  const probe = spawnSync("claude", ["mcp", "get", name]);
  const manual = `claude mcp add -s user ${name} -- uvx ${args.join(" ")}`;
  if (probe.error) console.warn("  claude CLI not found — skipping Claude Code registration");
  else if (probe.status === 0) console.log("  already registered with Claude Code");
  else if (spawnSync("claude", ["mcp", "add", "-s", "user", name, "--", "uvx", ...args],
                     { stdio: "inherit" }).status === 0)
    console.log("  registered with Claude Code (user scope)");
  else console.warn(`  registration failed — run manually: ${manual}`);

  if (haveCodex) {
    const cfg = join(CODEX_DIR, "config.toml");
    const body = existsSync(cfg) ? readFileSync(cfg, "utf8") : "";
    // Parse to detect robustly; append (not re-stringify) so Codex's own comments/order survive.
    let registered: boolean;
    try { registered = Boolean((parseToml(body) as any).mcp_servers?.[name]); }
    catch { registered = new RegExp(`^\\[mcp_servers\\.${name}\\]`, "m").test(body); } // unparseable -> regex fallback
    if (registered) {
      console.log(`  already registered in ${cfg}`);
    } else {
      appendFileSync(cfg, `\n[mcp_servers.${name}]\ncommand = "uvx"\nargs = ${JSON.stringify(args)}\n`);
      console.log(`  appended [mcp_servers.${name}] to ${cfg}`);
    }
  }
}

console.log("== app-panel (visual panel MCP server) ==");
// Not a uvx server: a Node script in the skill, which needs its node_modules first.
// The Mac got this by hand once; a fresh machine (the Windows PC) gets it here.
const panelDir = join(CLAUDE_DIR, "skills", "app-panel");
const skip: string[] = installOpts.skip ?? [];
if (skip.includes("app-panel")) { // off on this machine: undo an earlier install instead
  const probe = spawnSync("claude", ["mcp", "get", "app-panel"]);
  if (!probe.error && probe.status === 0 && spawnSync("claude", ["mcp", "remove", "-s", "user", "app-panel"], { stdio: "inherit" }).status === 0)
    console.log("  skipped (~/.agents/install.json): unregistered from Claude Code");
  else console.log("  skipped (~/.agents/install.json)");
  const shim = join(HOME, ".local", "bin", "app-panel-progress.cmd");
  if (existsSync(shim)) unlinkSync(shim);
} else if (existsSync(join(panelDir, "host.ts"))) {
  if (!existsSync(join(panelDir, "node_modules")))
    spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: panelDir, stdio: "inherit", shell: process.platform === "win32" });
  const probe = spawnSync("claude", ["mcp", "get", "app-panel"]);
  if (probe.error) console.warn("  claude CLI not found — skipping Claude Code registration");
  else if (probe.status === 0) console.log("  already registered with Claude Code");
  else if (spawnSync("claude", ["mcp", "add", "-s", "user", "app-panel", "--", "node", join(panelDir, "host.ts")],
                     { stdio: "inherit" }).status === 0)
    console.log("  registered with Claude Code (user scope)");
  else console.warn(`  registration failed — run manually: claude mcp add -s user app-panel -- node ${join(panelDir, "host.ts")}`);
  // The Mac symlinks progress.ts onto PATH; Windows can't run a shebang, so a .cmd does it.
  if (process.platform === "win32") {
    const shim = join(HOME, ".local", "bin", "app-panel-progress.cmd");
    mkdirSync(dirname(shim), { recursive: true });
    writeFileSync(shim, `@node "${join(panelDir, "progress.ts")}" %*\r\n`);
    console.log(`  ${shim}`);
  }
}

console.log("== Codex prefs (config.toml) ==");
// config.toml mixes user prefs (top-level scalars) with Codex-managed tables
// ([plugins], [projects], ...). We can't symlink it, so we merge the desired scalars
// into the region ABOVE the first [table] — a bare TOML key after a table header
// would bind to that table. Machine-managed tables are copied through untouched.
// Prefs come from settings/codex/config-prefs.toml in the core AND each overlay
// (overlay wins), so personal/dangerous values stay out of the public installer.
if (haveCodex) {
  const desired: Record<string, unknown> = {};
  for (const root of [REPO, ...overlays]) {
    const pf = join(root, "settings", "codex", "config-prefs.toml");
    if (existsSync(pf)) Object.assign(desired, parseToml(readFileSync(pf, "utf8")));
  }
  const keys = Object.keys(desired);
  if (keys.length) {
    const cfg = join(CODEX_DIR, "config.toml");
    const fmt = (v: unknown) => (typeof v === "string" ? JSON.stringify(v) : String(v));
    const lines = (existsSync(cfg) ? readFileSync(cfg, "utf8") : "").split("\n");
    let firstTable = lines.findIndex((l) => /^\s*\[/.test(l));
    if (firstTable === -1) firstTable = lines.length;
    const head = lines.slice(0, firstTable);
    const tail = lines.slice(firstTable);
    let changed = false;
    for (const k of keys) {
      const line = `${k} = ${fmt(desired[k])}`;
      const idx = head.findIndex((l) => new RegExp(`^\\s*${k}\\s*=`).test(l));
      if (idx === -1) { head.unshift(line); changed = true; }
      else if (head[idx] !== line) { head[idx] = line; changed = true; }
    }
    if (changed) {
      writeFileSync(cfg, [...head, ...tail].join("\n"));
      console.log(`  merged into ${cfg}: ${keys.join(", ")}`);
    } else {
      console.log(`  already current: ${keys.join(", ")}`);
    }
  }
}

console.log("== RTK (token compression) ==");
// Deterministic command-output compression via a PreToolUse hook in Claude Code's settings.json
// (symlinked above) → `rtk hook claude`. If rtk isn't installed the hook no-ops. Codex runs with
// no hooks at all: docs/adr/2026-12-09-run-codex-with-no-hooks.md.
{
  const haveRtk = spawnSync("rtk", ["--version"]).status === 0;
  if (haveRtk) console.log("  rtk already installed");
  else if (spawnSync("brew", ["--version"]).status === 0) {
    console.log("  installing rtk via brew…");
    spawnSync("brew", ["install", "rtk"], { stdio: "inherit" });
  } else console.warn("  rtk missing and brew unavailable — install manually: https://github.com/rtk-ai/rtk");

}

// Append a TOML block to a file we do not own, once: detect with a marker, append rather than
// re-stringify, so the tool's own comments and ordering survive.
function appendTomlIfAbsent(cfg: string, block: string, marker: RegExp, label: string): void {
  const body = existsSync(cfg) ? readFileSync(cfg, "utf8") : "";
  if (marker.test(body)) { console.log(`  already present: ${label}`); return; }
  mkdirSync(dirname(cfg), { recursive: true });
  appendFileSync(cfg, (body && !body.endsWith("\n") ? "\n" : "") + "\n" + block);
  console.log(`  appended ${label} to ${cfg}`);
}

// herdr reads %APPDATA%\herdr\config.toml on Windows, ~/.config/herdr elsewhere.
const IS_WIN = process.platform === "win32";
const HERDR_CFG = IS_WIN
  ? join(process.env.APPDATA ?? join(HOME, "AppData", "Roaming"), "herdr", "config.toml")
  : join(HOME, ".config", "herdr", "config.toml");
const haveHerdr = spawnSync("herdr", ["--version"]).status === 0;

console.log("== herdr ==");
// ~/.config/herdr holds live state (sockets, logs, session.json) and herdr rewrites
// config.toml itself during keybinding migrations, so prefs are MERGED, not symlinked
// — a rewrite would replace a symlink with a real file and silently detach the repo.
// See settings/herdr/settings-map.md.
if (!haveHerdr) {
  console.warn("  herdr not installed — skipping (https://herdr.dev; the sidebar keys need the RascalTwo/herdr fork, see settings/herdr/settings-map.md)");
} else {
  // settings.json registers a SessionStart hook pointing at herdr's generated
  // agent-state script. herdr owns that file ("reinstalling overwrites this file"),
  // so regenerate it here instead of tracking a copy that would go stale.
  // Not on Windows: there settings.json is a symlink into this repo, and ai-sync
  // generates the hook wrapper itself (tools/ai-sync/ai-sync.ts).
  if (!IS_WIN) spawnSync("herdr", ["integration", "install", "claude"], { stdio: "inherit" });

  // `integration install` also writes its own SessionStart entry into settings.json,
  // hardcoding an absolute path next to the portable $HOME entry this repo tracks.
  // Without this, every install adds another duplicate and the hook fires N times.
  {
    const sf = join(settingsDir, "settings.json");
    const cfg = JSON.parse(readFileSync(sf, "utf8"));
    const starts: any[] = cfg.hooks?.SessionStart ?? [];
    const cmds = (e: any) => (e?.hooks ?? []).map((h: any) => h?.command ?? "");
    const kept = starts.filter((e) =>
      !cmds(e).some((c: string) => /herdr-agent-state\.sh/.test(c)) ||
       cmds(e).some((c: string) => c.includes("$HOME")));
    const seen = new Set<string>();
    const final = kept.filter((e) => {
      const k = JSON.stringify(e);
      return seen.has(k) ? false : (seen.add(k), true);
    });
    if (final.length !== starts.length) {
      cfg.hooks.SessionStart = final;
      writeFileSync(sf, JSON.stringify(cfg, null, 2) + "\n");
      console.log(`  removed ${starts.length - final.length} duplicate SessionStart hook(s) added by herdr`);
    }
  }

  const prefs = join(REPO, "settings", "herdr", "config-prefs.toml");
  // kitty_graphics only serves ttyimgspool (on Windows that needs WezTerm nightly).
  if (existsSync(prefs))
    appendTomlIfAbsent(HERDR_CFG, readFileSync(prefs, "utf8"),
                       // Guard on the NEWEST pref in config-prefs.toml — a machine that already
                       // has the older ones would otherwise never receive additions.
                       /^\s*kitty_graphics\s*=/m, "[experimental] kitty_graphics");
}

console.log("== ttyimgspool (terminal screenshot gallery) ==");
// Viewer + PostToolUse hook. Both are addressed through the pointer, so neither
// is linked: the hook registration rides along in the symlinked settings.json and
// names the pointer path. Only the herdr keybinding and chafa need wiring here.
{
  const dir = join(REPO, "tools", "ttyimgspool");

  // chafa does the rendering. Without it the hook still spools images and only the
  // viewer comes up blank, so a missing chafa is a warning, not a failure.
  if (spawnSync("chafa", ["--version"]).status === 0) console.log("  chafa already installed");
  else if (spawnSync("brew", ["--version"]).status === 0) {
    console.log("  installing chafa via brew…");
    spawnSync("brew", ["install", "chafa"], { stdio: "inherit" });
  } else console.warn("  chafa missing and brew unavailable — install manually: brew install chafa (Windows: winget install hpjansson.Chafa)");

  // The keybinding belongs to this tool, not to herdr. `~` is not expanded by herdr
  // in the command field, so bake the absolute path in at install time.
  const keybind = join(dir, IS_WIN ? "herdr-keybind.windows.toml" : "herdr-keybind.toml");
  if (haveHerdr && existsSync(keybind))
    appendTomlIfAbsent(HERDR_CFG, readFileSync(keybind, "utf8").replaceAll("~/", `${HOME}/`),
                       /^command\s*=.*ttyimgspool/m, "[[keys.command]] prefix+i");   // not a bare /ttyimgspool/: a comment mentioning it would block the append
  // The plugin turns Ctrl+click on an inline image into a full-pane view.
  // `plugin link` is idempotent and survives herdr restarts.
  if (haveHerdr)
    spawnSync("herdr", ["plugin", "link", join(dir, "herdr-plugin")], { stdio: "ignore" });
  // A borrowed plain-click scheme (`ttyimgspool-link <scheme>`) is remembered in the
  // spool; rebuild its helper app, which lives outside the repo in ~/Applications.
  const scheme = join(HOME, ".agents", "state", "ttyimgspool", ".link-scheme");
  if (process.platform === "darwin" && existsSync(scheme))
    spawnSync(join(dir, "ttyimgspool-link"), [readFileSync(scheme, "utf8").trim()], { stdio: "inherit" });
  if (haveHerdr)
    console.warn("  herdr needs a FULL restart for kitty_graphics: `herdr server stop`, then reattach");
}

console.log("== claude-tab (prefix+a → new herdr tab running claude) ==");
{
  const dir = join(REPO, "tools", "claude-tab");

  // Same deal as ttyimgspool: the binding belongs to this tool, and herdr does
  // not expand `~` in the command field, so bake the absolute path in here.
  const keybind = join(dir, IS_WIN ? "herdr-keybind.windows.toml" : "herdr-keybind.toml");
  if (haveHerdr && existsSync(keybind))
    appendTomlIfAbsent(HERDR_CFG, readFileSync(keybind, "utf8").replaceAll("~/", `${HOME}/`),
                       /claude-tab/, "[[keys.command]] prefix+a");

  if (spawnSync("jq", ["--version"]).status !== 0)
    console.warn("  jq missing — claude-tab parses herdr's JSON with it: brew install jq");
}

console.log("== run-tab (prefix+c → new herdr tab running a typed command) ==");
{
  // Same as claude-tab, plus unbinding herdr's own new_tab from prefix+c. That goes
  // inside an existing [keys] table if there is one: a second [keys] header is invalid TOML.
  if (haveHerdr && existsSync(HERDR_CFG)) {
    const cfg = readFileSync(HERDR_CFG, "utf8");
    if (!/^\s*new_tab\s*=/m.test(cfg))
      writeFileSync(HERDR_CFG, /^\[keys\]\s*$/m.test(cfg)
        ? cfg.replace(/^\[keys\]\s*$/m, '[keys]\nnew_tab = ""')
        : cfg + '\n[keys]\nnew_tab = ""\n');
  }
  const keybind = join(REPO, "tools", "run-tab", IS_WIN ? "herdr-keybind.windows.toml" : "herdr-keybind.toml");
  if (haveHerdr && existsSync(keybind))
    appendTomlIfAbsent(HERDR_CFG, readFileSync(keybind, "utf8").replaceAll("~/", `${HOME}/`),
                       /run-tab/, "[[keys.command]] prefix+c / prefix+shift+c");
}

console.log("== auto-handoff (prefix+shift+a → on/off for the focused pane) ==");
{
  // Its Stop hook and statusline widget ride along in the symlinked settings; only the key needs wiring.
  const keybind = join(REPO, "tools", "auto-handoff", "herdr-keybind.toml");
  if (haveHerdr && !IS_WIN)
    appendTomlIfAbsent(HERDR_CFG, readFileSync(keybind, "utf8").replaceAll("~/", `${HOME}/`),
                       /^command\s*=.*auto-handoff/m, "[[keys.command]] prefix+shift+a");
}

console.log("== voicemode-hold (karaoke transcript pane + prefix+j hold) ==");
// A live transcript pane that highlights voicemode's speech word by word, and a
// key that holds an utterance open so you can say something into the gap without
// ending the turn — the counterpart to prefix+m, which ends it outright. Their
// PreToolUse/PostToolUse registrations ride along in the symlinked settings.json
// and name the pointer path, so only the keybinding needs wiring here.
{
  const dir = join(REPO, "tools", "voicemode-hold");

  // The capture runs under voice-mode's own interpreter, not system python3:
  // sounddevice and numpy are guaranteed to be there because voicemode records
  // with them, and nowhere else.
  const vmPython = join(HOME, ".local", "share", "uv", "tools", "voice-mode", "bin", "python");
  if (!existsSync(vmPython))
    console.warn(`  voice-mode not installed at ${vmPython} — prefix+j stays inert until: uv tool install voice-mode`);

  // The keybinding belongs to this tool, not to herdr. `~` is not expanded by
  // herdr in the command field, so bake the absolute paths in at install time.
  const keybind = join(dir, "herdr-keybind.toml");
  if (haveHerdr && !IS_WIN && existsSync(keybind))
    appendTomlIfAbsent(HERDR_CFG, readFileSync(keybind, "utf8").replaceAll("~/", `${HOME}/`),
                       /voicemode-hold/, "[[keys.command]] prefix+j");
}

// Every keybinding above was appended to config.toml on DISK, but the running
// server keeps whatever it loaded at startup. A renamed tool path therefore stays
// broken — silently, since the key still fires, it just runs a file that moved —
// until the server is told to re-read. Idempotent and cheap, so run it every time
// rather than tracking whether anything above actually appended.
if (haveHerdr) {
  const reload = spawnSync("herdr", ["server", "reload-config"], { encoding: "utf8" });
  console.log(reload.status === 0
    ? "  herdr config reloaded — keybindings live now"
    : "  herdr not running — config loads on next start");
}

console.log("== herdr-autolabel (living tab names from a local model) ==");
// Stop hook, addressed through the pointer — its registration rides along in the
// symlinked settings.json and there is nothing to link. No-ops outside herdr, so
// it is safe everywhere. Only the model it calls is worth checking for.
{
  const model = "qwen2.5-coder:7b";
  const have = spawnSync("ollama", ["list"], { encoding: "utf8" });
  if (have.status !== 0) console.warn(`  ollama missing — herdr-autolabel stays a no-op until: brew install ollama && ollama pull ${model}`);
  else if (!have.stdout.includes(model)) console.warn(`  model missing — run: ollama pull ${model}`);
  else console.log(`  ${model} already pulled`);
  if (haveHerdr)
    appendTomlIfAbsent(HERDR_CFG, readFileSync(join(REPO, "tools", "herdr-autolabel", "herdr-sidebar.toml"), "utf8"),
                       /^\s*\[ui\.sidebar\.agents\]/m, "[ui.sidebar.agents] one-line rows");
  // space-agents plugin: the macOS/Linux one runs python3, Windows has its own PowerShell port.
  if (haveHerdr && IS_WIN)
    spawnSync("herdr", ["plugin", "link", join(REPO, "tools", "herdr-autolabel", "herdr-plugin-windows")], { stdio: "ignore" });
}

console.log("== ai-tidemark (what each rate-limit window actually cost) ==");
// Recorder + poller + Codex scraper, all addressed through the pointer: the
// statusLine entry rides along in the symlinked settings.json and names
// $HOME/.agents/ai-setup/tools/ai-tidemark/, so nothing here needs linking.
//
// Three things DO need doing, and launchd will not do any of them.
{
  const dir = join(REPO, "tools", "ai-tidemark");
  const state = join(HOME, ".agents", "state", "ai-tidemark");

  // 1. The tool was called usage-history, and its history cannot be regenerated.
  //    Move it once and leave the old path as a symlink, so nothing is copied, nothing
  //    is deleted, and anything still pointing at the old path keeps working.
  const legacy = join(HOME, ".agents", "state", "usage-history");
  if (existsSync(legacy) && !lstatSync(legacy).isSymbolicLink() && !existsSync(state)) {
    renameSync(legacy, state);
    symlinkSync(state, legacy);
    console.log("  moved state/usage-history → state/ai-tidemark (old path is a symlink)");
  }

  // 2. The state directories. launchd creates StandardOutPath/StandardErrorPath as
  //    FILES but never their parents, so a job whose log directory is missing dies
  //    before it runs, and can stay silently broken for weeks.
  for (const sub of ["claude-code", "codex", "backups"])
    mkdirSync(join(state, sub), { recursive: true });
  console.log("  state directories ready");

  // 3. The agents themselves stay OPT-IN: installing a
  //    repo should not quietly start polling an endpoint on the user's account.
  const loaded = spawnSync("launchctl", ["list"], { encoding: "utf8" }).stdout ?? "";
  if (loaded.includes("usage-history"))
    console.warn(`  old usage-history launchd agents still loaded — swap them per ${dir}/README.md`);
  else if (loaded.includes("ai-tidemark")) console.log("  launchd agents already loaded");
  else console.log(`  launchd agents not loaded (opt-in) — see ${dir}/README.md`);

  // jq is what the statusline wrapper parses the payload with. Missing, capture
  // silently no-ops and the line still renders, which is the intended failure but
  // an easy one to not notice for a week.
  if (spawnSync("jq", ["--version"]).status !== 0)
    console.warn("  jq missing — ai-tidemark captures nothing until: brew install jq");
}

console.log("== viz-overlay + vdi-status (on PATH) ==");
// vdi-status (omnissa-horizon-vdi) shells out to viz-overlay, whose host is built here, not committed.
if (process.platform === "darwin") {
  const helper = join(REPO, "skills", "viz-overlay", "helper");
  if (!existsSync(join(helper, "viz-overlay")) && spawnSync(join(helper, "build"), { stdio: "inherit" }).status !== 0)
    console.warn(`  viz-overlay build failed (needs the Xcode command line tools): ${join(helper, "build")}`);
  link(join(helper, "viz-overlay"), join(HOME, ".local", "bin", "viz-overlay"));
  link(join(REPO, "skills", "omnissa-horizon-vdi", "status", "vdi-status"), join(HOME, ".local", "bin", "vdi-status"));
}

console.log("== cdp-relay + agent-browser (browser skill) ==");
// agent-browser is the default browser tool (skills/browser); cdp-relay lets it drive the real
// Chrome without stealing focus. launchd runs an installed copy (TCC blocks ~/Desktop), so this
// only gets the parts in place and reports, like ai-tidemark: loading the agent is a README step.
{
  if (spawnSync("agent-browser", ["--version"]).status === 0) console.log("  agent-browser present");
  else if (spawnSync("brew", ["--version"]).status === 0) {
    console.log("  installing agent-browser via brew…");
    spawnSync("brew", ["install", "agent-browser"], { stdio: "inherit" });
    spawnSync("agent-browser", ["install"], { stdio: "inherit" }); // Chrome for Testing, for headless use
  } else console.warn("  agent-browser missing and brew unavailable — npm i -g agent-browser");
  const dir = join(REPO, "tools", "cdp-relay");
  if (!existsSync(join(dir, "node_modules", "ws")))
    spawnSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit" });
  const loaded = spawnSync("launchctl", ["list"], { encoding: "utf8" }).stdout ?? "";
  if (loaded.includes("com.rascaltwo.cdp-relay")) console.log("  cdp-relay launchd agent loaded");
  else console.log(`  cdp-relay launchd agent not loaded — see ${dir}/README.md#install`);
}

console.log("Done. Restart Claude Code / Codex to pick up changes.");
console.log("Manual extras (not scripted): browser extension, computer-use, and the Atlassian");
console.log("connector — enable in each agent's connector/plugin UI (Google is the google skill). Plus Ollama models. See README.");
