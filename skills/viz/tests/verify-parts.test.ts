// tests/verify-parts.test.ts — `viz verify` is an umbrella; `audit`, `types` and `test` each run one of its jobs.
//
// WHY: verify does three jobs in one run (ADR 0024). Each verb must report only its own job, or
// "just tell me the types" would fail on a missing test, and a clean `viz types` could hide a broken page.
// These tests drive the real CLI against one throwaway viz that is wrong in two different ways:
// its page renders fine, it takes input but has no tests, and it has a type error.

import { afterAll, describe, expect, test } from "vitest";
import { run as spawnNode, runSync } from "../lib/proc.ts";
import path from "node:path";
import { parseJson } from "./json.ts";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";

const SKILL = path.dirname(import.meta.dirname);
const DIR = path.join(SKILL, "tests", ".tmp-vizzes", "verify-parts");
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
writeFileSync(
  path.join(DIR, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><h1>Fixture</h1><svg width="200" height="100"><rect width="80" height="60"/><circle cx="140" cy="50" r="30"/></svg><p>A fixture viz with enough on it to pass the layout audit.</p><input id="name" type="text"></body></html>`,
);
writeFileSync(path.join(DIR, "app.ts"), `export const n: number = "not a number";\n`);

type Verdict = {
  ok: boolean;
  parts: string[];
  errors: string[];
  rendered: string | null;
  artifacts: unknown;
  tests: unknown;
  types: unknown;
};
async function run(
  verb: string,
  env: Record<string, string> = {},
): Promise<{ code: number; v: Verdict }> {
  const { code, stdout: out } = await spawnNode(
    [process.execPath, path.join(SKILL, "viz.ts"), verb, `file://${DIR}/index.html`, "--json"],
    { env: { ...process.env, VIZ_NO_OPEN: "1", ...env } },
  );
  return { code, v: parseJson<Verdict>(out.slice(out.indexOf("{"))) };
}

describe("each verb reports only its own job", () => {
  test.concurrent("Given a viz with a type error and no tests, when audit runs, then it passes and says it checked neither", async () => {
    // GIVEN a viz that renders cleanly but has a type error and an input with no tests (the fixture)

    // WHEN audit runs
    const { code, v } = await run("audit");

    // THEN it passes: the page is fine, and types and tests are not its job
    expect(code).toBe(0);
    expect(v.errors).toEqual([]);
    // THEN the verdict says which job ran, and that it rendered the page
    expect(v.parts).toEqual(["audit"]);
    expect(v.rendered).toContain("rect");
    expect(v.types).toBeNull();
    expect(v.tests).toBeNull();
  });

  test.concurrent("Given a viz with a type error and no tests, when types runs, then it fails on the type error alone", async () => {
    // GIVEN the same viz

    // WHEN types runs
    const { code, v } = await run("types");

    // THEN it fails, and every error it names is a type error, not the missing tests
    expect(code).toBe(1);
    expect(v.errors.length).toBeGreaterThan(0);
    expect(v.errors.every((e) => e.includes("TYPES:"))).toBe(true);
    // THEN it did not render the page
    expect(v.rendered).toBeNull();
    expect(v.artifacts).toBeNull();
  });

  test.concurrent("Given a viz with a type error and no tests, when test runs, then it fails on the missing tests alone", async () => {
    // GIVEN the same viz

    // WHEN test runs
    const { code, v } = await run("test");

    // THEN it fails, and every error it names is about the tests, not the type error
    expect(code).toBe(1);
    expect(v.errors.length).toBeGreaterThan(0);
    expect(v.errors.every((e) => e.includes("TESTS:"))).toBe(true);
    // THEN it did not check the types
    expect(v.types).toBeNull();
  });
});

test.concurrent("Given a viz with a type error and no tests, when verify runs, then it reports all of its jobs", async () => {
  // GIVEN the same viz

  // WHEN verify runs
  const { code, v } = await run("verify");

  // THEN it fails, having run every job
  expect(code).toBe(1);
  expect(v.parts).toEqual(["audit", "types", "test", "lint", "format"]);
  // THEN both problems are reported, from their own jobs
  expect(v.errors.some((e) => e.includes("TYPES:"))).toBe(true);
  expect(v.errors.some((e) => e.includes("TESTS:"))).toBe(true);
  expect(v.rendered).toContain("rect");
});

