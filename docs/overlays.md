# Overlays

An **overlay** is a private repo (or a folder in one) whose skills layer on top of this public core. `install.ts` links an overlay's skills exactly as it links its own, so an overlay skill is a first-class member of the setup: it carries a manifest, has a poster, and passes the same checks. This file is the contract every overlay meets; `scripts/check-overlays.ts` enforces it.

## When to make one

Make an overlay when a skill can't be public:

- **an organisation's** skills, readable by everyone there (`ai-setup-sai`: Source Allies);
- **a client's** skills (`ai-setup-sai-fmh`, `ai-setup-sai-fhlbdm`): one overlay per client, so the organisation-wide overlay holds no client's details and no client's skills sit with another's.

Who can read an overlay is whoever can read the repo it is committed in. Put it in a repo whose readers may see everything in it.

A skill that is generic stays in the core. Its client-specific child goes in that client's overlay, named `<parent>-<client>` (`omnissa-horizon-vdi-fhlbdm` is the FHLB Des Moines child of `omnissa-horizon-vdi`). An overlay is named `ai-setup-<org>` or `ai-setup-<org>-<client>`.

## Wiring

`~/.agents/overlays.json` lists the overlays on this machine, as paths (`{ "overlays": ["~/code/ai-setup-acme"] }`). It is machine-local because paths are; it is not committed here. A listed overlay that isn't cloned on this machine is skipped. `node install.ts` links every overlay's skills; `node install.ts --list` shows each overlay's description, audience and poster, and the skills it contributes; `--overlay <dir>` adds one for a single run.

## What an overlay contains

Required:

| Path | What it holds |
|---|---|
| `overlay.json` | The overlay's identity (below). |
| `README.md` | What it's for, who may read it, and why it is separate from the core and from other overlays. |
| `skills/<name>/SKILL.md` | One folder per skill, each with a `rascaltwo-ai-setup` manifest, exactly as in the core. A skill name is unique across the core and every overlay: `install.ts` links the core and then each overlay, so a second skill of the same name would silently replace the first. |
| `viz-pages/overlay-<overlay name>/` | The overlay's own poster (`overlay-ai-setup-acme/`): what it is for, who can read it, its skills. Held to the same poster standard as a skill poster. |
| `viz-pages/skill-<skill>/` | A poster per skill, to [`viz-pages/POSTER-STANDARD.md`](../viz-pages/POSTER-STANDARD.md). |

Optional, each meaning what it means in the core: `skills-lock.json` (third-party skills), `patches/` (external patches), `settings/codex/config-prefs.toml` (Codex prefs; an overlay's win), `scripts/`, `plans/`.

### `overlay.json`

```json
{
  "name": "ai-setup-acme",
  "description": "Acme Corp's skills: its AWS accounts, its data graph, its release process.",
  "audience": "Everyone at Acme Corp",
  "repo": "https://github.com/acme/ai-snippets"
}
```

- `name` matches the overlay's folder name.
- `description` is one sentence: what its skills are for.
- `audience` says who can read it: whoever can read the repo it is committed in.
- `repo` is where it is committed. Optional only while it is not committed anywhere yet.

## Publishing

Overlay content is never published from this repo: the core's poster site is public, and an overlay is private by definition. An overlay is committed in its own repo, and its posters publish wherever that repo publishes, if anywhere. A poster that is only committed is fine.

## Checks

`node scripts/check-overlays.ts` checks every overlay in `~/.agents/overlays.json` (or `--overlay <dir>` for one): its `overlay.json`, its README, its overlay poster, and every skill's manifest, `requires` and poster (`check-posters.ts --overlays`). It fails on any problem. It runs in this repo's pre-commit when a staged file touches the overlay machinery, and in each overlay repo's pre-commit, so an overlay can't drift from this contract.

An overlay repo's pre-commit runs it with one line, which checks every overlay folder in that repo (those in `overlays.json` under it, and any folder holding an `overlay.json`):

```sh
sh ~/.agents/ai-setup/scripts/overlay-pre-commit.sh || exit 1
```

Git hooks are per clone, so every clone of an overlay repo needs that line in its own `.git/hooks/pre-commit`.
