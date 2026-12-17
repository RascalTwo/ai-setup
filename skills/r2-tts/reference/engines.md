# Engines

Read to debug a bad take, a re-rolled take or a missing engine. The chain order is in `SKILL.md`.

- **Zonos3-Mini** (Apache-2.0): cloned from `~/.config/viz/voice-references/joseph-animated.wav` at `delivery.tempo` 2. Server started on demand from `~/.agents/state/r2-tts/zonos3` (`servers/mlx/scripts/serve.sh`, port 1919); about 50 s cold, 1.5 s per 11 s of speech warm. Its known failures are a long gap mid-sentence and a take that stops short, so every take is checked: a length outside 0.4–2.5× of about 19 characters a second, or any pause over 1 s, re-rolls the seed, up to 4 seeds, then the chain moves on.
- **Qwen3-TTS** 1.7B via mlx-audio, from the same reference and its transcript (`joseph-animated.txt`), on port 8892.
- **Ming** on the home PC: setup, networking and its own re-roll guard are in [ming/README.md](ming/README.md).
- **phonon** (Ollama) voice Harper; `PHONON_VOICE` overrides it.
- **espeak-ng**: the last engine of every chain, for machines without macOS `say` (Linux, CI). Robotic, both audiences hear the same voice; `apt install espeak-ng ffmpeg`. Why: `docs/adr/2026-12-15-end-every-r2-tts-chain-at-espeak-ng.md`.

## Tried and not adopted

- **VelvetVoice** small (2026-12-06, Mac CPU): about 20× real time and 0.02 s to first audio streaming, but its clone of Joseph scored 0.36 speaker similarity against Zonos3-Mini's 0.61, it garbles numbers, dates and symbols, and Joseph preferred Zonos by ear. Clips and numbers: `~/.agents/state/velvetvoice-trial/out/index.md`.
