---
name: app-panel
description: "An MCP server (packaged as a skill) with a floating panel beside the Claude Code terminal for anything visual: the `show` tool puts your own HTML or a page by URL there, the `progress` tool and `app-panel-progress` command show a long task's progress, and MCP Apps (the interactive `ui://` views an MCP server's tools carry) open there too; what the user does in it comes back into the session. This skill is its setup: use it to add or remove a server whose tools have views, or when the panel or an MCP App doesn't show. To put something in the panel, call `show` or `progress` directly."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  integrates:
    herdr: the panel follows its pane, hidden while another pane is focused
    ghostty: the panel sits at the terminal window's corner
    viz-overlay: on macOS the panel is a viz-overlay page when viz-overlay is installed (a one-week trial from 2026-11-11)
  requires:
    commands: [node]
    manual:
      - "macOS + Xcode command line tools to build the floating panel (helper/build); on Windows, Edge or Chrome (helper/panel.ps1); elsewhere, views open in a browser tab"
      - "herdr, for a view's messages to reach the session (they are typed into the session's pane)"
---

# app-panel: a visual panel and MCP Apps host for Claude Code

Claude Code runs MCP tools but drops their `ui://` views. `host.ts` is one MCP server that fills the gap until Claude Code renders MCP Apps itself, at which point this skill is deleted:

- **show**: its own tool puts HTML the model writes (any library or site may load) or a page by URL in the panel. In that HTML, `panel.send(text)` messages the model;
- **progress**: its other tool shows a long task as one view updated in place (stages, a real count or a bar filling toward an estimate, then green or red). The `app-panel-progress` command (`progress.ts`) posts to the same function, finding the host through `~/.agents/state/app-panel/sessions/<pane>.json`, whose `due` (the latest running deadline) also feeds the herdr sidebar's ⏳ (`tools/statusline/statusline-eta.sh`) and whose `running` (each running task's title, stage, start and deadline) feeds `kelpie status`; given `-- <command>` it wraps the command and finishes the bar by its exit code. The host's instructions tell every session to use one of them for work over a minute;
- **proxy**: it connects to the servers in `~/.config/app-panel/servers.json` and offers their tools as `<server>__<tool>`;
- **bridge**: every view goes in the one panel per session, newest on top and earlier ones in its list; a view's own tool calls reach its server through the official `AppBridge`;
- **deliver**: what a view sends the model (`ui/message`) is typed into the session's herdr pane as `[app-panel · <title>] <text>`, with the view's latest model context attached.

## Steps

1. **Register a server with views** in `~/.config/app-panel/servers.json`, not with `claude mcp add`: a server Claude Code connects to directly loses its views. The shape is Claude Code's own `mcpServers` (`command`/`args`/`env`, or `url`), so an entry moves over as is. A name must not contain `__`.
2. **Register the host once**: `claude mcp add -s user app-panel -- node <this skill>/host.ts` (after `npm install` in this skill). New sessions pick up servers.json changes; a running one needs `/mcp` reconnect.
3. **Put the command on PATH once**: `ln -s <this skill>/progress.ts ~/.local/bin/app-panel-progress`.
4. Done when `/mcp` shows app-panel connected with the `<server>__<tool>` tools listed, and calling one with a view opens the panel.

To keep app-panel off a machine, put `{"skip": ["app-panel"]}` in that machine's `~/.agents/install.json` (in no repo). The installer then unregisters the host and removes the Windows shim instead of installing them.

## Gotchas

- macOS, trial from 2026-11-11 (decide by 2026-11-18 whether viz-overlay replaces `helper/Panel.swift`, ADR `docs/adr/2026-11-11-keep-viz-overlay-beside-app-panel.md`): when `viz-overlay` is on PATH the host runs `viz-overlay show <panel page> --target Ghostty --when pane --no-close`, and `page/host.html` draws the card itself at Ghostty's top-right corner (drag it by its top strip; the offset is kept in `~/.agents/state/app-panel/place.json`). The overlay ends with the host. `APP_PANEL_OVERLAY=` (empty) in the host's environment goes back to the helper, which needs `helper/build` once; without either, views open in a browser tab.
- Windows: `install.ts` installs the dependencies, registers the host and adds the `app-panel-progress.cmd` shim. The panel is `helper/panel.ps1`: an always-on-top Edge (or Chrome) `--app` window in a throwaway InPrivate profile, with the browser's own frame cropped off by a window region so only the page shows. It is placed once beside the terminal (the nearest ancestor process with a window, else the front window) and doesn't follow it afterwards or hide when you leave it. The page (`page/host.html?win=1`) draws the grip, ↗ and – buttons, follows its content's height and the view's width by resizing and moving the window itself (top-right corner fixed), and folds to a pill whose title starts with ◉, which panel.ps1 reads to crop the window to the pill.
- The panel shows only while Ghostty is frontmost and the session's herdr pane (`$HERDR_PANE_ID`) is focused. A view for a pane the user isn't looking at waits, hidden.
- Outside herdr (no `$HERDR_PANE_ID`) a view's messages have nowhere to go, and the view gets an error back. While a permission prompt is open herdr refuses to type, so the host retries every 2s for up to 10 minutes.
- Claude Code channels were the first delivery route; their dev flag stops every launch at a warning screen, so herdr typing replaced them. Switch back once channels accept a custom server without that flag.
- `app-panel-progress` outside a herdr session with app-panel (no session file) still runs its command, without a bar. A finished task given the same title again starts a new view; a successful one folds the panel 5s after it ends.
- A view opened again from the list starts fresh: its page reloads and gets its tool input and result again.
- A `show` by URL is framed at a fixed 640px height (another origin can't be measured), and `panel.send` isn't available inside it.
- Not yet bridged: view permissions (camera, mic), file downloads, display modes other than inline, and app-provided tools.
- The ext-apps example servers need `uv run --with 'mcp<2' …`: they import `FastMCP`, which mcp 2.x renamed.

Why MCP Apps and not another spec: [reference/research.md](reference/research.md).