test.concurrent("Given no Chrome on the machine, when types runs, then it still reports the type error", async () => {
  // GIVEN Chrome is not where the skill looks for it
  const env = { PUPPETEER_EXECUTABLE_PATH: "/nonexistent/chrome" };

  // WHEN types runs
  const { code, v } = await run("types", env);

  // THEN it reports the type error rather than failing to launch a browser
  expect(code).toBe(1);
  expect(v.errors.some((e) => e.includes("TYPES:"))).toBe(true);
});

describe("a target that is not a viz is an error, not a pass", () => {
  const cli = (...args: string[]) => {
    const r = runSync([process.execPath, path.join(SKILL, "viz.ts"), ...args], {
      env: { ...process.env, VIZ_NO_OPEN: "1" },
    });
    return { code: r.code, err: r.stderr };
  };

  for (const verb of ["lint", "format", "types", "test", "verify"])
    test.concurrent(`Given a viz id with no folder, when ${verb} runs, then it exits 2 naming the folder and writes nothing`, () => {
      // GIVEN an id that is a typo: nothing lives at it under $HOME
      const id = `viz-parts-test-no-such-${verb}`;

      // WHEN the verb runs on it
      const { code, err } = cli(verb, id);

      // THEN it refuses, says where it looked, and leaves no .verify/ behind
      expect(code).toBe(2);
      expect(err).toContain(`no viz at ${path.join(os.homedir(), id)}`);
      expect(existsSync(path.join(os.homedir(), id))).toBe(false);
    });

  test.concurrent("Given `.` (a folder with no index.html, here $HOME), when format --fix runs, then it exits 2 before touching a file", () => {
    // GIVEN `.`: a viz id is its path under $HOME, so `.` is $HOME itself, not the cwd

    // WHEN format --fix runs on it
    const { code, err } = cli("format", ".", "--fix");

    // THEN it refuses: --fix would otherwise rewrite every file under ~/
    expect(code).toBe(2);
    expect(err).toContain("is not a viz (no index.html)");
  });

  test.concurrent("Given an external URL, when a job that reads source runs, then it exits 2 instead of reporting nothing", () => {
    // GIVEN a page that is not a folder on this machine

    // WHEN lint runs on it
    const { code, err } = cli("lint", "https://example.invalid/");

    // THEN it refuses: there is no source for lint to read, so a quiet null would look like a pass
    expect(code).toBe(2);
    expect(err).toContain("needs a viz folder");
  });
});

describe("a dangling symlink in a viz is skipped, not a crash", () => {
  const dir = path.join(SKILL, "tests", ".tmp-vizzes", "dangling-link");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, "notes"), { recursive: true });
  writeFileSync(
    path.join(dir, "index.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><h1>Fixture</h1></body></html>`,
  );
  writeFileSync(path.join(dir, "app.ts"), `export const n = 1;\n`);
  symlinkSync(path.join(dir, "no-such-target.ts"), path.join(dir, "notes", "gone.ts"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  for (const verb of ["lint", "format", "types"])
    test.concurrent(`Given a viz holding a link to a file that is gone, when ${verb} runs, then it checks the rest and does not crash`, () => {
      // GIVEN a viz whose notes/ holds a symlink to a deleted file (as a repo's moved-away PoC folder can)

      // WHEN the verb runs on it
      const r = runSync(
        [process.execPath, path.join(SKILL, "viz.ts"), verb, `file://${dir}/index.html`, "--json"],
        {
          env: { ...process.env, VIZ_NO_OPEN: "1" },
        },
      );

      // THEN it finishes with a verdict instead of an ENOENT stack trace
      expect(r.stderr).not.toContain("ENOENT");
      expect(parseJson<Verdict>(r.stdout.slice(r.stdout.indexOf("{"))).parts).toEqual([verb]);
    });
});
