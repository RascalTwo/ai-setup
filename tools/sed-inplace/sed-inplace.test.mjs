// Run: node --test tools/sed-inplace/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { gnuInPlace } from "./sed-inplace.mjs";

test("blocks GNU-style in-place sed", () => {
  for (const c of [`sed -i 's/a/b/' f`, `sed -i s/a/b/ f && scp f pc:`, `sed -i -e 's/a/b/' f`, `sed -Ei 's/a+/b/' f`,
    `sed --in-place 's/a/b/' f`, `cd x; /usr/bin/sed -i "s/a/b/" f`, `find . -name '*.md' | xargs sed -i 's/a/b/'`,
    `if true; then sed -i 's/a/b/' f; fi`, `LC_ALL=C sed -i 's/a/b/' f`, `sudo sed -n -i 's/a/b/' f`])
    assert.equal(gnuInPlace(c), true, c);
});

test("allows the BSD forms and everything else", () => {
  for (const c of [`sed -i '' 's/a/b/' f`, `sed -i "" 's/a/b/' f`, `sed -i .bak 's/a/b/' f`, `sed -i.bak 's/a/b/' f`,
    `sed -n 1p f`, `sed 's/a/b/' f > g`, `ssh pc "sed -i 's/a/b/' f"`, `echo "sed -i s/a/b/ f"`, `grep -i sed f`,
    `cat > README.md <<'EOF'\nnever run sed -i 's/a/b/' f\nEOF\nls`, `git commit -m "fix sed -i usage"`])
    assert.equal(gnuInPlace(c), false, c);
});

test("the hook prints a deny decision, and nothing for an allowed command", () => {
  const run = (command) => execFileSync("node", [new URL("./sed-inplace.mjs", import.meta.url).pathname],
    { input: JSON.stringify({ tool_input: { command } }), env: { ...process.env, SED_INPLACE_ANY_OS: "1" } }).toString();
  assert.match(run(`sed -i 's/a/b/' f`), /"permissionDecision":"deny"/);
  assert.equal(run(`sed -i '' 's/a/b/' f`), "");
});
