# The body

A draft is one markdown file. Everything in it is GitHub-flavored markdown except the hero line
(`r2-pr:hero <path>`) and the demo table's pictures (`src="r2-pr:pic:<path>"`), which `body.ts finalize`
turns into the uploaded GIF and pictures.

## Contents
- Skeleton
- Repo template first
- The written sections
- Code references
- Title
- Why it is shaped this way (GitHub facts, each checked)

## Skeleton

Short by default. A reviewer who meets a wall of text skims all of it, so the parts they need get lost with the rest. The default body is three things, on one screen:

````markdown
Closes #1097.

<a id="why"></a>
## Why
…two or three sentences: the problem from the reader's side, and what this change does about it…

<!-- r2-pr:hero -->
r2-pr:hero ~/.agents/state/r2-pr/acme-shop/agent-fix/pr.hero.gif
<!-- /r2-pr:hero -->

<!-- r2-pr:look -->
<a id="where-to-look"></a>
## Where to look
Review it commit by commit: the commits are shaped and ordered to be read in sequence.
<!-- /r2-pr:look -->
````

Everything else is added only when a reviewer needs it to judge the change, as short as it can be:

| Section | Add it when |
|---|---|
| **What changes** (demo table) | the branch has a live demo (SKILL.md step 4) |
| **Idea picture** | the hero doesn't make the mechanism clear on its own |
| **Where to look**'s other lines | a `lookHere` line would change how someone reviews: a part to skim, a real doubt, a question you need answered |
| **Proven** | a signed Kelpie spec ([`spec.md`](spec.md)), or acceptance criteria a reviewer will check one by one |
| **How** | the mechanism isn't visible from the commits (several paths or cases, a non-obvious design) |
| **Evidence** | a claim can't be seen in the diff or its tests: a migration run, a performance number, a manual check |
| **Rollout** | merging isn't the whole release: a flag, a migration, deploys in order |
| **Not in this PR** | a reviewer would otherwise ask where something is |

No walkthrough: the shaped commits are the reading order, and the hunk review keeps the sentence per hunk for whoever reviews there. No size line. A section-links line only when the body has four or more headings; then every heading it points at gets `<a id="<slug>"></a>` on the line above it, and the link targets `#user-content-<slug>`.

Order, top down, of whatever is present: the links line, Why, the hero GIF, the idea picture, What changes, Where to look, Proven, How, Evidence, Rollout, Not in this PR.

