# Structured output (typed results)

To get a machine-parsable object back instead of prose — the equivalent of the
`Agent` tool's `schema` — write a JSON Schema file and pass `--output-schema`:

```bash
codex exec --dangerously-bypass-approvals-and-sandbox --skip-git-repo-check \
  -C "<dir>" \
  --output-schema "<scratch>/schema.json" \
  --output-last-message "<scratch>/result.json" \
  "<prompt that asks for those fields>" < /dev/null
```

**Critical gotcha:** Codex enforces OpenAI *strict* structured-output mode. The
schema **must** set `"additionalProperties": false` on every object and list
**every** property in `required`, or the call fails with a 400
`invalid_json_schema` before doing any work. Minimal valid example:

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "summary": { "type": "string" },
    "files_changed": { "type": "array", "items": { "type": "string" } }
  },
  "required": ["summary", "files_changed"]
}
```

`result.json` then contains exactly that shape — parse it with `jq` and act on it.
