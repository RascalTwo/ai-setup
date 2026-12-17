---
name: r2-tts
description: "Speaks text to an audio file, or serves voicemode's speech endpoint, picking the voice by who will hear it: Joseph hears a not-Joseph voice (Harper), everyone else hears Joseph's cloned voice. Use whenever a tool or task needs generated speech: narration, a voice clip, a voice reply, or choosing a TTS engine."
compatibility: "Needs python3 (3.12+) and ffmpeg, plus uv for the Mac engines. On Linux only the espeak-ng engine runs: apt install espeak-ng ffmpeg. The other engines need macOS or the home PC (see Engines)."
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: true
  deletion-policy: retain
  integrates:
    voicemode: VOICEMODE_TTS_BASE_URLS=http://127.0.0.1:8895/v1 (r2-tts serve)
    launchd: [com.rascaltwo.r2-tts]
    ollama: phonon (Harper)
    viz: every narration voice (profiles in ~/.config/viz/voices.json name an audience)
    windows-task-scheduler: ming-tts-server (home PC, at logon)
  requires:
    commands: [python3, ffmpeg, uv]
    manual: [Zonos3-Mini in ~/.agents/state/r2-tts/zonos3, Qwen3-TTS via mlx-audio, Ming-3.0-tts on the home PC (ming/README.md)]
  platforms: macOS (all engines); Linux (espeak-ng only, via apt install espeak-ng ffmpeg); the Ming server runs on Windows 10 + WSL2 with an NVIDIA GPU
---

# r2-tts

**Before using this skill:** on Ubuntu run `apt install espeak-ng ffmpeg` (python3 3.12+ too); that is the only engine there, and the others need the Mac or the home PC (see Engines).

One way in for every generated voice. Tools say **who will hear it**; r2-tts picks the voice and the engine, falls back down a ranked chain when one is missing, re-rolls bad takes, and levels every clip to -16 LUFS so tracks from different engines sit at one loudness.

```sh
R2TTS=~/.agents/skills/r2-tts/r2_tts.py
$R2TTS say --audience others --text "…" --out clip.mp3        # → {"file", "audience", "voice", "engine"}
$R2TTS say --audience both --lean me --text-file s.txt --out clip.wav   # clip.me.wav (default) + clip.others.wav
```

## Audience decides the voice

| `--audience` | Voice | Chain, first that answers |
|---|---|---|
| `me`: Joseph hears it | Harper | phonon Harper (Mac, Ollama) → Ming US_Emma (PC) → macOS `say` → espeak-ng |
| `others`: someone else hears it (a forwarded demo, a film) | Joseph | Zonos3-Mini (Mac) → Qwen3 (Mac) → Ming joseph (PC) → phonon Harper → `say` → espeak-ng |
| `both`: two files; `--lean` names the likelier audience, whose track is the default | both | each as above |

The tool that asks for speech declares its own audience on each call; r2-tts holds the rule, not a list of tools.

Tools keep no speech code of their own: no engine calls, no browser `speechSynthesis`, no `say`. A tool that needs something (a speed, an emotion, word times, two tracks) asks r2-tts for it; when r2-tts can't do it yet, add it here.

- **Emotion** (`--emotion happy|sad|angry|fear|disgust|surprise`), inline tags (`[Laughter]`) and pitch/volume start the chain at Ming, for either voice: Joseph preferred Ming's happy to Zonos's emotion steering in an A/B. If Ming is away, the rest of the chain speaks the line plainly, with tags stripped.
- **Speed**: Qwen3 and Ming speak at it natively; the rest are retimed with ffmpeg `atempo`.
- **Pronunciations**: the `TTS <regex> <replacement>` lines in `~/.voicemode/voicemode.env` apply to every request, re-read each time.

## The two front doors

`say` writes files and prints one JSON line per file. When `serve` is running it goes through it, so Zonos and Qwen3 stay warm between calls; otherwise it runs the engines in-process and stops any model server it started on exit. `R2TTS_LOCAL=1` forces in-process. `--words FILE` also writes `[[word, start, end], …]` for one audience, estimated by sharing the clip's sounding frames out over the words by length, so pauses fall between words; a word can be about 0.2 s off (viz transcribes its clips instead when it needs exact times).

`serve` is voicemode's OpenAI-style endpoint on `127.0.0.1:8895` (`POST /v1/audio/speech`), run by launchd. To call the endpoint, or to run, edit or install the daemon, read `reference/serve.md`.

## Engines

To debug a bad take, a re-rolled take or a missing engine, read `reference/engines.md` (Zonos3-Mini and its re-roll thresholds, Qwen3-TTS, Ming, phonon).

The ranking came from blind listening tests; why the voice follows the audience, and why the router retired, is `docs/adr/2026-11-20-pick-the-voice-by-who-hears-it.md`. Check: `python3 -B test_r2_tts.py`.

## Terms

- **audience**: who will hear generated speech, declared to r2-tts as `me` (Joseph: a not-Joseph voice, Harper), `others` (Joseph's cloned voice) or `both` (two tracks, the likelier audience's the default).
