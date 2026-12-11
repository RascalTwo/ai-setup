# What the page does when played

Read when verifying or debugging ▶ Play. `template/play.ts` is the source of truth.

- Each step's moves are replayed with a visible cursor: web, the cursor inside the app does the step's `act` (else the `done.sel` value, else a click on `target`); cli, dev and agent, the cursor presses the guide's button, which runs the step's command on both sides or advances both transcripts. Steps with nothing to do (look-only) just dwell.
- Play, pause, back and forward, a position (`n / m`), the arrow keys and the persona buttons are the viz kit's `stepper` plus `template/play.ts`. Back and forward move the guide, not the build; Start over rewinds the build.
- ✋ Do it myself stops the cursor at once, mid-glide included, and leaves the build where it is for the human to carry on. `prefers-reduced-motion` turns the glide into a jump and the smooth scrolling off.
- The cursor is `ui-narration`'s: a web build carries its copy beside its guide (`inject.ts` puts it there); the page's own guided terminal loads it from its `api/narrate` route.
