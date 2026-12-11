# Video

`browse recording` records the session's tab as H.264 MP4 (or WebM) straight to the path you give. It records over CDP, so the tab stays in the background: the user keeps working and nothing flashes on their screen.

```bash
browse session new <name>
browse execute -s <name> --timeout-ms 30000 'await page.goto(URL, { timeout: 20000 }); return 1'   # get to the start state first
browse recording start -s <name> --cursor --json ~/.agents/state/browser/<task>/flow.mp4
browse execute -s <name> --timeout-ms 60000 --file flow.js     # the whole choreography, one script
browse recording stop -s <name> --json                         # writes the file plus flow.mp4.json
browse session delete <name>
```

1. **Get to the start state before recording**, so the first frame is the page you want, not a load spinner or last run's data.
2. **Choreograph in one script.** Pace it for a viewer: `pressSequentially(text, { delay: 40 })` rather than `fill`, `waitForTimeout(500)` between beats, a 1 to 2 s hold on the final state. `--cursor` draws browse's ghost cursor so a viewer sees what was clicked; for a highlight box, click pulse and eased scroll instead, read `~/.agents/skills/ui-narration/SKILL.md` and inject its `ui-narration.js` (the skill is user-invoked, so read its files by path; it documents the browse install). Pick one cursor, not both.
3. **The default is `--mode auto`**: CDP for browse sessions, 60 fps target, MP4 or WebM. `--mode tab-capture` is WebM only and needs the user to click the browse toolbar icon on that tab first, so use it only for a tab a human already owns. `--max-duration-ms` auto-stops a forgotten recording (default 15 minutes).
4. **Frames follow repaints.** `browse recording status -s <name> --json` shows `achievedSourceFrameRate`. A CSS animation recorded at about 60 source frames per second; typing through browse recorded about 10 distinct frames per second, with the rest held, so keystroke-heavy takes look stepped. Slow the choreography or lead with motion (smooth scroll, transitions) when smoothness is the point.
5. **Verify the file** before reporting it:

```bash
ffprobe -v error -count_frames -select_streams v:0 \
  -show_entries stream=codec_name,pix_fmt,width,height,nb_read_frames:format=duration -of default=nw=1 flow.mp4
```

Hundreds of frames for a few seconds is a real video. The file comes out `yuvj420p` (full range), which some players mishandle. For QuickTime, Slack or Confluence re-encode:

```bash
ffmpeg -y -loglevel error -i flow.mp4 -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2:out_range=tv,format=yuv420p" \
  -color_range tv -movflags +faststart flow-share.mp4
```

**Capture something you did not plan to record.** `browse flight-recorder start -s <name>` keeps a rolling in-memory buffer (60 s by default, up to 120 s). Do the flow, then `browse flight-recorder save-last -s <name> --duration-ms 30000 <path>.mp4`, then `browse flight-recorder cancel -s <name>`. Only repaints are buffered, so idle stretches vanish and the clip can be shorter than `--duration-ms`.

# GIF

```bash
scripts/to-gif.sh <in.mp4> <out.gif> [width=800] [fps=15] [colors=128]    # prints frames, size, bytes
```

It runs ffmpeg's palettegen and paletteuse in one call (one palette per clip: crisp UI text at a fraction of the size). A 4.7 s recording became 71 frames at 800×453, 54 KB. Check `frames > 1` in its output.

Size the GIF for where it lands; colors are the cheapest lever, and dropping frames beats dropping dimensions because unreadable text is worse than slightly choppy motion:

| Destination | Size | Frame rate | Colors | Length |
|---|---|---|---|---|
| Slack custom emoji | 128×128 | 10–20 fps | 48 | under 3s, must loop |
| Slack message / PR / Confluence | up to 480×480 | 15–30 fps | 64–128 | under 10s |
