---
name: app-panel
description: "Visual panel beside the Claude Code terminal and host for MCP Apps (`ui://` views). Use to add or remove an MCP server whose tools have views, or when the panel or an MCP App doesn't show. To put something in the panel, call `show` or `progress` directly."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  integrates:
    herdr: the panel follows its pane, hidden while another pane is focused
    ghostty: the panel sits at the terminal window's corner
    viz-overlay: on macOS the panel is a viz-overlay page when viz-overlay is installed
  requires:
    commands: [node]
    manual:
      - "macOS + Xcode command line tools to build the floating panel (helper/build); on Windows, Edge or Chrome (helper/panel.ps1); elsewhere, views open in a browser tab"
      - "herdr, for a view's messages to reach the session (they are typed into the session's pane)"
---

# app-panel: a visual panel and MCP Apps host for Claude Code

Claude Code runs MCP tools but drops their `ui://` views. `host.ts` is one MCP server that fills the gap until Claude Code renders MCP Apps itself, at which point this skill is deleted:

- **show**: its own tool puts HTML the model writes (any library or site may load) or a page by URL in the panel. In that HTML, `panel.send(text)` messages the model;
- **progress**: its other tool shows a long task as one view updated in place (stages, a real count or a bar filling toward an estimate, then green or red). The `app-panel-progress` command (`progress.ts`) posts to the same function; given `-- <command>` it wraps the command and finishes the bar by its exit code. The host's instructions tell every session to use one of them for work over a minute;
- **proxy**: it connects to the servers in `~/.config/app-panel/servers.json` and offers their tools as `<server>__<tool>`;
- **bridge**: every view goes in the one panel per session, newest on top and earlier ones in its list; a view's own tool calls reach its server through the official `AppBridge`;
- **deliver**: what a view sends the model (`ui/message`) is typed into the session's herdr pane as `[app-panel · <title>] <text>`, with the view's latest model context attached.

## Steps

1. **Register a server with views** in `~/.config/app-panel/servers.json`, not with `claude mcp add`: a server Claude Code connects to directly loses its views. The shape is Claude Code's own `mcpServers` (`command`/`args`/`env`, or `url`), so an entry moves over as is. A name must not contain `__`.
2. **Register the host once**: `claude mcp add -s user app-panel -- node <this skill>/host.ts` (after `npm install` in this skill). New sessions pick up servers.json changes; a running one needs `/mcp` reconnect.
3. **Put the command on PATH once**: `ln -s <this skill>/progress.ts ~/.local/bin/app-panel-progress`.
4. Done when `/mcp` shows app-panel connected with the `<server>__<tool>` tools listed, and calling one with a view opens the panel.

To keep app-panel off a machine, put `{"skip": ["app-panel"]}` in that machine's `~/.agents/install.json` (in no repo). The installer then unregisters the host and removes the Windows shim instead of installing them.

## When something is off

When the panel or an MCP App doesn't show, a view's messages don't arrive, you are on Windows or using the macOS overlay, or a `show` by URL or a view opened from the list behaves oddly, read `reference/troubleshooting.md`. It also holds how `app-panel-progress` finds its session's host.

Why MCP Apps and not another spec: [reference/research.md](reference/research.md).
