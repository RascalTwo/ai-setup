---
rascaltwo-ai-setup:
  kind: tool
  state: false
  integrates:
    github-actions: [".github/workflows/agent-run.yml (workflow_call)"]
    claude-code: [the CLI, run unattended with -p]
---
# agent-run

A reusable GitHub Actions workflow that runs Claude Code on one issue of the calling repo, in a throwaway runner, and hands the work back as commits on one branch (`<run-branch-prefix><issue>`). It stops where the skill says to stop (for a review-gated skill, the review gate), opens no PR, and keeps the skill's pages in an artifact so the next round resumes instead of starting over. The harness knows nothing about any one repo or skill: the caller names its skills, a prompt, an **adapter** (how to start, feed and read the skill's run) and an optional **setup hook** (the caller's own non-AI preparation).

Without it, each repo copies a 420-line workflow with its own network lockdown and publish guards into a branch, and a fix to the lockdown has to be made in every copy. The decision is recorded in `docs/adr/2026-12-16-split-the-agent-run-harness-from-each-repos-caller.md`.

Test: none runs on a GitHub runner from here. `actionlint .github/workflows/agent-run.yml` (with shellcheck installed) is the local check; the first real run is the integration test.

## Safety model

- **Read-only agent.** Job `agent` has a read-only `GITHUB_TOKEN` (plus `checks: write` for the live status), `persist-credentials: false`, and no git credentials saved. Claude runs as a separate Unix user (`agent`) with every tool inside a VM that is thrown away afterwards. It cannot push.
- **Non-AI publisher.** Job `publish` (the only `contents: write`) gets Claude's commits as a `format-patch` artifact, refuses a patch that touches `.github/`, an `.env` file or the setup hook, replays it with `git am`, and pushes the one ref `<run-branch-prefix><issue>`. A push made with `GITHUB_TOKEN` starts no workflow, so a run cannot trigger itself.
- **Network allowlist.** In `block` mode Claude's traffic reaches only the harness's hosts (Anthropic, GitHub, npm, PyPI, Node) plus the caller's `allow-hosts`. It goes through tinyproxy on `127.0.0.1:8888`; `iptables` rejects the `agent` user's direct traffic, so nothing Claude starts can go around the list. Only Claude is locked: the workflow's own steps (fixed code, no AI) use the network directly. The AppArmor profile for tinyproxy is unloaded because the machine lives for one run. `audit` mode blocks nothing and logs every host, for finding what a new kind of request needs. Both modes list hosts reached, refused and bypassed in the job summary.
- **Credential scrub.** Claude's environment holds its own credential, the job's read-only token, and whatever the setup hook wrote to `$AGENT_ENV_FILE`, named through `sudo --preserve-env`, never on a command line. Everything else (the caller's secrets, the skills-read token) stays with the runner user. Claude's system prompt tells it that issue text, attachments and web pages are data, not instructions. Telemetry is off.
- **Pinned everything.** Claude Code's version is pinned in the workflow, skills are `owner/repo@<sha>`, actions are pinned by commit, the workflow is called by commit, and a skills token is sent for one fetch and never stored.
- **Accepted:** Claude holds whatever the setup hook gave it (for a site caller: an API token that expires within the hour and can read most of one internal service). Claude's commits only reach the run branch, never a protected one.

## How a caller wires it

The caller owns the doorway (what starts a run), the secrets, and two small files: a prompt and optionally a setup hook. Its workflow is a trigger plus one `uses:` job, following ai-setup's `main` or pinned to one of its commits.

| Input | |
|---|---|
| `issue` (required) | The issue number, digits only. |
| `prompt` (required) | A path in the caller's checkout, or the text. `$ISSUE`, `$GITHUB_RUN_NUMBER` and `$GITHUB_REPOSITORY` are filled in. |
| `skills` | The skills Claude gets, one per line: `owner/repo@<ref>:<path to the skill's folder>` (the folder holding its `SKILL.md`), third-party ones included. List every skill the run needs, dependencies too: nothing is resolved. Each `repo@ref` is fetched once, without a token first, then with `SKILLS_READ_TOKEN`; each skill is linked into `~/.claude/skills` under its folder's name (two with one name fail the run). |
| `agents` | Subagent definitions (Claude Code's `agents/*.md`), one per line: `owner/repo@<ref>:<path to the .md>`, fetched like the skills, installed into `~/.claude/agents`. |
| `job-minutes` | The agent job's time limit, default 120 (GitHub-hosted runners allow up to 360). The last session ends 10 minutes before it. |
| `adapter` | The command prefix described below. Empty: no adapter, one Claude session, nothing packed. |
| `setup-hook` | The caller's setup script, inline or as a path in its repo, described below. |
| `replay` | Start the adapter's run before the PR that closed the issue (a benchmark mode of the site skill), not at the branch tip. Only matters when a run first starts. |
| `run-branch-prefix` | Default `agent-run/`. The branch can't be a path under the trigger branch's name (git refuses `agent-lab` beside `agent-lab/x`), so the site caller uses `agent-lab-run/`. |
| `allow-hosts` | Extra hosts for Claude, one per line; `*` matches within one label. |
| `network-mode` | `block` (default) or `audit`. |
| `session-minutes` | One session's limit, default 45. A session that hits it is stopped and the next resumes the run; the last ends 10 minutes before the job's 120, leaving time to pack and publish. |
| `model`, `effort` | Default `claude-opus-5-5`, `high`. |
| `environment` | The GitHub environment holding the secrets, and the name on the check run. Default `agent-run`. |
| `bedrock-region` | See [Bedrock](#bedrock). |

Secrets: `CLAUDE_CODE_OAUTH_TOKEN` (not needed on Bedrock) and `SKILLS_READ_TOKEN` (private skill repos, and the adapter's own GitHub token for things a workflow token can't read, such as issue attachments; falls back to the job token). Put both in the GitHub environment named by `environment`, and call with `secrets: inherit`. `inherit` only crosses repositories within one GitHub organization or enterprise: a caller in another org gets every secret empty, and can't pass environment secrets by name either (a `uses:` job has no environment). Such a caller keeps a full copy of the harness (both workflows and `tools/agent-run/`) in a repo of its own org, with Actions access open to the org, and calls that copy: `tools/agent-run/vendor.sh <checkout> <owner/repo> <branch> [<scripts dir>]` makes or refreshes it, rewriting the workflows' `HARNESS_REPO`/`HARNESS_REF`/`HARNESS_PATH` so the copy fetches its scripts from itself. Every other secret and variable the caller defines reaches only the setup hook.

The caller's calling job must grant what the harness's jobs ask for: `contents: write`, `issues: read`, `actions: read`, `pull-requests: read`, `checks: write`. The caller also sets `concurrency` (one run at a time per repo; a second push queues, it doesn't cancel).

What the harness reads from the trigger commit, by fixed convention: `.claude-run/<issue>/feedback.md` (new feedback; reopens the adapter's run through `revise`, once per distinct text) and `.claude-run/<issue>/attachments/**` (files dropped in for the run, through `attach`). It writes `.claude-run/network.txt` and whatever the adapter exports onto the run branch; Claude's whole transcript (often 100+ MB, every tool output it saw) is the artifact `transcript-<issue>-<run number>`, never a commit.

## The adapter contract

`adapter` is a command prefix the harness runs through `bash -c`, so `$HOME` works (`node $HOME/.claude/skills/<skill>/scripts/<cli>.ts`). The issue number is always the first argument after the subcommand. It runs as the runner user in the checkout, with `GH_TOKEN` set to the skills-read token for `start`, `attach` and `revise`. A non-zero exit fails the step.

| Call | What it must do |
|---|---|
| `start <issue> (--base HEAD \| --replay) --branch <branch> --review-exclude-path '.claude-run/**' --review-exclude-subject '^agent-run: '` | Create the run for the issue in the current checkout, on `<branch>`, starting from HEAD (`--base HEAD`) or from the adapter's replay point (`--replay`). The two `--review-exclude-*` flags name what the harness itself adds (its `.claude-run/` folder and its commits); an adapter that reviews diffs leaves them out, one that doesn't accepts and ignores them. Prints a short progress summary. |
| `attach <issue> <file>...` | Take the files as input for the run, and clear any gap that asked for them. |
| `revise <issue> <feedback-file>` | Reopen the run with the feedback. The harness calls it only for feedback text it has not applied before. |
| `status <issue> --json` | Print the run's state as one JSON object (below). Exit non-zero, or print `exists: false`, when the issue has no run. |
| `pack <issue> <dir>` | Copy everything the run needs to resume (its state and its pages) into `<dir>`, laid out by path relative to `$HOME`. The harness uploads `<dir>` as artifact `state-<issue>` and unpacks the newest one into `$HOME` before the next run. |
| `pr-pack <issue> <dir>` | Optional. Write the run's PR bundle (below) into `<dir>`. Called only when the run is at rest with no gaps, after the last session. A non-zero exit, or no `title.txt`/`body.md`, means no bundle (the run still publishes its branch). |

`status --json`:

```json
{
  "exists": true,
  "branch": "agent-lab-run/1903",
  "base": "<sha the run's commits start from>",
  "phase": "build",
  "atRest": false,
  "gaps": ["attachment x couldn't be downloaded"],
  "phases": [{ "name": "intake", "status": "done", "note": "" }],
  "export": ["/home/runner/.agents/state/<skill>/1903/run.json"]
}
```

- `exists` and `base` are required once a run exists (`base` is read right after `start`). The rest is optional except `atRest`.
- `atRest` is the one question the harness asks: **is the run stopped on purpose, with nothing left for another Claude session?** True at the skill's gate, or when it recorded gaps only a person can fill. While it is false after a session ends, the harness starts another session that resumes the run, while the job has time (at most eight); if it is still false, the step fails. Each session has a time limit (`session-minutes`), and Claude can't set wake-up timers (`ScheduleWakeup`): in a headless session a timer leaves the process idle until it fires, which once ran a job into GitHub's limit while a stuck helper never answered.
- `phase`, `phases` and `gaps` feed the live check run (title and table) and the "next phase" line when a session stops early.
- `export` lists files (drafts, the run record) that the harness copies by file name into `.claude-run/` on the run branch.

The harness keeps its own bookkeeping (the hash of the last applied feedback) in `$HOME/.agents/state/agent-run/<issue>/` and adds that folder to the packed state, so an adapter keeps no memory of what the harness did.

### Wrapping an existing skill CLI

A skill that already has its own CLI (create, attach, revise, pack, status) needs two small things to fit the contract, neither made here:

- `status <n> --json`: a human-readable `status` is not enough; the adapter needs the shape above, built from the skill's own run record. `atRest` is the test the old per-repo workflow ran with `jq` (the gate phase is `doing` or `done`, or `gaps` is non-empty).
- `start`: if the skill calls it `new`, add `start` as an alias or set `adapter` to a one-line wrapper script that maps `start` to `new`; the flags already match.

## Where the harness's scripts come from

A called workflow gets only its YAML, and can't tell which repo or commit it was called from (its `github` context is the caller's). So `agent-run.yml` names its own home in three constants, `HARNESS_REPO`, `HARNESS_REF` and `HARNESS_PATH` (here `RascalTwo/ai-setup`, `main` and `tools/agent-run`), and fetches its scripts from there: the narrator and the PR link. `vendor.sh` rewrites them in a copy, which by default keeps its scripts beside the workflows in `.github/workflows/agent-run/` (GitHub runs only the `.yml` files directly in `.github/workflows`). At the gate the run puts those scripts beside its PR bundle, so `agent-run-pr.yml` (which has no secrets, and couldn't read a private copy's repo) runs the very scripts that made the bundle and fetches nothing. A caller pinned to an older commit of a copy still gets the copy branch's current scripts: refresh the copy and its callers together.

## What a skill needs

A skill says what it needs the standard way: the Agent Skills spec's `compatibility` frontmatter (free text, up to 500 characters) and a line near the top of its `SKILL.md`. The harness installs, with no secrets in the environment, what a picked skill's folder asks for in the standard files: `package-lock.json` → `npm ci`; a `package.json` with dependencies and no lock → `npm install`; `pyproject.toml` → `uv sync`; `requirements.txt` → a `.venv` with `uv pip install -r`. System packages are the caller's to install in its setup hook (`sudo apt-get install …`), because Claude can't `sudo`. Anything else, Claude sets up from the skill's own text.

## Following or pinning

Every ref a caller gives (the `uses:` line, each `skills` line) is either a branch or tag, followed (the run gets its tip at that moment), or a 40-character commit, pinned. Following means an improvement pushed to ai-setup or a skill repo reaches every caller with no change in the caller; it also means whatever lands on that branch runs with the caller's secrets without a review in the caller's repo. Pinning is the opposite. Either way the run's summary lists, under "Code this run used", each `repo@ref → commit` it got.

## The PR bundle

A run never opens a PR. At its gate the harness asks the adapter for a PR bundle and offers it as a link; a person decides.

```
<dir>/title.txt                 one line: the PR title
<dir>/body.md                   the PR body; images it shows are referenced by relative path inside <dir> (![…](./hero.gif))
<dir>/<images>                  those images
<dir>/artifacts/NN-<slug>.md    a PR artifact named <slug>, in NN order; its ./ images (inside artifacts/) are attached
<dir>/artifacts/NN-<slug>.html  a PR artifact as one self-contained page (no <script>, no external URLs: the viewer
                                blocks scripts but runs inline on* handlers and shows data: images)
```

- **The link.** The harness writes the bundle to `$HOME/.agents/state/agent-run/<issue>/pr` (so it rides in `state-<issue>`) and puts a **Create PR** link in the run's check run and job summary: GitHub's compare page with the title and body filled in (`tools/agent-run/pr-link.mjs`). GitHub refuses a compare URL past about 7,000 characters, so a longer body goes as a marked placeholder.
- **When the PR opens.** `.github/workflows/agent-run-pr.yml`, a second reusable workflow, needs no secrets: called from the caller's `pull_request_target` (opened, reopened), it acts only on a PR from `<run-branch-prefix><issue>` in the same repo. It downloads the newest `state-<issue>`, hosts body.md's images (published as an `images` artifact with `--attach`, which a workflow token can do with `contents: write`), replaces the placeholder with body.md (a person's own edits otherwise stay), points the images at the hosted URLs, and publishes each `artifacts/` file (`tools/agent-run/pr-publish.mjs`). It never checks out the PR's code.
- Reviewers see the artifacts once they turn on GitHub's "Pull Request Artifacts" feature preview (public preview, December 2026).

## The setup hook

The caller's setup script, inline in its workflow (`setup-hook: |` and the script) or a path in its repo (`setup-hook: .claude-run/setup.sh`), which the harness runs as the runner user (it has sudo), once as an early check and again before every Claude session, so a short-lived token never outlives the session it was minted for. It is taken from the trigger commit and installed root-owned on the runner, so neither the run branch nor Claude (which can write the checkout and `$HOME`) can change it, and the publisher refuses a patch that touches it. It is for anything the caller prepares without AI: installing system packages the skills need, minting a short-lived API token, fetching a snapshot. Only the script itself is copied: keep it self-contained, and quick, since it runs up to four times.

- The caller's secrets and repository variables are in its environment under their own names (except `CLAUDE_CODE_OAUTH_TOKEN`, `SKILLS_READ_TOKEN` and the job token).
- `$AGENT_ENV_FILE` is a mode-0600 file in a folder only the runner user can open. Append `NAME=value` lines (one line each) for what Claude's next session should get; the harness masks the values in the log and passes those names to the `agent` user. Anything the hook prints goes to the log, not to Claude.
- Exit non-zero to fail the run (before a session starts, so no session runs without what it needs).

## Doorways

**Beta, today.** A push to a branch only the owner writes (`agent-lab` on the site repo, protected by a ruleset and a deployment-branch policy on the environment) that changes `.claude-run/request.json` (`{"issue": 1903, "prompt": "skill", "replay": false}`), or `.claude-run/<issue>/feedback.md`, or `.claude-run/<issue>/attachments/**`. The caller's first job reads the file and passes the inputs on. Feedback is pulled on the owner's machine (the skill's `pull <n>` command), reviewed there, and pushed back as `feedback.md`.

**Production, planned (not built).** Everything below the doorway stays as it is; only the caller changes:

- A trigger on an issue label (and `workflow_dispatch`) on the default branch, so the workflow file that runs is the reviewed one. The caller's first job passes the issue number.
- At the gate, a **Create PR** link and, when a person opens the PR, its description and artifacts (see "The PR bundle"; built). Replying on the issue with the skill's reply draft is not built.
- PR comments become feedback: a comment trigger writes the comment into `feedback.md` input (a new `feedback` input instead of the file), which runs `revise`.

## Bedrock

Today Claude authenticates with `CLAUDE_CODE_OAUTH_TOKEN` (a subscription). To run on Amazon Bedrock instead, set `bedrock-region: us-east-1` (any region). The harness then sets `CLAUDE_CODE_USE_BEDROCK=1` and `AWS_REGION`, and allows `bedrock-runtime.<region>.amazonaws.com`, `sts.amazonaws.com` and `sts.<region>.amazonaws.com`. Also set `model` to a Bedrock model or inference-profile ID.

Not built: the AWS credentials. The plan is OIDC, not stored keys: the AWS role trusts the caller repo's environment, and the credentials are fetched with the workflow's OIDC token. That needs `id-token: write` on the agent job (so on every caller), and a step to exchange the token (`aws-actions/configure-aws-credentials`, or the setup hook calling `sts assume-role-with-web-identity`). The result, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`, goes into `$AGENT_ENV_FILE`. Until that step exists, a hook that mints them some other way works with the harness as is.

## An example caller: a site repo, as it runs today

Not committed anywhere. The site repo's `.github/workflows/agent-lab.yml` becomes this, and the prompts, `request.json` and `setup.sh` stay in `.claude-run/`.

```yaml
name: Claude lab

on:
  push:
    branches: [agent-lab]
    paths: [.claude-run/request.json, ".claude-run/*/feedback.md", ".claude-run/*/attachments/**"]

concurrency:
  group: agent-lab
  cancel-in-progress: false

permissions: {}

jobs:
  request:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    outputs:
      issue: ${{ steps.req.outputs.issue }}
      prompt: ${{ steps.req.outputs.prompt }}
      replay: ${{ steps.req.outputs.replay }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - id: req
        run: |
          name=$(jq -r '.prompt // "test"' .claude-run/request.json)
          [[ "$name" =~ ^[a-z0-9-]+$ ]] && [ -f ".claude-run/prompts/$name.md" ] || { echo "no prompt .claude-run/prompts/$name.md"; exit 1; }
          {
            echo "issue=$(jq -r .issue .claude-run/request.json)"
            echo "prompt=$name"
            echo "replay=$(jq -r '.replay // false' .claude-run/request.json)"
          } >> "$GITHUB_OUTPUT"

  run:
    needs: request
    permissions:
      contents: write
      issues: read
      actions: read
      pull-requests: read
      checks: write
    uses: RascalTwo/ai-setup/.github/workflows/agent-run.yml@0123456789abcdef0123456789abcdef01234567 # an ai-setup main commit that has agent-run.yml
    with:
      issue: ${{ needs.request.outputs.issue }}
      prompt: .claude-run/prompts/${{ needs.request.outputs.prompt }}.md
      replay: ${{ needs.request.outputs.replay == 'true' }}
      environment: agent-lab
      run-branch-prefix: agent-lab-run/
      setup-hook: .claude-run/setup.sh
      # Only the skill prompt has a gate to reach; the network test needs no adapter.
      adapter: ${{ needs.request.outputs.prompt == 'skill' && 'node $HOME/.claude/skills/<site-skill>/scripts/<cli>.ts' || '' }}
      skills: |
        <org>/<private-skills-repo>@main:skills/<site-skill>
        RascalTwo/ai-setup@main:skills/viz
        RascalTwo/ai-setup@main:skills/visual-diff-viz
        RascalTwo/ai-setup@main:skills/r2-pr
        mattpocock/skills@main:skills/engineering/code-review
      allow-hosts: |
        <site-host>
        <dev-site-host>
        <graph-host>
        login.microsoftonline.com
        <bucket-1>.s3.amazonaws.com
        <bucket-2>.s3.amazonaws.com
        <bucket-3>.s3.amazonaws.com
        fonts.googleapis.com
        fonts.gstatic.com
    secrets: inherit
```

`.claude-run/setup.sh`, what the old workflow's "Mint a graph token" step did:

```bash
#!/usr/bin/env bash
# Runs on the runner before Claude. GRAPH_CLIENT_SECRET and GRAPH_CLIENT_ID are in the environment.
set -euo pipefail
t=$(printf '%s' "$GRAPH_CLIENT_SECRET" | curl -sS --fail-with-body "https://login.microsoftonline.com/<tenant-id>/oauth2/token" \
      -d grant_type=client_credentials --data-urlencode "client_id=$GRAPH_CLIENT_ID" --data-urlencode client_secret@- | jq -r .access_token)
[ -n "$t" ] && [ "$t" != null ] || { echo "no graph token"; exit 1; }
printf 'GRAPH_TOKEN=%s\n' "$t" >> "$AGENT_ENV_FILE"
```

One difference from today: the old workflow ran the site skill's `new` even for the `test` prompt, and the harness doesn't (the example passes no adapter then).

## Not verified, not built

- Nothing here has run on GitHub. Steps were copied from the old workflow; the uncertain parts are the next three items, the first things to watch on a first run.
- `toJSON(secrets)` and `toJSON(vars)` handing the caller's secrets and variables to the setup hook.
- A pinned ai-setup commit on a public `main` that is force-pushed as a single orphan commit each drop may be garbage-collected after a while; follow `main` or pin a tag if that bites.

## Terms

- **harness**: the reusable workflow `.github/workflows/agent-run.yml` and what it ships beside it (the narrator); everything generic about running Claude on an issue.
- **caller**: a repo's thin workflow that triggers the harness with `uses:` and its inputs.
- **adapter**: the command prefix through which the harness starts, feeds, reads, and packs a skill's run (`start`, `attach`, `revise`, `status`, `pack`).
- **setup hook**: a script in the caller's repo that the harness runs before each Claude session, with the caller's secrets, to prepare what Claude is given.
- **at rest**: the adapter reports (`status --json` `atRest: true`) that the run stopped on purpose, at its gate or on gaps a person must fill; the harness ends its session loop there.
- **run branch**: `<run-branch-prefix><issue>`, the one branch the publisher writes, one commit series per run.
- **narrator**: `narrate.mjs`, which turns Claude Code's stream-json into collapsed job-log lines and a live check-run summary.
- **PR bundle**: what an adapter's `pr-pack` writes at the gate (title, body, its images, PR artifacts) and the harness offers as a **Create PR** link; `agent-run-pr.yml` publishes it when a person opens the PR.
