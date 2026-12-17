---
name: demo-viz
description: "Demos a change to someone who knows nothing: a self-playing story of change cards (before and after pictures), then an optional \"Try it yourself\" walkthrough by persona. Use for \"demo\", \"demo viz\", \"walk me through it\", \"walkthrough\", at the end of every build to hand over (live demo), and in a refine run (promised demo). Needs the viz skill."
compatibility: "Needs Node 24+ and the viz skill set up (npm ci in its folder, Chrome or Chromium installed), plus the product-tour and ui-narration skills. Voicing the story needs python3 (3.12+) and the r2-tts skill beside this one, which on Ubuntu speaks with espeak-ng and levels audio with ffmpeg: apt install espeak-ng ffmpeg."
rascaltwo-ai-setup:
  kind: skill
  state: false
  requires:
    skills: [viz, product-tour, ui-narration]
    commands: [node]
  integrates:
    kelpie: Send runs `kelpie page` (or `kelpie approve`) from the task's run folder (the build agent's pane, and a comment on the task)
---

# Demo viz

**Before using this skill:** set up the viz skill first (`npm ci` in its folder once, and Chrome or Chromium installed; set `PUPPETEER_EXECUTABLE_PATH` if it is not at a default path). To voice the story on Linux, run `apt install espeak-ng ffmpeg` (`voice.ts` also needs python3 3.12+ and the r2-tts skill installed beside this one).

The human judges a change by seeing whose life it changes, never by watching a command run: a command is not a person. A **persona** is someone whose experience the change alters (a user, an admin, a developer, the human as operator of their agents); `spec.json`'s `demo.personas` names them. When only developers are affected, show their experience, still as impact (what their work was like, what it is like now).

The page opens with the **impact summary** (walk.json's `impact`, a live page's top line; a promised demo's lives in the spec's `ask`): 2 or 3 plain sentences on who is affected, their life before, their life after, and why it matters. No commands, paths or data shapes. Bad: "`kelpie park` sets the task back to unrefined and moves it to the refine queue." Good: "When you set a task aside to rethink it, it now waits in the refine queue instead of being built. Before, a task you weren't sure about kept going, and you found out when it was done."

Under it, the **story**: the page *is* the story until the human asks for more. Assume they know nothing and will put in no effort beyond pressing ▶ Play. It shows one **change card** at a time (walk.json's `changes`), one card per change the human would name, not per file or commit. Each card says which persona it is for and tells four parts in order:

1. **The problem**: one plain line on what was wrong for that person.
2. **Before**: a picture and one line on what they saw.
3. **After**: a picture and one line on what they see now.
4. **Why it matters**: one plain line on the business impact (time, money, trust, risk).

Unlike the walkthrough's guide, a card **tells**: "A save that failed still said Saved", "Now it says the save failed and keeps your words". ▶ Play reveals the parts one by one and reads them aloud (🔊 to mute). Speech comes from the `r2-tts` skill, like all generated speech; until the player plays `r2-tts` clips, it falls back to the browser's own voice, then moves to the next card. The last card lists every change, with ✓ Approve all and ✗ Something's off. Why: `docs/adr/2026-11-14-open-every-demo-with-a-story-that-tells.md`.

**Pictures, always.** Every before and after has a `pic`: a screenshot cropped to the spot, a short muted clip (`.webm`), or, when there is nothing to screenshot (data, a back end, a pipeline, an agent's behaviour), an SVG you draw. Draw it simple, like a whiteboard sketch: boxes, arrows, a red ✗ where it broke and a green ✓ where it's fixed, a big number when a number changed, and a few words of label at most. The before and the after are the same drawing with the one difference, so the eye finds it at once. Put them in `<viz>/story/`.

Under the story, folded until they press **🖐 Try it yourself**, is the walkthrough: each persona's **before** beside their **after**, a short guide that says where to look and what to do, and its own **▶ Play**, which does the steps for the human with a fake cursor (the `ui-narration` skill's) and hands control back at ✋ Do it myself. The build loads only when it is opened. The walkthrough is **at most 3 steps per persona**, the ones where the human sees that life change. Everything technical (the other examples, commands, data, measurements) goes in the notes, which open after the decision.

A demo is made twice. The **promised** demo comes in a refine run, before anything is built: the after is a throwaway mock with fake data, the before a real capture wherever one exists, and it sits at the top of the spec page, where the human judges it. The **live** demo comes at the end of every build: the story of what was built, then, under Try it yourself, the real build, large, the previous build beside it, the promise one toggle away, every place the build differs from the promise marked, reactions (🎙 or 💬) filed under the change card or step on screen, one decision for the whole demo, and only then the agent's own notes. Send types the decision and every reaction, by step, into the build agent's pane.

**There is no fallback.** Every build's change gets a demo (outside a build, r2-pr decides whether a PR's change can be demoed). When none can be set up, or before and after show no difference, stop: say so and why in plain words with your recommendation, and hand over with `kelpie review "<those words>"`. A PR draft, a code film or screenshots do not stand in for it. A single step that cannot be walked through by its nature (a real tick that opens a session, a recording of something slow) is a `clip` or a `capture` with its `why`; a broken demo is never that reason.

## Kinds

`kind` in walk.json says what the live demo runs. Pick by the change:

