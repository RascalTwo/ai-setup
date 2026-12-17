// The demo's stage: where the two builds run, putting the throwaway copy back to its start,
// running one real command, and Send. Only a POST acts; the page sends one only when pressed.
import type { Handlers } from "@viz/kit/api.js";
import { relay } from "@viz/kit/server/kelpie-relay.ts";
import { approve } from "./approve.ts";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { WalkSchema } from "./walk.schema.ts";
import type { Routes } from "./contract.ts";

const walk = () =>
  WalkSchema.parse(JSON.parse(readFileSync(path.join(import.meta.dirname, "walk.json"), "utf8")));
const sh = (cmd: string[]) => {
  const [bin = "", ...args] = cmd;
  const r = spawnSync(bin, args, { cwd: import.meta.dirname, encoding: "utf8" });
  if (r.error) throw r.error; // the command could not start
  return { ok: r.status === 0, out: (r.stdout + r.stderr).trim() };
};
const token = (file: string | undefined) =>
  file && existsSync(file) ? readFileSync(file, "utf8").trim() : "";
// The page's ▶ Play drives its own guided terminal with ui-narration's cursor; a build's copy is injected beside its guide.
// A build lives outside the skills folder, so look in both install roots: a machine with only ~/.claude/skills (a CI runner) has no ~/.agents.
const narrate = () =>
  process.env["NARRATE_JS"] ??
  [".agents", ".claude"]
    .map((root) => path.join(homedir(), root, "skills/ui-narration/ui-narration.js"))
    .find((f) => existsSync(f)) ??
  "";
const refuse = (message: string) => Response.json({ ok: false, message }, { status: 409 });

export default {
  // The guided frame gets ?tour and a fresh run id, so the guide starts at step 1 after a reset.
  "/stage": () => {
    const s = walk().stage;
    if (!s) return { now: "", before: null };
    const t = token(s.token);
    return {
      // The start URL may carry its own query (the app's deep link to a screen).
      now: `${s.now}${s.now.includes("?") ? "&" : "?"}tour&run=${Date.now()}#${t}`,
      before: s.before ? `${s.before}#${t}` : null,
    };
  },
  "/reset": (req) => {
    if (req.method !== "POST") return refuse("not available");
    const r = sh(walk().reset);
    return { ok: r.ok, message: r.out.split("\n").at(-1) ?? "" };
  },
  "/narrate": () =>
    existsSync(narrate())
      ? new Response(readFileSync(narrate(), "utf8"), {
          headers: { "content-type": "text/javascript" },
        })
      : new Response("", { status: 404 }),
  "/cmd": async (req) => {
    if (req.method !== "POST")
      return Response.json({ ok: false, output: "not available" }, { status: 409 });
    const { side, args } = await req.json();
    const c = walk().cmd;
    if (!c) return { ok: false, output: "this demo has no commands" };
    const r = sh([...c[side], ...args]);
    return { ok: r.ok, output: r.out };
  },
  // Accepted approves the task (approve.ts); Changes relays through the kit, like any correction.
  // Both refuse `viz verify` and its tests (VizAutomation): they never reach a real task or pane.
  "/sent": async (req) => {
    const r = walk().relay;
    if (!r)
      return {
        outcome: "refused",
        ok: false,
        message: "a promised demo has no Send: judge it on the spec page",
      };
    const { words = "", decision = "Changes" } = req.method === "POST" ? await req.json() : {};
    return decision === "Accepted"
      ? approve(req, words, r.folder, r.env)
      : relay(req, words, r.folder, r.env);
  },
} satisfies Handlers<Routes>;
