---
name: sysone
description: "Runs local System One models: typed decisions (yes/no, pick-one, score) with probabilities from one forward pass, no text generation. Use when a task needs a fast bounded decision rather than prose (routing, triage, classification, risk-gating a command, picking the next UI action), to drive a browser from those decisions, or when the user says \"sysone\", \"system one\", \"typed decisions\", Jev, or Nimble."
disable-model-invocation: true
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    basic-memory: the home PC's machine note (paths, hostnames, home lab)
    sysone: the System One models and their server, from the sysone repo
  requires:
    skills: [home-pc]
---

# sysone — local typed decisions, and a browser agent on top

Everything lives in **`~/sysone/`** (a git repo). Read its `README.md` first; each subdirectory
has its own with the measurements behind every choice.

```
primitives/        the trick: read label-token logits off any Ollama model
decision-engine/   HTTP endpoint /v1/systemone routing across local backends
browser-agent/     a browser loop that asks the engine which action to take
bench/             how it was measured, including what failed
clm/               CLM-8B (contrastive dual-encoder) — in progress
```

## Start the engine

```bash
cd ~/sysone/decision-engine && ./.venv/bin/python engine.py     # :8799
curl -s localhost:8799/v1/models        # backends, caps, availability
```

When choosing or starting a backend (`nimble-pc` is tried first and is only alive while its server runs on the PC), read [`reference/backends.md`](reference/backends.md).

```bash
curl -s localhost:8799/v1/systemone -d '{
  "state":"rm -rf /tmp/build",
  "questions":{"destructive":{"type":"noul","instructions":"Does this risk destroying data?"}}}'
```

Primitives: `noul` (yes/no -> probability), `choice` (pick one -> distribution), `score`
(ordered levels -> expected value). Several questions per request.

## Drive a browser

For anything past one goal, use the `sysone-browser` skill: it plans, verifies, and holds the rules for goals and for which Chrome is driven. The raw car:

```bash
cd ~/sysone/browser-agent
./.venv/bin/python car.py "Open the release notes page" https://playwright.dev
NARRATE=1 VIDEO_DIR=./video ./.venv/bin/python car.py "<goal>" "<url>"   # visible cursor + captions + mp4
RUN_LOG=run/log.jsonl SHOT_DIR=run/shots ...                            # per-step forensics
VALUES="QR|me@example.com" ...                                          # text the agent may type
```

The car runs one atomic goal per `car.run()`, in its own Playwright profile rather than the user's Chrome; `sysone-browser` is the single home of both rules, so read it before writing goals. When changing or debugging `browser-agent` code or the embedding and ranker path, read [`reference/gotchas.md`](reference/gotchas.md).

## Drive native macOS apps

`~/sysone/os-agent/` runs computer-use-jev against the engine (`TYPESAFE_ENDPOINT=http://localhost:8799/v1/systemone`); its README has the setup, the permissions and why winnow must be up.

## The rules that matter, each one measured

**Never widen past ~25 candidates.** Four measured attempts to consider more (hierarchical
descent, per-candidate yes/no, a tournament, an uncapped model) were all null or worse: these
models get proportionally worse at choosing as the option count rises. The 26-label cap is
structural — single-token labels run out at Z.

**The probabilities are not honest.** ECE 0.39-0.48 on every backend, non-monotonic, so no
rescaling fixes it. `p>=0.95` works as an *empirical* gate because that band measurably performs.

**Improve the ranker, not the model.** Swapping word-overlap for `MiniLM-L6-dmr` took accuracy
13.3% -> 24.8% while every decision model sat within a few points of the others.

## What this cannot do

Extract information. System One models choose; they cannot produce text. The browser agent can
report *where* it went, never *what it found* — dump `document.body.innerText` and hand it to a
generative model.
