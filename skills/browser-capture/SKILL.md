---
name: browser-capture
description: "Saves screenshots, GIFs, or smooth video of a browser page to disk for docs, PRs, or reports. Use for \"add screenshots of the steps\", \"record a walkthrough\", \"make a video of this\", apps needing the user's real SSO login, or choppy GIFs."
compatibility: Needs ffmpeg and ffprobe, Node and Chrome, plus the browser and ui-narration skills; scripts/record-flow.js also needs puppeteer-core, borrowed from the viz skill (`npm ci` there).
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    chrome: OpenCode Browse recording and screenshots in the user's own Chrome (default); spawned headless Chrome for scripted takes
  requires:
    skills: [browser, ui-narration]
    commands: [ffmpeg, node]
    manual: [Chrome]
---

# browser-capture

Turn a browser flow into image or video files you can embed. The `browser` skill picks the tool and owns the session recipe; this skill is what to run once the question is "get it onto disk", and what makes the file good. Everything below uses **browse** (the `browser` skill's default), which drives the user's own Chrome, so a signed-in or SSO app captures with no login step. Save outputs in `~/.agents/state/browser/<task>/`.

Dependencies: **ffmpeg** and **ffprobe** on PATH. Only `scripts/record-flow.js` needs **puppeteer-core** (the viz skill ships one at `~/.agents/skills/viz/node_modules/puppeteer-core`).

## Pick the capture

| You want | Do | Real login/SSO |
|---|---|---|
| A still: viewport, full page or one element | `page.screenshot` / `locator.screenshot` ([`references/stills.md`](references/stills.md)) | yes |
| Smooth video of a flow | `browse recording` ([`references/video-and-gif.md`](references/video-and-gif.md)) | yes |
| A GIF | record video, then `scripts/to-gif.sh` ([`references/video-and-gif.md`](references/video-and-gif.md)) | yes |
| Stills for a runbook or wiki that show account IDs or emails | [`references/sanitized-screenshots.md`](references/sanitized-screenshots.md) | yes |
| A take longer than ~10 s, or a page you own that can seek | [`references/long-takes.md`](references/long-takes.md) | yes |
| A scripted take that must not touch Chrome at all, CI, or a page needing no login | `scripts/record-flow.js` or `agent-browser record` ([`references/other-routes.md`](references/other-routes.md)) | no |
| A click-annotated how-to GIF (cursor, highlight, click pulse, captions) | `browse recording` with the **ui-narration** overlay (read by path, see See Also), then `scripts/to-gif.sh` ([`references/other-routes.md`](references/other-routes.md)) | yes |
| A slideshow GIF, one frame per action | claude-in-chrome `gif_creator` ([`references/other-routes.md`](references/other-routes.md)) | yes |

**The GIF trap.** `gif_creator` yields a slideshow: one frame per action. A GIF made from a `browse recording` video has the video's motion, so a "choppy GIF" is fixed by switching capture path, not by tuning. Click annotations come from our ui-narration overlay, not the recorder, so they work on the video path too; use `gif_creator` only when a slideshow is the goal.

- When saving a screenshot (viewport, full page or one element), read [`references/stills.md`](references/stills.md): the capture script, pixel-size checks and cropping.
- When recording a flow with `browse recording`, or making a GIF from a video, read [`references/video-and-gif.md`](references/video-and-gif.md): the recording recipe, verifying and re-encoding the file, `scripts/to-gif.sh` and GIF sizes per destination.

## The user's real login

The session's tab is the user's own Chrome, so their SSO is already there, typically an account picker showing accounts marked "Signed in", one click and you are in. Type no credentials: for a password, 2FA or payment, call `handoff()` in the script, let the user finish in the tab, and carry on after Continue. A brand-new tab has no `sessionStorage`, so an OIDC app can land on its login page; a reload of an existing tab keeps the session. Tell the user the capture contains their real data, and where the file landed.

## Read next

When something behaves strangely, read [`references/gotchas.md`](references/gotchas.md): verified dead ends and tips.

## See Also

- **browser** skill: tool choice, the browse session recipe, handoff.
- **ui-narration** overlay: highlight box, click pulse and eased scroll for recordings. It is user-invoked, so no skill can fire it; read its files by path (`~/.agents/skills/ui-narration/SKILL.md` for the install and the `__narrate` API, `ui-narration.js` for the overlay).
- **confluence-editor** skill: if the captured images go into a Confluence page.
- **github-attach-media** skill: if the captured media must render in a GitHub PR or issue on a private repo.
