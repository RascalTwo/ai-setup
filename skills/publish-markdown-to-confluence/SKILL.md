---
name: publish-markdown-to-confluence
description: "Publishes a local markdown file to a Confluence page, replacing the whole body (markdown to ADF; tables, links, date pills kept). Use for \"push this markdown to Confluence\", \"publish X to Confluence\", \"sync this doc to the wiki page\"."
compatibility: Needs python3 and a standalone Atlassian MCP server registered and signed in (a claude.ai Atlassian connector does not work).
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    confluence: cloud api via atlassian mcp
  requires:
    manual: [atlassian-mcp-server]
---

Publish a markdown file to a Confluence page by converting it to ADF JSON and calling the Atlassian MCP.

## Prerequisites

- `python3` on PATH.
- A **standalone** Atlassian MCP server registered and authenticated — this is what puts a
  usable bearer token in the keychain, and the push in step 4 does not work without it:
  ```
  claude mcp add -s user --transport http atlassian https://mcp.atlassian.com/v1/mcp
  ```
  then `/mcp` in Claude Code and authenticate `atlassian`. A **claude.ai-managed** Atlassian
  connector is NOT a substitute even though its tools work fine in-session — see
  `reference/auth.md`.
- Any Atlassian MCP tools you want for the *read* in step 2 (use `ToolSearch` if deferred) —
  or just do that read through `mcp-http-call.py` too, which needs no tools loaded.
- Edit access to the target page.

## Arguments

1. **Source file**: path to the markdown file to publish.
2. **Target page**: a Confluence page URL (e.g. `https://<site>.atlassian.net/wiki/spaces/FOO/pages/12345/My+Page`) or a raw numeric page ID.
3. **Optional — rows to drop**: if the source contains field-table rows that only make sense locally (provenance, debug metadata), list them so the skill strips them before publishing.

If the user doesn't name a page, ask. Don't guess.

## What the converter handles

The `md-to-adf.py` script in this skill directory converts:

- YAML frontmatter (stripped).
- `#`…`######` headings.
- Pipe tables (first row = header; separator row discarded).
- Single-line `> blockquote`.
- `---` horizontal rules.
- `[label](url)` links, `**bold**` and `_italic_` emphasis.
- Bare `YYYY-MM-DD` tokens inside **table cells** become ADF `date` pills. Dates inside narrative paragraphs stay as plain text.

What it does **not** handle: bullet/numbered lists, fenced code blocks, multi-paragraph blockquotes, nested tables. If the source uses any of those, extend the converter — don't hand-edit the ADF output. (A `- ` bullet survives as a plain paragraph with a literal leading `-`, so a short list publishes legibly but not as a real ADF list.)

## Workflow

### 1. Resolve `cloudId` + `pageId`

If the user gave a URL, extract the numeric page ID from `/pages/{id}/...` and use the site hostname as `cloudId` (e.g. `<site>.atlassian.net`). If only a page ID, ask which site.

### 2. Fetch the current page — and save it to disk

Call the Atlassian MCP's `getConfluencePage` tool with `contentFormat: "adf"` to confirm access and capture the page title. If the call 404s or errors, stop and report — don't guess a different page.

**Save the response to `/tmp/current-page.json`.** You need it for the preserve-on-round-trip step (next). Overwriting the current body with a freshly-converted ADF wipes any Confluence-native elements the user added (ToC macro, info panels, Smart Links, Jira embeds) — those elements have no markdown equivalent, so the converter can't regenerate them. The preserve step lifts them off the current page and re-splices them into the new ADF.

### 3. Build full ADF

`preserve-extensions.py` extracts every top-level node whose type isn't emitted by `md-to-adf.py` (`extension`, `bodiedExtension`, `inlineCard`, `blockCard`, `embedCard`) from the current page, anchors each one to its nearest preceding heading, and re-inserts them at the same relative position in the new ADF. That keeps Confluence-native macros (ToC, info panels, Smart Links, Jira embeds, etc.) intact across republishes.

```bash
python3 <skill-dir>/md-to-adf.py <source> [--drop-row "ROW NAME" ...] > /tmp/adf-full-raw.json
python3 <skill-dir>/preserve-extensions.py /tmp/current-page.json /tmp/adf-full-raw.json > /tmp/adf-full.json
```

### 4. Push

**Always use the disk-based path (`mcp-http-call.py`)** — never inline the body via the Atlassian MCP's `updateConfluencePage` tool. Inline tool-call args flow through the model's output tokens, which is fragile for any structured payload above a few KB (character-level corruption, escaping bugs, hard size limits all live there). The disk-based path reads the body from a file the model never had to type, so it's reliable at any size.

```bash
# Build the args file
python3 - <<'PY'
import json
adf = json.load(open('/tmp/adf-full.json'))
args = {
    "cloudId": "<site>.atlassian.net",
    "pageId": "<page-id>",
    "contentFormat": "adf",
    "title": "<page-title>",
    "body": json.dumps(adf, ensure_ascii=False, separators=(',',':')),
    "versionMessage": "<message>",
}
json.dump(args, open('/tmp/update-args.json', 'w'))
PY

# Push
python3 <skill-dir>/mcp-http-call.py updateConfluencePage /tmp/update-args.json
```

Keep the existing page title unless the user asks to change it.

When the push fails with an empty `accessToken` or "MCP tool call requires approval" (-32003), when only a claude.ai-managed Atlassian connector is present, or when you are off macOS or without Claude Code, read [`reference/auth.md`](reference/auth.md): it covers how `mcp-http-call.py` gets its token, the keychain diagnosis, and the Confluence REST + PAT fallback.

### 5. Report

Print the final page URL and the version number.

## See Also

- **confluence-editor** skill — the opposite case: surgical edits to a page a human owns
  (insert a section, add a screenshot, fix a paragraph), driven through the browser editor and
  left **unpublished** for them to review. Use that when the page is not generated from a local
  markdown file, or when the user wants to approve the change before it goes live.
