# The viewer

What each control of the viewer and its Setup does. Read this when the user asks how a viewer control works (history, crop, zoom, modes, export, Setup).

## Setup

Setup has a section each for a grid of **sources and pages** (a row per source, a column per page, a URL or file in each cell, empty if the source has no such page; the widths a source exists at; Recapture; Remove; add a page or a source), **regions** (a tree per page: name, selector, rect or a rect per width, indent, outdent, reorder, add child), **bands** (text, per width with `@1920` lines), **notes**, viewports, the heading selector and pairs, what opens ticked, and the sources' order (↑/↓, which sets their order and colours in the viewer). **◎ pick** on a region shows a screenshot of any captured source and width with every region's last-run box outlined and the region's rect dashed; drag on it to set the rect. Errors from `lib/config.ts` show above Save as you type, and Save is off until there are none. Keys it doesn't know are kept, and saving with no edits rewrites the file byte for byte.

## History

Every capture of every source, per page and width, is kept (`shots/` and `manifest.json`), stamped with the run that took it. The viewer shows the newest capture of each source; its **History (n)** button, next to the source buttons, lists every capture at this page and width with a thumbnail and its time ("figma · 4:30 PM", with the date when it is not today or not the day of the others), and ticking one brings it into the comparison: side shows every ticked capture, flip cycles through them, and swipe and diff take two, chosen with Left and Right above (the first two ticked by default). Setup has a History table to prune one source's old captures; the ✕ in the viewer's list deletes one run, after a second click. An older manifest's kept previous captures become the first entries of the history.

## Modes

A comparison opens in **flip** (click the picture or press F to step through the ticked captures), the first mode button; side, swipe and diff follow. Every mode shows a screenshot at its own size in CSS px, never stretched, and scaled down only when it doesn't fit; the line over it says its scale (`390 px · 1×`, `1920 px · shown at 0.62× to fit`). Side scales each picture to its column.

## Crop and zoom

Crop and zoom work in side, flip, swipe and diff (a crop is magnified to the width, and its scale line says `(zoomed)`), on whichever parts are ticked, and cut every source to the same rectangle (in px of the ticked parts as stacked). Click ▭ and drag a rectangle, or Shift-drag at any time; Ctrl or Cmd + wheel, or a trackpad pinch, zooms about the pointer; once zoomed, drag pans (in swipe, Alt-drag, since a plain drag moves the divider). The bar above the pictures gives the crop's size and its % different, and **Whole part** or Esc resets. In flip, a click on the picture flips (also while cropped or zoomed; a drag pans), and F does too. The crop stays across modes and is in the link; picking another page, width or part clears it.

## Export

`<name>.html` holds the newest capture of each source; for more, use the viewer's **Export** button (next to the gear): choose the pages, widths and captures (the newest of each source plus the ones ticked, or the whole history), see the size, and download a file that opens on the view you were looking at, with side, flip, swipe, diff, crop and zoom and the parts rail working, and Setup read only. It needs the API (step 2) running.

For a git range, Export also has **Each commit's changes at**: the widths that keep the per-commit history (1920 and 390 to start). The other exported widths keep only the **endpoints**: before, proposed and the design; their Commits list says so. With **Fit under 10 MiB**, **Endpoints at WebP quality** holds those at a number and gives the history the highest quality that fits beside them; left empty, both get one quality.

Every copy, from Export, the CLI or a run, stores each distinct screenshot once (a commit that changed nothing on a page captured the same picture again). It is neutral: it keeps what the viewer shows, cuts a local file to its file name, and drops this machine's paths (the comparison's folder, the tool's path, a range's repo, worktree and serve command). **Fit under 10 MiB** cuts every screenshot into 64-px tiles, keeps each distinct tile once (exact matches only, so a commit costs only the tiles it changed and every pixel shown is one captured), and re-encodes the tiles' sprite sheets as WebP at the highest quality from 20 to 90 that fits, without scaling, since parts are placed by pixel; the viewer rebuilds each screenshot from its tile map when it is first shown. The size shown is then the fitted one, and after the download the popover says the qualities and the part whose % different moved most. When even quality 20 doesn't fit, it says so with the size reached and downloads nothing: untick a width or a page, or keep the history at fewer widths. `compare.ts export <name> [--widths <w,w|all>] [--history <w,w|none>] [--max-size <bytes> [--endpoint-quality <q> | --history-ratio <r>]] [--out <file>]` does the same headless, with the options Export opens with unless given, and prints every part's % different at the original quality and as fitted.
