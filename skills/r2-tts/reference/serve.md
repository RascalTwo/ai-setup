# serve: voicemode's speech endpoint

Read to call the endpoint, or to run, edit or install the daemon.

`serve` is voicemode's OpenAI-style endpoint on `127.0.0.1:8895` (`POST /v1/audio/speech`), run by launchd. Body: `input`, `voice`, `speed`, `response_format` (wav mp3 opus flac aac pcm), plus `audience`, `emotion`, `pitch`, `volume`. Without `audience`: `joseph` (or a body with `ref_audio`) is Joseph's voice, a Ming built-in by name (`US_James`, `UK_George`…) is that voice, and anything else (`af_sky`) is Harper. The response names the engine in `X-Voice-Backend`. A model server the daemon started stops after 5 idle minutes.

launchd cannot read `~/Desktop`, so it runs an installed copy. After editing `r2_tts.py`:

```sh
cp r2_tts.py ~/.agents/state/r2-tts/serve/ && launchctl kickstart -k gui/$(id -u)/com.rascaltwo.r2-tts
```

First install: substitute `YOUR-USER` in `launchd/com.rascaltwo.r2-tts.plist`, copy it to `~/Library/LaunchAgents/`, `launchctl bootstrap gui/$(id -u) <plist>`. Log: `~/.agents/state/r2-tts/serve.log`.
