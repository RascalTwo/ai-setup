import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { decide } from "./round.ts";

const r = (overall: number, severities: string[] = [], checks: boolean[] = []) => ({
  overall,
  issues: severities.map((severity) => ({ severity, dimension: "layout", shot: 1, box: [0, 0, 1, 1], what: "" })) as any,
  checks: checks.map((pass) => ({ check: "c", pass, note: "" })),
});

test("stops clean when only minor issues are left and every check passes", () => {
  expect(decide([r(5, ["blocker"]), r(7.5, ["minor"], [true])])).toEqual({ stop: true, reason: "clean" });
});

test("a failing task check keeps the loop going like a major issue", () => {
  expect(decide([r(8, ["minor"], [false])]).reason).toBe("continue");
});

test("stops on a plateau when two rounds rise less than half a point", () => {
  expect(decide([r(6, ["major"]), r(6.2, ["major"]), r(6.4, ["major"])]).reason).toBe("plateau");
  expect(decide([r(6, ["major"]), r(6.2, ["major"]), r(6.6, ["major"])]).reason).toBe("continue");
});

test("stops at the cap after round 4 with serious issues left", () => {
  expect(decide([r(3, ["blocker"]), r(4.5, ["blocker"]), r(6, ["major"]), r(7, ["major"])]).reason).toBe("cap");
});

// --from-json runs the real round.ts, so the recorded file and the printed stop line are what a builder sees.
const verdict = (overall: number, severities: string[] = []) => ({
  dims: { legibility: overall, layout: overall, hierarchy: overall, polish: overall },
  overall,
  issues: severities.map((severity) => ({ severity, dimension: "layout", shot: 1, box: [0, 0, 10, 10], what: "x" })),
  checks: [],
});
function runRound(run: string, v: unknown) {
  const shots = join(run, "shots");
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, "1.png"), "");
  const file = join(run, "verdict.json");
  writeFileSync(file, JSON.stringify(v));
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "round.ts"), run, "--from-json", file, shots], { encoding: "utf8" });
  return { out: r.stdout, err: r.stderr, code: r.status };
}

test("--from-json records the round as a subagent critic's and applies the stop rule", () => {
  // GIVEN a run folder, WHEN three subagent verdicts with a major issue rise by 0.4 over two rounds
  const run = mkdtempSync(join(tmpdir(), "run-"));
  const first = runRound(run, verdict(6, ["major"]));
  expect(first.out).toContain("CONTINUE");
  runRound(run, verdict(6.2, ["major"]));
  const third = runRound(run, verdict(6.4, ["major"]));
  // THEN the round files say critic: subagent, and decide() stopped on the plateau
  expect(JSON.parse(readFileSync(join(run, "round-1.json"), "utf8")).critic).toBe("subagent");
  expect(third.out).toContain("subagent critic");
  expect(third.out).toContain("STOP plateau");
});

test("--from-json stops clean when only minor issues are left", () => {
  const run = mkdtempSync(join(tmpdir(), "run-"));
  expect(runRound(run, verdict(8, ["minor"])).out).toContain("STOP clean");
});

test("--from-json refuses a verdict that does not match the schema and records nothing", () => {
  const run = mkdtempSync(join(tmpdir(), "run-"));
  const bad = runRound(run, { ...verdict(8), issues: [{ severity: "huge" }] });
  expect(bad.code).not.toBe(0);
  expect(bad.err).toContain("does not match schema.json");
  expect(existsSync(join(run, "round-1.json"))).toBe(false);
});
