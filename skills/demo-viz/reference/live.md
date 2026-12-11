# Live demo (end of a build)

Read in a live run. `SKILL.md` points here at the steps below; the other steps are in `SKILL.md`.

## Step 3: `promised`, `differs` and clips

- **`promised`** (live): the HTML of what the spec promised for this step, behind a toggle. **`differs`** (live): one plain sentence on how the build differs from that promise, written for every step where it does; the page marks the step ≠ in the persona strip, the step strip and a banner. Compare against the spec's example, and list every difference, including the small ones.
- **A clip, not live,** for a step that can't be ready in under 30 seconds or would touch something real (their plan, their queue, a real pane, an agent session): `clip: {src, why}` shows a recording of your own run of it in the sandbox, `src` in the viz folder (`clip/S4.txt` for terminal output, a `.webm` from `browser-capture` for a screen), and `why` in one line ("A real tick opens a Claude session in your herdr; this is my run with a fake one").

## Step 4: stage throwaway copies

Stage throwaway copies in `<run>/demo/`, never in a real checkout, data folder or port. Write the steps as a `stage.sh` and make `walk.json`'s `reset` run it (or the part that restores the start), so Start over is a clean start.
- Both builds: `"$DEMO/sandbox/clone-pair.sh" <repo> <branch head> <base> <dir>` makes `<dir>/now` and `<dir>/before` (base: `git merge-base <base branch> <head>`). Install, build and start each on its own free port, against its own data.
- **Web:** after each build, `node "$DEMO/guide/inject.ts" <now>/dist <viz>/walk.json` copies product-tour and the ui-narration cursor into the built files and loads them; the guide starts only when the page opens the app with `?tour`. `stage` is the two URLs, and `token` a file holding the URL hash to open them with (a share token). `viz verify` counts the app's own failed requests as the page's errors: a request a local copy can't answer (a production cold-start ping) gets `"$DEMO/sandbox/front.ts" <port> <app's own server> '<path>=<json>'` in front of the app's server, which answers it and passes everything else through, WebSockets included.
- **Cli:** each side gets its own HOME, state and config, and `$DEMO/sandbox` first on PATH: its `herdr` is a fake that answers and logs. `cmd` is how each side runs a step's args.
- **Agent:** run the same prompt in a sandbox against the previous and the new version of the skill, prompt or instructions (its own HOME, a fake `herdr`, nothing real), once per step, and save each transcript.
- **Dev:** pick one real developer task, do it in `<dir>/before` and `<dir>/now`, and note the numbers.
- Worked examples: `fixtures/month-span/stage.sh` (web; Timeline Studio: its own S3 container, sync server, two builds behind `front.ts`, a seeded demo plan) and `fixtures/kelpie-park/stage.sh` with `cmd.sh` and `record-tick.sh` (cli; the kelpie CLI at two commits, each side its own plan, state and fake herdr; the tick step recorded as a clip). Each fixture's `spec.json` shows the shape a demo is made from.
**Done when:** the page at its URL shows the running build (web: the guide's first bubble on its target) and Start over brings it back to step 1.

## Step 5: set the relay and record the clips

`relay.folder` is `<run>`: Send runs `kelpie page "<words>"` there, so Kelpie records the words on the task and types them into your pane as a `[kelpie] …` line. Outside a Kelpie run there is no pane to reach, and the page says so instead of claiming a Send. To try Send without a real task (a fixture, a rehearsal), `node "$DEMO/fixtures/kelpie-run.ts" <sandbox> <spec.json> "$HERDR_PANE_ID"` makes a throwaway Kelpie run on the sandbox's Timeline Studio and prints the `relay` block, `env` included, that points Send at it and at your pane. Run each clip step yourself in the sandbox and save what it showed.
**Done when:** every `clip.src`, `clip.before` and `capture` exists in the viz folder.

## Step 7: hand over a live demo

Your handover opens with the impact summary (its first line is one sentence of it, which the board shows as the card's headline), then the URL and what they do: press ▶ Play and watch, say anything the moment it strikes them, then ✓ Approve all or ✗ Something's off at the end, and press Send. Try it yourself is there if they want it. Their decision and words arrive in your pane as a `[kelpie] Demo of <commit> …: Accepted|Changes. Steps reached n/m.` line with each reaction under its change card or step. Put what a yes does in `walk.json`'s `yes`, the same plain words as your "Approve?" line (on a deploy-on-approve project, with what `kelpie unpublished` lists): the page shows it beside Accept before anything is sent.
**Accept approves.** Accept + Send runs `kelpie approve "<their words>"` from `relay.folder` (`template/approve.ts`), as the spec page's Sign off runs `signoff`: the words, comments included, go on the task, and Kelpie types "productionalize" into your pane, or the next tick restarts the run if the pane was closed. The page then says **Approved**, or **Not delivered** with the words kept. Make no build change after it beyond what productionalize needs. **Changes** + Send relays as below: fix what they said, stage again and hand over a fresh demo.

## What the page does about Send

- Accept + Send approves the task (Step 7 above) and then stays greyed out: there is nothing more to send. Changes + Send goes through the relay below.
- Send stays greyed out, with a line saying why, until Accept or Changes is picked; the notes stay out of the page until then.
- After Send the page says **Delivered** (in the pane and on the task), **Saved on the task; the agent gets it when it next runs.** (the agent's pane was closed; the same words on every page), or **Not delivered** with the reason, the words in a box with Copy, and Send again. Send goes through the viz kit's one relay (`viz/kit/server/kelpie-relay.ts`), as the spec page's does.
- Send relays first and doesn't wait on the feedback widget's own Send (which closes the tab and says "Sent ✓" whether or not anything reached the agent). A delivered or saved Send writes a `send` line to the page's feedback log, so the next Send carries only what was said after it.
- A promised page hides the decision and Send, and, framed in the spec page, hides its own header.

Why: the park prototype's Send "never arrived" because no decision was picked. Its Send was disabled, and a disabled button that says nothing looked pressed (reproduced 2026-10-24, task `ai-walkthrough-viz-skill`).
