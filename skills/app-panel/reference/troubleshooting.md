# app-panel troubleshooting and internals

## How `progress` finds its host

The `app-panel-progress` command (`progress.ts`) posts to the same function as the `progress` tool, finding the host through `~/.agents/state/app-panel/sessions/<pane>.json`, whose `due` (the latest running deadline) also feeds the herdr sidebar's ⏳ (`tools/statusline/statusline-eta.sh`) and whose `running` (each running task's title, stage, start and deadline) feeds `kelpie status`.

## Gotchas

- macOS (the two skills stay separate, ADR `docs/adr/2026-11-11-keep-viz-overlay-beside-app-panel.md`): when `viz-overlay` is on PATH the host runs `viz-overlay show <panel page> --target Ghostty --when pane --no-close`, and `page/host.html` draws the card itself at Ghostty's top-right corner (drag it by its top strip; the offset is kept in `~/.agents/state/app-panel/place.json`). The overlay ends with the host. `APP_PANEL_OVERLAY=` (empty) in the host's environment goes back to the helper, which needs `helper/build` once; without either, views open in a browser tab.
- Windows: `install.ts` installs the dependencies, registers the host and adds the `app-panel-progress.cmd` shim. The panel is `helper/panel.ps1`: an always-on-top Edge (or Chrome) `--app` window in a throwaway InPrivate profile, with the browser's own frame cropped off by a window region so only the page shows. It is placed once beside the terminal (the nearest ancestor process with a window, else the front window) and doesn't follow it afterwards or hide when you leave it. The page (`page/host.html?win=1`) draws the grip, ↗ and – buttons, follows its content's height and the view's width by resizing and moving the window itself (top-right corner fixed), and folds to a pill whose title starts with ◉, which panel.ps1 reads to crop the window to the pill.
- The panel shows only while Ghostty is frontmost and the session's herdr pane (`$HERDR_PANE_ID`) is focused. A view for a pane the user isn't looking at waits, hidden.
- Outside herdr (no `$HERDR_PANE_ID`) a view's messages have nowhere to go, and the view gets an error back. While a permission prompt is open herdr refuses to type, so the host retries every 2s for up to 10 minutes.
- Claude Code channels were the first delivery route; their dev flag stops every launch at a warning screen, so herdr typing replaced them. Switch back once channels accept a custom server without that flag.
- `app-panel-progress` outside a herdr session with app-panel (no session file) still runs its command, without a bar. A finished task given the same title again starts a new view; a successful one folds the panel 5s after it ends.
- A view opened again from the list starts fresh: its page reloads and gets its tool input and result again.
- A `show` by URL is framed at a fixed 640px height (another origin can't be measured), and `panel.send` isn't available inside it.
- Not yet bridged: view permissions (camera, mic), file downloads, display modes other than inline, and app-provided tools.
- The ext-apps example servers need `uv run --with 'mcp<2' …`: they import `FastMCP`, which mcp 2.x renamed.

Why MCP Apps and not another spec: [research.md](research.md).
