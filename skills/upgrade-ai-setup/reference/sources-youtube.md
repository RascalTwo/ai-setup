# Sources: YouTube

Part of the `upgrade-ai-setup` skill: the sources one subagent consumes in step 2. The window, the dated-view rule and the fallbacks are in SKILL.md.

every long video and Short published in the window. The uploads feeds are dated: `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF<id>` (long videos) and `...?playlist_id=UUSH<id>` (Shorts), where `<id>` is the channel id after its `UC`. The feeds sometimes return 404 for a while (they did for every channel on 2026-11-07 and worked the next morning), so save each response and check it is XML, not an HTML error page. On a 404, retry once, then list the same playlist with `yt-dlp --flat-playlist --extractor-args 'youtubetab:approximate_date' --playlist-end 30 --print '%(id)s|%(upload_date)s|%(title)s' 'https://www.youtube.com/playlist?list=UULF<id>'` (and `UUSH<id>`). Those dates are only approximate, to the day, so a video dated on the window's first or last day gets its exact time from `yt-dlp --skip-download --print '%(timestamp)s' <url>`. Avoid `--write-info-json` just for dates: it is ~10 MB per video. A channel listed this way is still `read`; say which view was used. For each video:

1. Title and description from the feed.
2. Transcript: `yt-dlp --skip-download --write-auto-subs --sub-langs en-orig --sub-format vtt <url>`. Ask for `en-orig` alone: adding `en` (or `en.*`) also fetches the machine-translated track, which YouTube answers with HTTP 429, so yt-dlp exits 1 even though `en-orig` arrived (every video on 2026-11-07). Only when no `en-orig` file appears, retry with `--sub-langs en`; with no captions at all, download the audio and use the `transcribe-media` skill.
3. What is on screen: for a Short, and for each segment whose transcript points at something shown that bears on the setup (a coding-tool demo, a UI, code, benchmark charts), download only that segment (`yt-dlp -f 'bv*[height<=480]' --download-sections '*<start>-<end>'`) and use the `read-video-locally` skill. Whole long videos are too slow to read; a segment you skip goes in `partial` with its timestamp.

Channels:

- The AI Search, `UCIgnGlGkVRhd4qNFcEwLL4A`: https://www.youtube.com/@theaisearch
- Two Minute Papers, `UCbfYPyITQ-7l4upoX8nvctg`: https://www.youtube.com/@TwoMinutePapers
- WorldofAI, `UC2WmuBuFq6gL08QYG-JjXKw`: https://www.youtube.com/@intheworldofai
- Discover AI, `UCfOvNb3xj28SNqPQ_JIbumg`: https://www.youtube.com/@code4AI
- Theo - t3.gg, `UCbRP3c757lWg9M-U7TyEkXA`: https://www.youtube.com/@theo
