// Run: node --test tools/json-capture/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lossy } from "./json-capture.mjs";

const P = `python3 -c "import json,sys; d=json.load(sys.stdin)"`;

test("blocks a command piped straight into json.load", () => {
  for (const c of [`curl -s https://x | ${P}`, `gh api repos/a/b | ${P}`, `cd /tmp && node x.ts --json | ${P}`,
    `X=1 curl -s x |& /usr/bin/python3.14 -c 'import json,sys; json.load(sys.stdin)'`, `curl x | python3 -c "json.loads(open(0).read())"`])
    assert.equal(lossy(c), true, c);
});

test("allows what loses nothing", () => {
  for (const c of [`cat a.json | ${P}`, `echo '{}' | ${P}`, `printf '%s' "$j" | ${P}`, `python3 -c "import json,sys; json.load(sys.stdin)" < f.json`,
    `curl -s x > f.json`, `curl -s x | jq .`, `echo "a | python3 json.load(sys.stdin)"`, `curl x || python3 -c "json.load(sys.stdin)"`,
    // a heredoc body is data being written, not the command (a README that quotes the bad shape)
    `cat > README.md <<'EOF'\nRefuses \`producer | python3 -c 'json.load(sys.stdin)'\`.\nEOF\nls`])
    assert.equal(lossy(c), false, c);
});

test("the hook prints a deny decision, and nothing for an allowed command", () => {
  const run = (command) => execFileSync("node", [new URL("./json-capture.mjs", import.meta.url).pathname], { input: JSON.stringify({ tool_input: { command } }) }).toString();
  assert.match(run(`curl -s x | ${P}`), /"permissionDecision":"deny"/);
  assert.equal(run(`cat a.json | ${P}`), "");
});
