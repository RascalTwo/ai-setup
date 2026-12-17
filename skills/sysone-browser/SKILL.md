---
name: sysone-browser
description: Drives a website with the local System One browser car — the agent plans and verifies; it clicks and types. Use when a task means operating a web page (fill a form, navigate a site, click through a flow) and the user wants it done locally or cheaply, or says "sysone" / "system one" / "use the car". Homophones "sis one", "cis one", "system 1" all mean this.
disable-model-invocation: true
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    sysone: the ~/sysone repo's local browser car, with browser-agent/.venv built (its README "Setup")
  requires:
    skills: [sysone]
---

# sysone-browser — you plan, System One drives

System One is a fast local decision loop (~0.5 s a step, free, offline) that drives **one
visible browser tab**. It cannot produce text and it cannot tell when it is done, so those are
yours: you split the task into goals, give each goal a **validator**, supply the text, take the
wheel when it hands back, and give the final sign-off. The tab stays put between calls, so
whatever you or the user do to it, System One picks up from there.

## Start it

```bash
python3 ~/sysone/browser-agent/daemon.py up            # add --headless for no window
curl -s localhost:8798/openapi.json                    # the API: read it once per session
python3 ~/sysone/browser-agent/daemon.py down          # when the task is finished
```

`up` runs the daemon in its own venv and also starts the decision engine; it is a no-op when
both are running. `down` stops both. Left running, the daemon exits after 30 idle minutes,
taking the tab with it. Its own `openapi.json` is the reference for every
route and field; this file is the method.

## Plan: a list of goals, each with a validator

`POST /run` with `{"goals": [...]}`. The daemon runs them in order and returns at the first
handback, or when every validator has passed.

- **A goal is one atomic outcome, phrased as the end state**: "Show only completed items", not "click
  the Completed link". Small enough that a single page change could achieve it. System One has no plan and no sub-goal memory, and a compound goal makes its `done` gate fire on whichever part looks satisfied first; sequencing is yours. The same holds for the raw `car.py`: one `car.run()` per outcome.
- **Phrase goals as outcomes, not searches.** "Find the link to X" is satisfied by *seeing* it; "Open the page that…" is not.
- **Every goal carries `expect`, and it alone decides done.** It is checked before each step, so
  a goal that is already true passes at step 0. Write it to tell *new* state from *old*: a
  count that must go up, the exact item marked, the confirmation text. `{"text": "buy milk"}`
  passes on a list that already had a "buy milk". Look first (`/do eval`) when the page may
  hold leftovers. `text` sees only what is visible, so for state a filter hides, use `js`
  against the DOM or the app's own storage.
- **Leave `url` out of `expect` when the goal should finish on the current page**: the goal is
  then pinned there and System One is not offered links to another path. Same-page links that
  change only the `#hash` (SPA filters like `#/active`) stay on offer. Put `url` in when the
  goal *is* a navigation.
- **`values` are strings System One may type, for single-box goals** (a search, adding one
  item). It picks which box gets which string and is poor at matching several values to several
  boxes, so fill a multi-box form yourself by name with `POST /answer` (below).
- Set `url` on a goal only to navigate there first; later goals continue on the same tab.

## Handbacks

| `status` | What happened | What you do |
|---|---|---|
| `done` | every validator passed | read `page.text` and confirm the task really is done — the sign-off is yours |
| `needs_text` | it needs strings it doesn't have | `POST /answer {"values": {"<field name>": "..."}}`, names exactly as in `fields`; it fills them and resumes |
| `unmet` | the page stopped changing (or 40 steps) with the validator unmet | read the `trail` and `fields`; answer boxes with `/answer`, take the wheel, rephrase the goal in a new `/run`, or ask the user |
| `blocked` | System One gave up on this page | take the wheel, then `POST /resume` |
| `needs_human` | an empty password box is on screen | answer the other boxes if any, then tell the user to type the password in the browser window and say when; then `POST /resume` |

**Taking the wheel** is `POST /do` on the same tab: `click` (by `selector` or visible `text`),
`fill`, `press`, `eval`, `goto`, `text`, `screenshot`. It never advances the goals; `/resume`
does, retrying the goal that stopped. Hand System One back the goal it failed rather than
finishing the whole task yourself. For anything `/do` can't reach, `cdp` in every response is
the debug-port URL for `playwright.chromium.connect_over_cdp` on the same browser.

Widgets System One is weak at (date pickers, autocompletes that need a choice from a dropdown,
canvas, drag and drop) are cheap for you and slow for it: plan them as yours from the start. Split
the list around them: `/run` the goals before, `/do` the widget, `/run` the rest.

## Guardrails

- **Passwords are the user's.** You never type one or put one in `values` or `/answer`; the daemon
  refuses them anyway (403).
- **On a real site, ask the user in chat before a goal that submits, pays, sends, deletes or
  publishes**, naming what will happen. The practice sites (`example.cypress.io/todo`,
  `playwright.dev`, `demoqa.com`) are exempt.
- **It is not the user's Chrome.** By default the daemon (and the raw `car.py`) drives its own Chromium and Playwright profile (`~/sysone/browser-agent/profile`); logins persist there and the user does each once. Attaching the raw car to a real Chrome through `--remote-debugging-port` does not stick on macOS (`open -a --args` is dropped when Chrome is already running); `daemon.py up --real-chrome` is the route to their logins. When the task needs a site the user is signed in to, read [`reference/real-chrome.md`](reference/real-chrome.md) before `up`.

## Worked example

Optional reading, for a task with a form: `~/sysone/browser-agent/README.md`, "The planner
loop" — a demoqa form done as one `/run` of five goals → `unmet` on the multi-box goal →
`/answer` by field name → `blocked` on the date picker → `/do` → `/resume` → `done`.
