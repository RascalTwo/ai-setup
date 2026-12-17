# Sources: changelogs and releases

Part of the `upgrade-ai-setup` skill: the sources one subagent consumes in step 2. The window, the dated-view rule and the fallbacks are in SKILL.md.

- Claude Code: `gh api 'repos/anthropics/claude-code/releases?per_page=100'` (dated, one body per version). Undated fallback: `CHANGELOG.md` in the same repo, versions above the cursor.
- Codex: `gh api 'repos/openai/codex/releases?per_page=30'` (100 times out with 504) (skip `-alpha` tags), plus the product changelog https://learn.chatgpt.com/docs/changelog (4+ MB of HTML: save it and extract the dated entries).
- GitHub changelog, Copilot: https://github.blog/changelog/label/copilot/feed/ (RSS, 10 items a page: add `?paged=2`, `3`, … until entries predate the window; open each entry's link for the full post).
- Ollama: `gh api 'repos/ollama/ollama/releases?per_page=30'`.
- ADR practice: the command in `skills/r2-adr/PROVENANCE.md` (new commits to Vercel's vendored `adr-skill`), plus a search for a published ADR skill or standard better than it. Either one found is a proposal to re-copy or switch `skills/r2-adr/upstream/`.
- Upstream of everything I use: each source in ai-setup's `skills-lock.json` and in each overlay's own `skills-lock.json` (overlay paths: `node install.ts --list`), plus herdrdev/herdr (my fork: RascalTwo/herdr) and cjpais/Handy (my fork: RascalTwo/Handy). Releases, then `commits?since=<start>` for repos that don't tag.
- Lauren Tan (poteto), whose agent skills are often worth stealing: pstack via `gh api 'repos/cursor/plugins/commits?path=pstack&since=<start>'` (read each commit's diff, not only its message), and new or updated repos via `gh api 'users/poteto/repos?sort=pushed&per_page=30'` (each repo pushed in the window: its `commits?since=<start>`; a new repo: its README).
