---
rascaltwo-ai-setup:
  kind: tool
  state: false
  integrates:
    herdr: prefix+a
  requires:
    commands: [herdr, jq]
---

# claude-tab

`prefix+a` in herdr → a small popup: type the first prompt, pick the model and effort, Enter →
a new tab running `claude --dangerously-skip-permissions --model … --effort …` with that prompt.

| Key | Does |
|---|---|
| Tab | cycles the model: Opus 5.5 → Sonnet 5.5 → Haiku 5.5 → Qwen4 (local) → Qwen4 (PC) |
| ↑ / ↓ | effort: low, medium, high, xhigh, max |
| Enter | launch (empty prompt = a bare session) |
| Esc / Ctrl-C | cancel |

Default is Opus 5.5, medium, the same as `settings.json`: the AI-usage retro (Oct 2026) found Sonnet-by-default
left half the weekly limit unused. No classifier we tried (rules, local LLMs, Haiku/Sonnet/Opus as zero-shot
routers) beat a fixed default at picking the exceptions from the first prompt. So the human picks, with one key.

**Qwen4 (local)** runs `skills/delegate-to-local/scripts/local-claude.py` instead of `claude`: your full setup on Qwen4 served by llama-server on this Mac. It checks memory first and refuses with the biggest memory users listed if Qwen4 can't fit (or warns that other apps will be swapped out), takes about a minute to load and read your setup, maps the effort (Qwen4 has no `medium`, so `medium` becomes `high`), and stops the server when the session ends or the tab closes. No web search or claude.ai connectors in that tab. **Qwen4 (PC)** is the same, with the model on the home PC's GPU (256k context, faster decode) over Tailscale, so this Mac's memory stays free for tests and dev servers; it refuses, suggesting Qwen4 (local), when the PC is off or its GPU is busy. See delegate-to-local's SKILL.md.

## How it works

1. `vared` reads the prompt; `zle` widgets bound to Tab and the arrows change the model/effort and
   redraw the status line under it.
2. The session always lands in the **`~` workspace** at `$HOME`, whichever workspace has focus
   (herdr labels a workspace created at `$HOME` "~", which is how the script finds it). If it's
   gone — a workspace disappears when its last pane closes — the script recreates it
   (`herdr workspace create --cwd ~`) and uses its first tab. Otherwise
   `herdr tab create --workspace <~> --cwd ~ --focus`. No `--label`, so herdr auto-numbers the tab.
   The response carries the pane at `.result.root_pane.pane_id`; the script then focuses the workspace.
3. `herdr pane run "$pane" claude …` makes claude the pane's **foreground** process. The prompt
   travels as a temp file the tab's own shell expands (`"$(cat …)"`), so quotes and newlines survive.

herdr's own agent detection picks claude up from there, so the status dots and notification routing
work as for a hand-started agent.

## Files

| File | Installed to |
|---|---|
| `claude-tab` | `~/.agents/ai-setup/tools/claude-tab/claude-tab` |
| `herdr-keybind.toml` | merged into `~/.config/herdr/config.toml` |

Requires `herdr` and `jq`. After install: `herdr server reload-config`.

## Gotchas

- **`~` is not expanded by herdr** in a `[[keys.command]]` `command` field —
  `install.ts` bakes in the absolute path at install time.
- **A direct chord works too** (`key = "ctrl+alt+a"` instead of `prefix+a`), but
  macOS Option is not Alt in Ghostty unless `macos-option-as-alt` is set, and a
  bespoke chord is one more undocumented thing to remember. `prefix+a` shows up
  in herdr's help with the `description` above; the chord is just muscle memory.
