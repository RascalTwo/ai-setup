# ai-setup

My personal AI coding-agent setup — rules, skills, tools, MCP servers and a dev pipeline
— shared across **Claude Code** and **OpenAI Codex**. One repo is the source of truth; a
deterministic installer symlinks it into place for both. Published so others can borrow
from it; opinionated and macOS-flavored.

**This file is how to install it. Nothing else, on purpose** — the rest is explained
properly, with diagrams, in two explorables:

| | |
|---|---|
| 🧭 **[The AI setup tour →](https://rascaltwo.github.io/ai-setup/rascal-ai-setup-tour/)** | **What this is and how it works.** Sixteen stops through the machinery, then chapters on the rules file, the skills ecosystem, talking to it by voice, how every tool and skill declares itself, where state lives, and what the installer can't do. This is the real README. |
| 💭 **[How I Use AI →](https://rascaltwo.github.io/ai-setup/how-i-use-ai/)** | **Why it is shaped this way.** Fifteen principles in three arcs. The tour shows the machine; this says what the machine is for. |

Its sibling is **[retinue](https://github.com/RascalTwo/retinue)** ([tour](https://rascaltwo.github.io/retinue/retinue-tour/)): the sixteen small services that work on my behalf, which these agents lean on.

## Install

```bash
git clone https://github.com/RascalTwo/ai-setup
cd ai-setup
npm ci
node install.ts
```

Requires [Node](https://nodejs.org) 24+ + [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
and/or [Codex](https://developers.openai.com/codex). Everything else is detected and skipped
when absent. Idempotent, deterministic and safe to re-run: it never overwrites a real file,
only manages its own symlinks, and self-heals if you move the repo.

| Command | |
|---|---|
| `node install.ts` | the lot — rules, skills, tools, statusline, subagents, MCP |
| `node install.ts --list` | every source and its skills, plus any live skill belonging to no source (what a rebuild would silently lose) |
| `node install.ts --externals` | only the third-party skills in [`skills-lock.json`](skills-lock.json), restored by the pinned `skills` CLI and tracked by reference rather than vendored (plus any overlay's own `skills-lock.json`); add `--dry-run` to preview. `--externals-add owner/repo -s name` adds or refreshes one ([why](docs/adr/2026-11-14-restore-external-skills-from-a-committed-skills-lock.md)) |

Four capabilities the installer **cannot** set up — browser control, desktop control, Google
and Atlassian — are OAuth flows and per-app toggles behind somebody else's UI.
**[What the installer can't do →](https://rascaltwo.github.io/ai-setup/rascal-ai-setup-tour/#manualTitle)** walks through them, including the one
that bites: `computer-use` has to be enabled **per project**.

- **[How it gets installed →](https://rascaltwo.github.io/ai-setup/rascal-ai-setup-tour/#installTitle)** — what the installer actually does, in order.
- **[One pointer, and an empty `~/.claude` →](https://rascaltwo.github.io/ai-setup/rascal-ai-setup-tour/#pointerTitle)** — where everything lands and why.
- **[How a tool or skill declares itself →](https://rascaltwo.github.io/ai-setup/rascal-ai-setup-tour/#manifestTitle)** — the manifest, and where state lives.

## Overlays

Private skills layer on top of the public core as **overlays**: repos (or folders in one) listed in `~/.agents/overlays.json`, a machine-local file because its paths are, picked up automatically by `node install.ts`. Each carries an `overlay.json`, a README and posters, and `node scripts/check-overlays.ts` holds it to that. [`docs/overlays.md`](docs/overlays.md) is the contract (when to make one, what it contains, how it is checked); [`viz-pages/overlays/`](viz-pages/overlays/) is the concept poster. `node install.ts --list` shows each one's description, audience, poster and skills.

## Terms

- **personal skill**: a skill whose manifest says `personal: true`: published in ai-setup or an overlay but installed only on a machine whose `~/.agents/install.json` says `"personal": true` (or with `--personal`).
- **skills lock**: a repo's committed `skills-lock.json`, the skills CLI's record of the third-party skills it restores. This repo and each overlay with third-party skills keep their own.
- **external skill**: a third-party skill installed from someone else's repo rather than owned in `skills/`; it lives only in `~/.agents/skills` and a skills lock.
- **external patch**: `<root>/patches/<skill>.patch`, a committed local edit to an external skill that `node install.ts --externals` reapplies after restoring the skill.
- **overlay**: a private repo, or a folder in one, whose skills layer on top of this public core; listed in `~/.agents/overlays.json`, identified by its `overlay.json`, and held to [`docs/overlays.md`](docs/overlays.md) by `scripts/check-overlays.ts`.
- **overlay poster**: an overlay's own poster at `viz-pages/overlay-<name>/` in that overlay: what it is for, who it is for, its skills; checked to the same structure as a skill poster, and never published from this repo.
