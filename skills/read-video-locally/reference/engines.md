# Engines (`--engine auto|omni|qwen|stills`)

## Two engines (Mac)

`auto` (the default) sends a `--question` about a clip **with audio, up to 3 min**, to **`lfm3-omni`** (Ollama), which hears the audio track and sees 30 timestamped frames in one request, so Whisper isn't involved. Everything else (silent clips, `--timeline`, no `--question`, `--montage`, `--frames-dir`, longer clips) takes the Whisper + Qwen3-VL path. If Omni errors or loops, the run falls back to that path automatically (warning on stderr).

Measured 2026-10-31, 39 questions over 7 clips (60–100 s): with audio, Omni beat Whisper+Qwen3-VL on what was said (5.5 vs 4.5 of 6), sound-plus-picture (5 vs 4 of 7) and small on-screen text (3.5 vs 1.5 of 9). It made up fewer answers (8 vs 13) and answered in about 1–10 s. Qwen3-VL was level or better on **order of events** (3 vs 2.5 of 6), so pass **`--engine qwen` for "what happened first/next/in what order" questions and for motion verdicts**. Neither engine is reliable: both got about half right. Treat an exact value as a lead and confirm it with a native frame read when it matters. The 3-minute cap exists because longer audio is untested, not because it's known to fail.

## Long recordings: how it sounded

For "how did the meeting feel?", "what was that noise?", or who talked and how, pass **`--engine omni`** on a recording of any length. Past 3 minutes it asks the question of each 5-minute chunk (Ollama refuses audio over 10 minutes) and prints one answer per chunk under its time range, `[30:00–35:00] …`. A failed chunk prints `(no usable answer)`, and only if every chunk fails does the run fall back to Qwen3-VL. Measured on a 65-minute meeting (2026-10-31): the topics and quotes per chunk were mostly right, but the times it gives inside a chunk were made up, it missed a 2-minute silence, and its mood reads are plausible but unverified. So trust the chunk range, not finer times. For what was said and exactly when, use the transcript (`steno`); this mode is for what a transcript can't hold: tone, laughter, voices and sounds.

## Off the Mac: the stills engine (`--engine stills`)

mlx-vlm exists only on Apple Silicon, so on any other machine (the home PC, Windows) the eyes are the **stills engine**, and `--engine auto` picks it there; pass `--engine stills` to use it on a Mac. It reuses `read-image-locally`'s Ollama reader instead of a second one:

1. `transcribe-media` hears the speech: sentences with times.
2. ffmpeg takes stills at times the transcript chooses: one at each sentence's start and one in its middle (the narrator says when to look), plus evenly spaced stills wherever 3 s or more would go unseen. At most 16; a silent clip gets even spacing alone, so it works from stills only.
3. An Ollama vision model writes a note per still, given the sentence being said and your question; then it answers from the transcript and the notes.

`--vision-models` sets the tiers (default `read-image-locally`'s). A run takes 3 to 70 s on the PC's RTX 4070 Ti SUPER (the first call loads the model). It misses what happens between stills (a 3 s gap), and its final answer can still blur two cards that read alike, so confirm a value that matters with `--claude`.