| Change | Usually | `kind` | The demo |
|---|---|---|---|
| Web app | user, admin | `web` | the real build with the guide (the house `product-tour`, injected into a throwaway build whose source is never changed), the previous build beside it |
| CLI | user, developer | `cli` | a guided terminal: each step is one real command the human presses, run in a sandbox on both versions |
| Skill, prompt or agent instructions | the human as operator | `agent` | the same prompt run against the old and the new version in a sandbox, two transcripts side by side, differing lines marked |
| Refactor or developer-only | developer | `dev` | the same developer task done in both checkouts, with measured numbers (steps, files touched, time, errors) as paired bars |

`$DEMO` below is this skill's folder; `<run>` is the task's run folder, holding `spec.json`; `<viz>` is the demo's viz folder.

## Steps

1. **Load viz** (Skill tool, "viz") in full mode. The page needs the live server: its stage, commands and Send are `api.ts` routes.
   **Done when:** `viz` runs and `<run>/spec.json` names `demo.personas`. Live also needs `signedOffAt`; promised works from the draft.

2. **Create the page and its skeleton.** `<mode>` is `promised` or `live`.

   ```sh
   viz create demo-<task-id> --from "$DEMO/template"
   rm <viz>/walk.json && node "$DEMO/from-spec.ts" <run>/spec.json <viz>/walk.json --mode <mode>
   ```

   The skeleton copies the personas, has one TODO change card per persona (split or add cards until there is one per change), and one step per `should` example, persona by persona in each persona's journey order, each naming its example and persona; a live skeleton pre-fills each step's `promised` from the example. It is the longest the walkthrough could be: step 3 cuts it down. The shape of every field is `template/walk.schema.ts`, commented line by line.
   **Done when:** `<viz>/walk.json` lists the steps to cut from.

3. **Write the impact, then the cards, then the steps.** Fill every TODO. Write `impact` first (live; see above). Then the cards: one per change the human would name, every persona in at least one. Write each line for someone who knows nothing: no commands, paths, field names or code, at most 30 words, a `title` of 8 words or fewer. Make each card's two pictures (see **Pictures, always**). Then, for the walkthrough, keep at most 3 steps per persona: the examples where their before and after differ most. Delete the other steps and, live, name each dropped example by id in `notes` (one line: what it checks, and that you checked it). Intro and outro steps count toward the 3.
   - **A step's `say` names where to look and what to do, never what is right** (the cards tell; the walkthrough lets them check). "Find Data migration (overnight): it runs Saturday 8 pm to Sunday 4 am", not "it correctly spans both days". The human judges; the guide only leads. The notes, your account and doubts, open after they decide.
   - **Kind:** read `reference/kinds.md` for your `kind` only: its bullet says what `target`, `done`, `act`, `run`, `look`, `clip` or `measure` hold.
   - **`before: true`** on the step where behaviour changed: the previous build shows beside this one from there on (web), or runs the same command from the same start (cli). An agent demo always shows both.
   - **Live:** read `reference/live.md`, Step 3, for `promised`, `differs` and clips that are not live.
   **Done when:** `node "$DEMO/from-spec.ts" <run>/spec.json <viz>/walk.json <viz>` prints ✓: an `impact`, a change card for every persona with short plain lines and both pictures in the viz folder, 1 to 3 steps per persona in journey order, every other ✓ example named in `notes`, nothing judging, no TODO, `differs` steps carrying their `promised`, agent steps with both clips, dev steps measured, clip and capture files present.

4. **Make the stage.**
   - When mode is `promised`, read `reference/promised.md`, Step 4 (build the mock; its **Done when**).
   - When mode is `live`, read `reference/live.md`, Step 4 (stage throwaway copies; its **Done when**).

5. **Voice the story and, when live, set the relay and record the clips.** When mode is `live`, read `reference/live.md`, Step 5, for the relay and the clips (skip the relay when promised).

   **Voice the story** once the cards are final: `node "$DEMO/voice.ts" <viz>` renders every line ▶ Play says with r2-tts (audience `both`, leaning `me`: the demo is mostly for Joseph), in Harper's voice (the default) and in Joseph's (for when it's forwarded), into `<viz>/voice/`; the page's 🗣 button switches between them. Re-run it after editing a card: only changed lines render again. Without it the story plays silently: the page has no voice of its own. On Linux, r2-tts speaks with `espeak-ng` (`apt install espeak-ng ffmpeg`); with no engine at all `voice.ts` fails and names the engines it tried.

6. **Verify.** `viz verify <url>`: the template's `tests/walk.test.ts` drives the page from `walk.json`: it pages through every card, checking that all four parts and their pictures show, and that Play reveals the parts one by one. Then it opens Try it yourself, reaching every step by doing it (web: the step's action inside the app, never the guide's Next), then ▶ Play through to the last step and ✋ Do it myself; live adds the decision gate and a Send that verify blocks, so it shows not-delivered with the words kept. Then, in the browser, press the story's ▶ Play and watch it to the end card. Look at every picture: would someone who knows nothing see the difference at a glance? Then do the walkthrough yourself to the end, and press its ▶ Play once and watch the cursor do each step.
   When live, read `reference/live.md`, "What the page does about Send", for the gate and Send behaviour verify checks. When ▶ Play misbehaves, read `reference/page-behaviour.md`.
   **Done when:** verify is clean, you watched the story through, and you reached every step by hand and saw Play do it.

7. **Hand it over.**
   **Promised:** give the URL to `spec-viz`: it is spec.json's `demo.page`, and the spec page embeds it at the top. There is no Accept or Send here; the human judges each persona on the spec page.
   **Live:** read `reference/live.md`, Step 7: the handover, what Accept approves, and what Changes does.
