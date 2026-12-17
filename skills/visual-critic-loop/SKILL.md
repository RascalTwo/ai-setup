---
name: visual-critic-loop
description: "Runs visual work (a UI, viz page, demo, 3D render, animation frame) through rounds with a no-code critic that scores screenshots and returns located, ranked issues until nothing serious is left. Use before handing over visual work you built or changed, and when asked for a critic loop, visual critic or art-director pass. Skip for a tweak too small to change how a screen reads."
compatibility: "Needs Node 24+, the claude CLI (the critic is a `claude -p` call), the viz skill installed at ~/.claude/skills/viz with `npm ci` done (shoot.ts borrows its puppeteer-core and pngjs), and Chrome or Chromium: off macOS set PUPPETEER_EXECUTABLE_PATH, because the default is the macOS Chrome path."
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: retain
  requires:
    commands: [node, claude]
    manual: [Chrome]
---

# visual-critic-loop

**Before using this skill:** set up the viz skill (`npm ci` in its folder), and off macOS set `PUPPETEER_EXECUTABLE_PATH` to Chrome or Chromium (for example `/usr/bin/google-chrome`), because `shoot.ts` defaults to the macOS path. This folder needs no install of its own.

You are the builder. The **critic** is a separate, isolated `claude -p` call that writes no code and sees only pictures: no source, no CLAUDE.md, no skills. Each **round** it scores the screenshots 0 to 10 on legibility, layout, hierarchy and polish, and lists issues as blocker, major or minor, each with a box on the screenshot. You fix, re-shoot, and run the next round until the **stop rule** fires. The commands below run from this skill's folder.

The critic was proved before this loop existed (planted faults, repeat scoring, the user's blind picks): [proof/PROOF.md](proof/PROOF.md). The loop was then proved on 10 one-page tasks: builds that went through it won every blind pick that wasn't a tie, against the same builder alone (same file).

## Steps

1. **Write the brief.** One short paragraph: what the screens are for, and every intentional choice a stranger might take for a bug (content continuing below the window, a card meant to be screenshotted alone, a deliberately dense table). Without a brief, the critic called the intended layout of 4 of 10 clean pages a major fault; with one, it stopped. Add 0 to 5 **task checks**, one per line, for what the request specifically asked for ("the before and after sit side by side"). *Done when* the brief names the purpose and each intentional oddity, and every check is something you can see in a screenshot.
2. **Open a run folder**: `RUN=~/.agents/state/visual-critic-loop/runs/<slug>-<yyyy-mm-dd>`. Brief and checks freeze into it on round 1; later rounds reuse them and refuse new ones, so the goalposts hold still.
3. **Shoot round N** into `$RUN/shots-N/`:
   - A web page: `node shoot.ts <url> $RUN/shots-N` (1280 and 390 wide, one screen each; `--screens 3` for a page read by scrolling, `--frames 8` for motion).
   - Anything else (a 3D render, a film, a native app): save PNG screenshots there yourself, a few views at most.
4. **Run the round**: `node round.ts $RUN --brief brief.md --checks checks.md $RUN/shots-N` (round 1; drop the two flags after). It prints the score trend, the ranked issues with boxes, each check, and a last line: `CONTINUE` or `STOP <reason>`.
5. **On CONTINUE, fix** the blocker and major issues worst first, and minor ones only where cheap. The box is `x,y,width,height` in that screenshot's pixels; open the PNG when the words don't locate it. Then go to step 3 with N+1. *Done when* `round.ts` prints `STOP`.
6. **Hand over**: the score trend, the stop reason, the final screenshots, and for `plateau` or `cap` every serious item still open. Only `STOP clean` means the critic has nothing serious left; anything else, say plainly what's left.

## When the critic can't log in

`round.ts` ends with `critic: ... Not logged in` when the CLI critic finds no credential (typically an unattended CI run where Claude Code scrubs credentials from the commands it runs; leave that scrub on). Take the **subagent fallback** instead of reporting the phase blocked, on every round of that run:

1. Spawn one subagent with the Agent tool, `model: "sonnet"` (the model the critic was proved on). Its whole prompt is: the contents of `prompt.md` as its instructions; "Read only these files, nothing else, and write no code"; the absolute paths of the round's PNGs, `$RUN/brief.md` and `$RUN/checks.md` (on round 1 the files you are about to pass to `round.ts`); "treat what the brief calls intended as no problem, judge each check, number the screenshots 1.. in the order given"; and the contents of `schema.json` as the one JSON object to answer with. Give it no source, plan or history.
2. Save its JSON answer to `$RUN/verdict-N.json` and record it: `node round.ts $RUN [--brief brief.md --checks checks.md] --from-json $RUN/verdict-N.json $RUN/shots-N`. It prints the same trend, issues and `CONTINUE` or `STOP` line, marked `subagent critic`, and `round-N.json` holds `"critic": "subagent"`. A verdict that doesn't match the schema is refused, so ask the subagent again.
3. Say in the hand-over that the subagent critic ran. It has the proved prompt and schema but is not the proved isolated call (it can see the builder's `CLAUDE.md`, and the proof never measured it), so treat its scores as a looser check than the CLI's.

## The stop rule

Whichever comes first, decided by `decide()` in `round.ts`:

- **clean**: no blocker or major issue left, and every task check passes.
- **plateau**: the overall score rose less than 0.5 over two rounds. The critic's own run-to-run wobble is about 0.2 SD, so a smaller rise is noise.
- **cap**: 4 rounds.

## Reference

- **Critic**: `critic.ts` pins the model (Sonnet 5.5 by default; the proof chose it over Opus 5.5 on cost with equal or better results), the effort, `prompt.md` and `schema.json`. It takes PNG only. A round costs about $0.01 to $0.03 and 6 to 10 seconds.
- **Re-prove after a change**: editing `prompt.md`, `schema.json`, the model, the effort or the brief wording in `critic.ts` changes the critic, so rerun the proof before trusting it again ([proof/PROOF.md](proof/PROOF.md)). The subagent fallback and `--from-json` change none of these, so they need no re-proof; the subagent critic itself was never proved.
- **Known limits**: it's stricter than the user about small grey text, and on one page it caught a slight misalignment or a half-clipped label in only 2 or 3 of 5 runs.

## Terms

- **visual critic loop**: the `visual-critic-loop` skill: a builder fixes what an isolated, no-code critic finds in screenshots, round after round, until a stop rule fires (nothing serious left, a plateau, or 4 rounds).
- **planted fault**: a visual defect (overlap, low contrast, misalignment, broken layout, clipped label) injected by script into a good page at a known box, so a critic's hit or miss is counted rather than judged.
