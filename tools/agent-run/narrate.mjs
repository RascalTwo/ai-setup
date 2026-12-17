// Reads Claude Code's stream-json on stdin and writes the job log one event at a time: a readable line as the
// title of a collapsed group, the raw event (capped) inside it. GitHub masks secrets in what it shows.
import { execFile } from "node:child_process";
import readline from "node:readline";
import { promisify } from "node:util";

// The live summary on the run's check run (GitHub's ● / ✓ / ✗ beside the request commit), rewritten at most every
// 15 s from the skill's `status --json` (through the harness's agent-adapter shim) and the latest events.
// Off unless the workflow made a check run (CHECK_RUN_ID).
const CHECK = process.env.CHECK_RUN_ID;
// The adapter's phases, or {} when the run has no adapter or it fails: a missed read never stops the run.
const status = () =>
  promisify(execFile)("agent-adapter", ["status", String(process.env.ISSUE), "--json"], { timeout: 15000 }).then((r) => JSON.parse(r.stdout), () => ({}));
const recent = [];
// A result line carries the session's running total, and one session can emit several (while it waits on a
// background subagent): cost = earlier sessions' total + this session's latest, never a sum of result lines.
const tally = { before: Number(process.env.COST_SO_FAR ?? 0), session: 0, model: "", get cost() { return this.before + this.session; } };
const started = Number(process.env.STARTED_AT ?? Date.now());
let lastPost = 0;
const summary = async () => {
  const run = await status();
  const phases = Array.isArray(run.phases) ? run.phases : [];
  const done = phases.filter((p) => p.status === "done" || p.status === "skipped").length;
  const at = run.phase ?? phases.find((p) => p.status !== "done" && p.status !== "skipped")?.name;
  const mins = Math.round((Date.now() - started) / 60000);
  const cost = `$${tally.cost.toFixed(2)}`;
  const table = phases.map((p) => `| ${p.name} | ${p.status} | ${String(p.note ?? "").replace(/\|/gu, "/").slice(0, 80)} |`).join("\n");
  return {
    title: `${at ? `Phase ${at} · ${done} of ${phases.length} · ` : ""}${mins} min · ${cost}`,
    summary: `**Session ${process.env.SESSION ?? 1}** · ${tally.model || "…"} · ${mins} min · ${cost} API-equivalent so far\n\n${phases.length ? `| phase | status | note |\n|---|---|---|\n${table}\n\n` : ""}**Latest**\n\n\`\`\`\n${recent.slice(-10).join("\n")}\n\`\`\``,
  };
};
const post = async (force = false) => {
  if (!CHECK || (!force && Date.now() - lastPost < 15000)) return;
  lastPost = Date.now();
  await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/check-runs/${CHECK}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" },
    body: JSON.stringify({ output: await summary() }),
  }).catch(() => {}); // a missed update never stops the run
};

const cap = (s, n) => (s.length > n ? `${s.slice(0, n)}… (${s.length - n} more chars)` : s);
const one = (s) => cap(String(s ?? "").replace(/\s+/gu, " ").trim(), 160);
const toolLine = (t) => {
  const i = t.input ?? {};
  if (t.name === "Bash") return `$ ${one(i.command)}`;
  if (t.name === "Skill") return `▶ Skill: ${one(i.skill)}${i.args ? ` · ${one(i.args)}` : ""}`;
  if (t.name === "Task" || t.name === "Agent") return `⚙ Agent: ${one(i.description ?? i.subagent_type)}`;
  if (["Read", "Write", "Edit"].includes(t.name)) return `✎ ${t.name} ${one(i.file_path)}`;
  return `• ${t.name} ${one(JSON.stringify(i))}`;
};
const lines = (e) => {
  if (e.type === "system" && e.subtype === "init") return [`● session · ${e.model ?? "?"} · ${e.tools?.length ?? 0} tools`];
  if (e.type === "assistant")
    return (e.message?.content ?? [])
      .map((c) => (c.type === "tool_use" ? toolLine(c) : c.type === "text" ? `💬 ${one(c.text)}` : null))
      .filter(Boolean);
  if (e.type === "user")
    return (e.message?.content ?? [])
      .filter((c) => c.type === "tool_result" && c.is_error)
      .map((c) => `✗ ${one(typeof c.content === "string" ? c.content : JSON.stringify(c.content))}`);
  if (e.type === "result") return [`■ ${e.subtype} · turns ${e.num_turns} · $${e.total_cost_usd} · ${Math.round((e.duration_ms ?? 0) / 1000)}s`];
  return [];
};
for await (const raw of readline.createInterface({ input: process.stdin })) {
  let e;
  try {
    e = JSON.parse(raw);
  } catch {
    console.log(raw);
    continue;
  }
  if (e.type === "system" && e.subtype === "init") tally.model = e.model ?? "";
  if (e.type === "result") tally.session = e.total_cost_usd ?? tally.session;
  const ls = lines(e);
  if (ls.length === 0) continue;
  recent.push(...ls.map((l) => l.replace(/`/gu, "'")));
  await post(e.type === "result");
  // One collapsed line per readable line; the raw event sits under the last.
  ls.forEach((l, k) => {
    console.log(`::group::${l}`);
    if (k === ls.length - 1) console.log(cap(raw, 4000));
    console.log("::endgroup::");
  });
}
