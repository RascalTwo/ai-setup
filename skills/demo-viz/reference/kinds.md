# Demo kinds: what each step carries

Read the bullet for your `kind` only. They extend Step 3 of `SKILL.md`.

- **Web:** `target` is the control or area to spotlight. Give every step where they act a `done` (product-tour's `{sel, value}`, `{sel, text}` or `{sel}`), so the guide moves on when they do it; leave it out only where they just look. `reset` puts a control back when the guide starts. ▶ Play replays a step as its `act`, else the value of `done.sel`, else a click on `target`; `act` lists the moves (`[{"select": "#calspan", "value": "month"}, {"click": "#calnext"}]`) when doing the step is more than that. Pick elements that exist at any window size (a day's number, not its "+N more").
- **Cli:** `run` is one real command; `look` the rows to highlight in its output. Play presses each Run button in turn.
- **Agent:** each step's `clip` holds both transcripts, `src` (the new version's) and `before` (the old one's); `look` marks the lines that differ. Next advances both transcripts in step.
- **Dev:** each step with an example carries `measure`, `[{label, before, after, unit}]`, numbers you took doing the same task in both checkouts. Each pair is drawn as two bars on its own scale.
