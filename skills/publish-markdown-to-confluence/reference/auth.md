# Auth for `mcp-http-call.py`, and the REST fallback

## How `mcp-http-call.py` works

The Atlassian MCP server is exposed at `https://mcp.atlassian.com/v1/mcp`. A **standalone**
MCP server registration for that URL stores its OAuth token in the macOS keychain
(`Claude Code-credentials`, under `mcpOAuth`, key prefix `atlassian|`), readable via the
`security` CLI without a GUI prompt. That registration is a **prerequisite** — see
"Prerequisites" in `SKILL.md`. The bundled `mcp-http-call.py`:

- Reads the Atlassian OAuth bearer token from the keychain.
- Runs the MCP `initialize` + `notifications/initialized` handshake.
- POSTs a `tools/call` for the named tool with arguments loaded from a file.
- Prints the server response on stdout.

Tested at ≥600KB of tool args. Practical ceiling is whatever the Atlassian MCP + Confluence API accept, which is well above any realistic page payload.

## A claude.ai-managed Atlassian connector will NOT work here

Having working `mcp__*Atlassian*__*` tools in your session does **not** mean this script can
publish. Atlassian access can come from either of two places, and only one of them works:

| | Standalone MCP server | claude.ai-managed connector |
|---|---|---|
| Registered by | `claude mcp add --transport http atlassian …` | claude.ai account settings |
| `serverUrl` in keychain | `https://mcp.atlassian.com/v1/mcp` | `https://api.anthropic.com/v2/ccr-sessions/…` |
| `accessToken` in keychain | the real bearer | **empty string** |
| Works for in-session tool calls | yes | yes |
| Works for `mcp-http-call.py` | **yes** | **no** |

The managed connector is proxied through `api.anthropic.com` and authenticates with your
`claudeAiOauth` session token, not a per-server one — so its `mcpOAuth` entry exists with an
**empty** `accessToken`, which is why `get_token()` raises rather than sending `Bearer `.

Substituting the `claudeAiOauth` token against the proxy URL **does not rescue it**. The
handshake succeeds (HTTP 200, session id returned) and then every `tools/call` fails with:

```
{"error": {"code": -32003, "message": "MCP tool call requires approval"}}
```

The proxy gates each call behind the interactive approval channel, which an out-of-band HTTP
client cannot satisfy. This is a dead end, not a misconfiguration — don't burn time on it.

Diagnose with:

```bash
security find-generic-password -s "Claude Code-credentials" -w \
  | python3 -c 'import json,sys; [print(k, "accessToken=" + ("SET" if v.get("accessToken") else "EMPTY"), v.get("serverUrl")) for k,v in json.load(sys.stdin).get("mcpOAuth",{}).items()]'
```

If the only Atlassian rows are `EMPTY` with `api.anthropic.com` URLs, register the standalone
server per "Prerequisites" in `SKILL.md` and re-run. The token lands in the **shared** keychain entry, so it
becomes usable from **any** session immediately — including sessions that don't have the
`atlassian` MCP tools loaded, and without restarting Claude Code. Re-check the keychain before
concluding you need to hand the job to another session.

Scope matters: `claude mcp add` defaults to **local (per-project)** scope, so a server added
while cwd was project A is invisible from project B. Add `-s user` to make it available
everywhere, and check `claude mcp list` from the directory you'll actually publish from.

## Fallback — Confluence REST + PAT

If the keychain-based path isn't available (different OS, Claude Code not installed, or only a
claude.ai-managed connector is present and you can't register a standalone server), fall back to
a Personal Access Token from `https://id.atlassian.com/manage-profile/security/api-tokens`:

```bash
curl -u "<email>:<token>" \
  -X PUT "https://<site>.atlassian.net/wiki/api/v2/pages/<id>" \
  -H "Content-Type: application/json" \
  -d @<(jq -n --slurpfile body /tmp/adf-full.json \
              --arg id "<id>" --arg title "<title>" \
              --argjson version <next_version> \
              '{id:$id, status:"current", title:$title, body:{representation:"atlas_doc_format", value:($body[0]|tostring)}, version:{number:$version}}')
```
