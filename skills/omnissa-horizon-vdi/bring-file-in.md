# Bringing a Mac file into a VDI, byte-exact

A task branch of [`omnissa-horizon-vdi`](SKILL.md): load it when a file (an image, an HTML export, a patch, an archive) must reach the guest and Horizon's file transfer is off. The clipboard is the only way in, and Horizon caps one paste, so the file goes in as base64 **chunks** pasted into one Notepad tab, then decodes back to the file. Every chunk is counted and the result is hash-checked, so the copy is **proven**.

Pick the route by size:

- **Over ~200 KB: the native client** ([`claude-code.md`](claude-code.md)). The Mac clipboard is the real path, and [`bring-in/bring-in.sh`](bring-in/bring-in.sh) runs the whole loop with no screenshots.
- **Up to ~200 KB: the web client** ([`web-client.md`](web-client.md)) works too, through `vdi.fileInput`, `vdi.prepare` and `vdi.feed` in [`web-client.js`](web-client.js): one paste of 208,115 characters landed exact. Bigger pastes there are unsafe, see below.

## Native client steps

1. **Chunks on the Mac.** `python3 <skill>/bring-in/chunk.py <file> <chunk dir> > <counts file>` writes base64 chunks (76-character lines) and prints each chunk's index, length and the running total Notepad should show after it. Note `shasum -a 256 <file>`. Done when the last line reads `total N`.
2. **Helpers built once.** `swiftc -O -o ~/.agents/state/omnissa-horizon-vdi/bin/vdi-chord <skill>/bring-in/vdi-chord.swift`, the same for `<skill>/readout/winid.swift` into that `bin/`, and the `ocr` binary from [`web-client.md`](web-client.md#ocr). Done when all three run.
3. **Notepad.** In the guest, a new empty Notepad tab, maximized, status bar on, clicked into, Horizon frontmost. Done when the status bar reads `0 characters`.
4. **Feed.** Bring Horizon to the front (`open_application`), then in one Bash call start `sh <skill>/bring-in/bring-in.sh <chunk dir> <counts file> 0 > <log> 2>&1 &` and wait on its log in the same call (`until grep -q '^DONE\|^STOP\|REFUSED' <log>; do sleep 5; done`, timeout 600000). The turn has to stay open: when it ends, the terminal comes to the front and the loop refuses to paste (`run_in_background` alone stopped both times). Ask the user to leave the Mac alone (about 15 s a chunk). Per chunk it copies, sends `Ctrl+End` and `Ctrl+V` as real key codes, then OCRs an enlarged crop of Notepad's status bar until the count holds still. Done when it prints `DONE`. On `STOP chunk i`: zoom on the status bar; if the count is right, the OCR misread it, so rerun from `i + 1`; if it is the previous total plus the previous chunk, the paste was stale: `Ctrl+Z`, then rerun from `i`. On `REFUSED`, bring Horizon back and rerun from `i`.
5. **Decode and prove.** `Ctrl+S`, save as `"C:\…\<name>.b64"` (the quotes stop Notepad adding `.txt`). In PowerShell, `certutil -decode <name>.b64 <name>`, then `(Get-FileHash <name>).Hash`. Done when it equals the Mac's hash, case aside.
6. **Clean up.** Delete `<name>.b64` and close its Notepad tab. `bring-in.sh` empties the Mac clipboard when it finishes.

## Measured (2026-12-06, native client, a corporate VDI)

- **The paste cap is 1,048,575 characters** (2²⁰ − 1): 500,000, 1,000,000, 1,048,000 and 1,048,499 landed exact, and 1,048,576 landed as 1,048,575. Over the cap the paste is cut short, silently, not dropped. `chunk.py` starts there.
- A 1 MB chunk takes a few seconds to land; 3 s for the clipboard sync before `Ctrl+V` was enough every time.
- A 1.5 MB GIF (3 chunks) and a 34 MB HTML export (45 chunks, one Notepad tab of 46 million characters) came out byte-exact.

## Why each guard exists

- **Base64 for every file:** the guest file comes out byte-exact, binary or not; Notepad's line endings and encoding cannot touch it.
- **A different length for every chunk:** a stale paste repeats the previous chunk, and with equal lengths it would add exactly the expected count.
- **`Ctrl+End` before each paste:** a stray click mid-file would otherwise paste into the middle.
- **Over-cap chunks never:** the cap cuts silently, so a chunk one character too long loses its last character without any error but the count.

## Delivering a branch into the guest's git clone

Work done on a Mac copy of a repo goes into the guest's clone as one patch applied with `git am`, not as copied files, so history, renames and deletions come across exactly:

1. On the Mac: `git format-patch --stdout <base>..<branch> -- <paths> > branch.patch`, leaving out anything that only exists on the Mac (`':!<path>'`).
2. Write the guest's git identity into the patch's `From:` lines first (whatever `git config user.name` / `user.email` print in the guest), so `git am` makes the commits the user's with no rewrite afterwards.
3. Bring `branch.patch` in with the steps above; its hash proves it arrived whole.
4. In the guest: branch from the current remote main, `git am branch.patch`, and resolve conflicts there. Leave out any AI trailers.

Do this last, with the user's go-ahead for each write step.

## The web client's clipboard (why big files go native)

Measured on the same day: `vdi.paste` hands text to the web client's clipboard sync with a synthetic paste event, and nothing reports whether the sync took it. Around 1 MB it took longer than 6 s, so `Ctrl+V` pasted **whatever the guest clipboard held before**, once the user's own Mac clipboard (a terminal transcript) into a Notepad tab. A 1.2 MB paste was later cut to 1,048,576 characters, and after these big pastes the clipboard stopped taking any new text, ours or the user's own copies, until the user copied and pasted by hand in the guest; then pastes of 600,000 and 1,048,000 were refused and wedged it again. So in the web client: empty the Mac clipboard first (`pbcopy < /dev/null`), keep each paste under ~200 KB, and check every count.
