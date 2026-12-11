# What was on screen: the `frames` store

One doc per recording (its steno record path, the same doc as in `steno`), from both machines. A chunk is one kept frame and covers `chunk.start`–`chunk.end` seconds: the screen looked like that frame until the next one. `text` is everything OCR read on that frame, whole; `meta.media` and `meta.machine` say where the video is. Search returns the best moment per recording. No pictures are stored: pull the frame from the video when you need to look. The PC's older recordings are still being read (newest first), so an old PC recording may not be in yet.

To answer a question about something on screen:

1. Search, phrased the way the user remembers it: `~/retinue/members/recall/recall.py search "<their words>" --store frames -n 5 --json`.
2. Take the hits in rank order, one at a time. Read the hit's `text` first; only when that doesn't answer it, pull the frame and look:
   - `meta.machine` is the machine you are on: `ffmpeg -v error -ss <chunk.start> -i "<meta.media>" -frames:v 1 recall-frame.jpg`
   - on the Mac, for a PC recording: `ssh homepc 'ffmpeg -v error -ss <chunk.start> -i "<meta.media>" -frames:v 1 -f image2pipe -vcodec mjpeg -' > /tmp/recall-frame.jpg` (the PC must be awake)
   - on the PC, for a Mac recording: the same over ssh to the Mac (its address is in the home PC's machine note in basic-memory; the Mac must be awake)
3. For what was being said at that moment, read the transcript around `chunk.start` with the `steno` skill.
4. Stop at the first hit that answers. Answer with the recording's name and `mm:ss`, and what the screen showed.

Done when one hit answers, or five hits have been read without an answer: then say plainly that nothing on screen matched and list those five recordings with their times. The cap of five is a placeholder the user expects to replace.
