import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ask } from "./critic.ts";

// A stand-in `claude` on PATH that prints one stream-json result line built from `body` (a shell snippet).
function fakeClaude(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "fake-claude-"));
  writeFileSync(join(dir, "claude"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "claude"), 0o755);
  vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
}
beforeEach(() => vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", ""));
afterEach(() => vi.unstubAllEnvs());

test("the critic hands its environment's OAuth token to claude and never runs it bare", async () => {
  // GIVEN a CI-style environment with only an OAuth token
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "tok-from-ci");
  fakeClaude(`echo "{\\"structured_output\\":{\\"token\\":\\"$CLAUDE_CODE_OAUTH_TOKEN\\",\\"argv\\":\\"$*\\"}}"`);
  // WHEN the critic asks
  const v = await ask([], "sys", "{}");
  // THEN claude saw the token, and --bare (which ignores OAuth tokens) was not used
  expect(v.token).toBe("tok-from-ci");
  expect(v.argv).not.toContain("--bare");
});

test("'Not logged in' with no credential in the environment says so", async () => {
  // GIVEN claude finds no login and this process has no credential variable
  fakeClaude(`echo '{"is_error":true,"result":"Not logged in · Please run /login"}'`);
  // WHEN the critic asks
  const failure = ask([], "sys", "{}");
  // THEN the error names the missing variable instead of leaving a bare "Not logged in"
  await expect(failure).rejects.toThrow(/CLAUDE_CODE_OAUTH_TOKEN NOT set/);
});
