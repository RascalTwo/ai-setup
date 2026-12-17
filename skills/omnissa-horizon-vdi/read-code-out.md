# Reading code out of a VDI, byte-exact

A task branch of [`omnissa-horizon-vdi`](SKILL.md): load it when you need a repo's files on the Mac and the VDI's clipboard and file transfer only go Mac → guest. The screen is then the only way out, so the guest shows the files in Notepad and the Mac reads them with a grid OCR built for one known font. Every page and every file carries a sha256 prefix, so the copy is **proven**, not guessed: nothing is repaired, a mismatch is reported.

Get the user's word that copies of this code may live on the Mac before starting. Measured cost (2026-12): about 260 files / 8,500 rows in 30 minutes of VDI time.

## Tools

[`readout/`](readout/): `dump.ps1` (guest side), `gridocr.py` (Mac side: `calibrate-h`, `notepad-loop`, `build`), `oneline.py`, and three Swift helpers. Copy the folder to `~/.agents/state/omnissa-horizon-vdi/readout/` and build the helpers there; `gridocr.py` expects them beside it and writes captures to the sibling `shots/`:

```sh
R=~/.agents/state/omnissa-horizon-vdi/readout; mkdir -p $R ../shots; cp <skill>/readout/* $R/ && cd $R
for t in winid vdi-scroll frontapp; do swiftc -O -o $t $t.swift; done
```

`gridocr.py` is a `uv` script (numpy, pillow): run it as `uv run --quiet --script gridocr.py …`.

## Steps

1. **Scope.** In the guest repo: `git log -1`, `git status -sb`, and `git diff --stat HEAD origin/main -- <path>` (fetch first). Done when you know the commit you will read and that the clone matches what you meant to read.
2. **Load the dump functions.** `oneline.py dump.ps1 'cd <repo>;' | pbcopy`, then paste into PowerShell. Done when PowerShell was confirmed frontmost by screenshot before the paste (a paste into Notepad edits the open file) and the line ran without errors.
3. **Set Notepad up and calibrate.** Notepad maximized, word wrap off, formatting off, a monospaced font (Consolas or OCR A Extended) at about 14. In PowerShell run `calf`, park the pointer in the strip just above Notepad's status bar, capture the window (`screencapture -x -o -l $(./winid) ../shots/cal.png`) and run `gridocr.py calibrate-h ../shots/cal.png model.npz`. Done when it prints **0 wrong cells**. If it doesn't and the printed cell size is fractional (22.03 px, say), the Horizon window is scaling the guest by an odd factor: step Notepad's zoom (View > Zoom, since `ctrl+plus` doesn't reach Notepad through Horizon) until the cell size is a whole number of pixels, which may mean going below 100% (90% gave 20x36 px and 0 wrong on a window where 100% gave 409 wrong). Every calibration row must still fit on screen. Recalibrate after any change of font, size, zoom or window size.
4. **Dump and open.** `mkn 145 40 <path> [tag]; notepad $DUMP` (a tag is a plain word such as `samples`: a leading `-` makes PowerShell read it as a switch and drop it), then wheel to the top (`./vdi-scroll 200`) and re-park the pointer. Done when the first visible row is `=== PAGE 1/N …`.
5. **Read.** `gridocr.py notepad-loop model.npz stream.txt 150` in the **foreground** (Bash timeout 600000), repeated until it stops at the file's end. Done when the last run ends on "did not move" or `DONE`, with no `STOP: … overlap` left unexplained.
6. **Build and prove.** `gridocr.py build stream.txt <mirror>`. Done when every page and every file is exact. If only the last page is bad and its file is one line short, the missing row is the final empty line hidden under the status bar: append `\n` to the stream and build again; the page sha proves it or refutes it.
7. **Manifest.** Write `<mirror>/MANIFEST.json`: commit, source path, and each file's sha12. Done when it exists. To refresh later, `git diff --name-only <commit> HEAD -- <path>` in the guest and dump only those files.
8. **Clean up.** Delete `$HOME\vdi-readout\*` (the dump is regenerated in seconds), then close those tabs in Notepad one at a time with each tab's ×, zooming on the tab strip after every close: `Ctrl+W` through Horizon can register twice and close the user's next tab.

## Why each guard exists

- **`.log`, not `.txt`:** Notepad spell-checks `.txt`, and the red squiggles change the glyph pixels.
- **ASCII only on screen:** a character missing from the font is drawn by a fallback font at a different width and shifts the rest of the row off the grid. `dump.ps1` writes tabs, trailing spaces and non-ASCII as `[[U+XXXX]]`.
- **Pointer parked above the status bar:** Horizon paints the pointer into the window image, and a pointer near the scrollbar widens it over the last columns. The loop never reads that strip.
- **Wheel, not Page Down:** the wheel leaves the text cursor at the top, out of view. Notepad scrolls smoothly, so each screen sits a fraction of a row off the grid: the loop measures the shift per screen and stitches screens by their exact overlapping rows, backing up (rewind) when a scroll overshoots.
- **Foreground runs:** when the turn ends the terminal comes to the front and the loop stops. It resumes from `stream.txt`.
- **PowerShell variables ignore case:** `$l`/`$L` and `$h`/`$H` are one variable each; keep names distinct.
- **A Windows Start menu can open over Notepad** on a stray key: `Escape` (twice, the first press may be swallowed) before resuming.
