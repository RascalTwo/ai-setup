# Promised demo (refine run)

Read in a promised run. `SKILL.md` Step 4 points here; the other steps are in `SKILL.md`.

## Step 4: build the mock

Build the mock in `<viz>/mock/`, a throwaway static page with fake data that is clickable on every persona's journey; never in a real checkout. Point each step's `target`, `done` and `act` at its elements, then `node "$DEMO/guide/inject.ts" <viz>/mock <viz>/walk.json`, and set `stage` to `{"now": "mock/index.html", "before": null}`. The before is a real capture wherever one exists: run the current app, CLI or agent, save a screenshot, terminal output or transcript in `<viz>/before/`, and name it in the step's `capture` (an agent step's `clip.before`); when the current app runs on its own port, `stage.before` is its URL instead. A persona whose work is brand new has nothing to capture: the spec's persona card carries the description. Pictures stand in only where nothing can be clicked (agent transcripts, CLI output): there `clip` holds the fake after and the real before. A promised walk.json has no `relay`, `yes` or `notes`.
**Done when:** the page shows the mock with the guide's first bubble on its target, every persona's steps can be reached by doing them, and each persona with a real before shows it.