**The hero** is r2-pr's, refreshed on every push: pr-viz's GIF, which ends on its finished still. It sits right under Why because a picture explains the change quicker than the diff. A visual change can use a before/after GIF of the real page instead, built from a `visual-diff-viz` comparison. **The idea picture**, when there is one, follows it, in markdown GitHub draws (no upload): the smallest that makes the point, picked from this menu (Matt Pocock's `pr` skill, `mattpocock/skills` → `skills/in-progress/pr`): pseudocode · a call tree · a component tree · a file tree · a `mermaid` diagram · a `diff` of any of those · a before → after of the output.

**What changes** is r2-pr's, refreshed on every push, and exists only when the branch has a live `demo-viz` demo. `scripts/demo.ts` writes the section from the demo's `walk.json`: one row per change card, in card order, with the card's title and who it's for, then its Before and After pictures, each with its one-line caption, all the demo's words verbatim. SVG pictures become PNG; a clip (`.webm`), which a table cell cannot play, shows its caption alone.

**Where to look** is r2-pr's, refreshed on every push. Its first line says to review commit by commit, in one sentence, when the branch has more than one commit (pr-shape made them for that); a single commit gets the hunk review's `lookHere.start` instead. The other `lookHere` lines go in word for word only when the table above says so.

## Repo template first

When the repo has a PR template (`.github/pull_request_template.md`, `.github/PULL_REQUEST_TEMPLATE/`,
`docs/pull_request_template.md`), its headings and checklist are the written sections, **in its
order**, filled with the content below: *Goal* ← Why, *Solution* ← How, *Screenshots* ← Evidence,
*Links* ← the links line. r2-pr's layout fills in around it:

- The template's Why-role heading (*Goal*) and its section come first, then the hero, then Where to look. A template with no Why-role heading gets the hero and Where to look at the top.
- Then the rest of the template in its order. A template section with nothing true to say is deleted, as are r2-pr's own optional sections the table above doesn't call for.

PR #1187's template (Goal · Solution · Links · Checklist · Screenshots) comes out as: Goal → hero → Where to look → Links → Checklist (Solution deleted: the commits show it; Screenshots deleted: no UI change).

Tick a checklist box only when it is true. A conditional box that
doesn't apply ("if changes impact project setup") is struck through with the reason, after you
checked: `- [ ] ~~I updated related docs (if changes impact project setup)~~ No docs describe
this change.` For the docs box, search the repo's markdown for what the PR changes first.
Anything the repo's `CONTRIBUTING.md` asks a PR to carry comes from there, never from this file.

## The written sections

The fewest words that carry the message; then `unslop` (read `~/.agents/skills/unslop/SKILL.md`
and apply it to every sentence). A section with nothing true to say is deleted, heading and all.
Name no commit anywhere a reader sees it: a commit ID goes stale on the next push or rebase and
forces a refresh for nothing. Say "this branch" or "`main`"; a Re-run block that needs the base
computes it (`git merge-base origin/main HEAD`).

- **Why**: the problem, from the reader's side. Who hits it, what it costs, and what this change does about it. Two or three
  sentences.
- **How**: the mechanism, briefly (the idea picture is already up under the hero). A
  visual earns its place here only when the mechanism branches (several inputs, paths or cases);
  then it is a `mermaid` diagram, after the prose that it replaces. End with one line per ADR the
  branch adds or supersedes, linked (`r2-adr`). Draw every `mermaid`
  diagram (the idea picture's too) by `~/.agents/skills/design-doc-mermaid/SKILL.md` (read it; the skill is hidden from the model), with `#nbsp;#nbsp;` between an emoji and its label.
- **Proven** (one paragraph, no heading): before → after in one line, then each
  acceptance criterion in one line with what proves it; with a signed Kelpie spec, these are its examples, word for word ([`spec.md`](spec.md)). A criterion not proven yet says so in its line.
- **Evidence**: each Proven item that needs more than a test's name, with its
  re-run. Last, what is not proven yet and when it will be ("checked after deploy"). **Every item is re-runnable**:
  someone with repo access can repeat it and see the same result, or prove it false. A test's
  name is enough, with one line saying how to run the tests. Anything else (a real file, a real
  run, an eval) carries its exact input (repo path, URL or S3 key), the command, and the output
  it printed, in a collapsed `<details><summary>Re-run</summary>` under the item. Run that
  command yourself before it goes in. An item nobody can re-run is cut, or kept with one plain
  sentence saying why it can't be re-run and what will check it later.
  A behavior that needs a throwaway test to prove it is a **missing test**, caught at SKILL.md's
  step 3 ("Is it ready?"): push back, and cite the test by name once it exists.
- **Rollout**: one sentence of risk (can it be walked back? what does it reach?), then the steps
  after merge, numbered. Subsection **Rollback**: how to undo it.
- **Not in this PR**: what a reviewer might expect here and won't find.

## Code references

In a PR body, and in any issue, ticket or board card someone else will read, every code reference is a github.com permalink; a bare `path/file.py:96` is only for chat with the user, where the repo is open.

- Pin to a full 40-character commit SHA (`https://github.com/<owner>/<repo>/blob/<sha>/<path>#L<start>-L<end>`), never `main`: a branch link points at the wrong lines after the next change.
- The SHA must be on the remote (`git branch -r --contains <sha>`), or the link 404s. When local HEAD is behind `origin/main` and `git diff --name-only HEAD origin/main` touches none of the cited files, pin to `origin/main` instead.
- Check each range's content before linking (`git show <sha>:<path> | sed -n 'A,Bp'`): a permalink to the wrong lines is worse than none.
- Keep link text short (`` [`slack-app/…/main.py#L96-L102`](url) ``), and say once near the top what the links are pinned to.

## Title

The repo's convention if it has one. Otherwise plain English, the why over the what
("Keep link URLs so the internal docs assistant can cite them" over "Add inline_link_urls").

## Why it is shaped this way (GitHub facts, each checked)

- A GIF in an `<img>` plays inline with no click, unless the reader turned off "Autoplay animated images" in GitHub's accessibility settings (GitHub changelog, 2022-05-19); then it shows its first frame. GitHub refuses images over 10 MB.
- A table cell takes `<img width="360" …>` and `<br>`; the image keeps its width and links to its full size, and `&#124;` shows as `|` (rendered through `gh api markdown`, mode `gfm`).
- Headings in a PR body get no anchors (unlike a README), so `#why` goes nowhere. An explicit
  `<a id="why">` survives, renamed `user-content-why`; link to that.
