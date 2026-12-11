# Engines: Bark, Parakeet, Whisper

**Bark first (English or no `--language`):** Bark 3.0 Pro is a Parakeet v3 fine-tune. On 36 min of AMI utterances it scored 12.65% WER against Parakeet's 16.26%, and on four of the user's recorded work meetings scored against Google Meet's Gemini transcripts 12.31% against 14.08% (95% CI of the difference -3.2 to -0.5 points), with the same speed and equal name recall. Evidence: `~/.agents/state/bark-bakeoff/REPORT.md`. It is built once with `bash bark/build.sh` (pinned venv plus the converted weights, revision `4b5c51e0` of the Pro repo, in `~/.cache/transcribe-media/bark`; `REBUILD=1` starts over). Until built, or when it errors on a file, the next engine (Parakeet) runs instead; `--engine bark` fails loudly instead. A `--language` other than `en`, or a `--model` naming another family, skips it. It decodes in 120 s chunks (15 s overlap), subtracts the model's 0.25 s of lead-in padding from every timestamp, and cuts unpunctuated runs into cues of at most about 25 s.

**Why Parakeet before Whisper:** ~30% fewer errors than Whisper turbo on the meeting benchmark (AMI WER 11.4 vs 16.1), and it was trained on non-speech to stay silent over silence — where Whisper loops. Its known weakness: it can **drop short asides** Whisper would catch. Force an engine with `--engine`; `--engine mlx_whisper` is the one-flag way back.

## Bark gotchas

- **Bark is English only and fails quietly on other languages.** Auto-detection is not run, so a Spanish file with no `--language` still goes to Bark and comes back garbled. Pass `--language <code>` for anything else (steno always passes `en`).
- **Bark memory.** A 60-minute file peaked at 4.7 GB (Parakeet's own path: 6.0 GB). A single-pass decode would need about 19 GB per 10 minutes, which is why the worker chunks; do not remove that.
