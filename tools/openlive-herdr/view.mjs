#!/usr/bin/env node
// The herdr side of openlive-herdr: a small terminal chat view of one OpenLive session, with an input line and
// the user's own status line. Typed text goes to the wrapper, which runs it on the same adapter session. When the
// wrapper's socket closes (OpenLive let the session go) this becomes `claude --resume <sessionId>`.
//   node view.mjs <socket>
import { spawn, spawnSync } from "node:child_process";
import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = homedir();

// ── the status line payload: only fields the wrapper can know from ACP, in the shape Claude Code sends ──
export const displayName = (id = "") => id.replace(/^claude-/, "").split("-").map((w, i) => (i ? w : w[0]?.toUpperCase() + w.slice(1))).join(" ").replace(/ (\d+) (\d+)$/, " $1.$2");

// The newest ai-tidemark line -> the payload's rate_limits (percent + epoch-second reset per window).
export function rateLimits(jsonl) {
  const last = jsonl.trimEnd().split("\n").at(-1);
  const out = {};
  try {
    for (const [k, w] of Object.entries(JSON.parse(last).usage ?? {}))
      if (w?.utilization != null && w.resets_at) out[k] = { used_percentage: w.utilization, resets_at: Math.floor(Date.parse(w.resets_at) / 1000) };
  } catch {}
  return out;
}
function tail(file, bytes = 65536) {
  try {
    const fd = openSync(file, "r"), size = fstatSync(fd).size, buf = Buffer.alloc(Math.min(size, bytes));
    readSync(fd, buf, 0, buf.length, size - buf.length); closeSync(fd);
    return buf.toString("utf8");
  } catch { return ""; }
}

export function statusPayload({ sessionId, cwd, model, effort, used, size, rates, version }) {
  const pct = size ? Math.round((used / size) * 100) : 0;
  return {
    session_id: sessionId,
    transcript_path: join(HOME, ".claude/projects", cwd.replace(/[^A-Za-z0-9]/g, "-"), `${sessionId}.jsonl`),
    cwd,
    ...(effort && { effort: { level: effort } }),
    model: { id: model ?? "", display_name: displayName(model) },
    workspace: { current_dir: cwd, project_dir: cwd, added_dirs: [] },
    ...(version && { version }),
    context_window: { context_window_size: size ?? 0, used_percentage: pct, remaining_percentage: 100 - pct, total_input_tokens: used ?? 0, total_output_tokens: 0, current_usage: { input_tokens: used ?? 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    rate_limits: rates,
  };
}

if (import.meta.main) main(process.argv[2]);

function main(sock) {
  const out = (s) => process.stdout.write(s);
  const R = () => process.stdout.rows || 24, C = () => process.stdout.columns || 80;
  let hello = null, st = {}, version = "", status = [], perm = null, input = "", dirty = false;
  const log = []; // { s: style, t: text } logical lines; the last one is "open" while a reply streams
  let open = false;
  const DIM = "\x1b[2m", CYAN = "\x1b[36m", GREEN = "\x1b[32m", YEL = "\x1b[33m", END = "\x1b[0m";

  const line = (t, s = "") => { for (const p of t.split("\n")) log.push({ s, t: p }); open = false; };
  function stream(text) { // agent text: appended to the open line, so a reply fills in as it arrives
    const nl = text.endsWith("\n");
    for (const [i, p] of (nl ? text.slice(0, -1) : text).split("\n").entries()) {
      if (i) open = false;
      if (!open) { log.push({ s: "", t: "" }); open = true; }
      log.at(-1).t += p;
    }
    if (nl) open = false;
  }
  function onEvent(ev) {
    if (ev.t === "hello") hello = ev;
    else if (ev.t === "state") { st = ev; refreshStatus(); }
    else if (ev.t === "turn") line(`\n${ev.from === "typed" ? `${GREEN}you` : `${CYAN}openlive`}: ${ev.text}${END}`);
    else if (ev.t === "turn_end") { line(""); if (ev.stopReason !== "end_turn") line(`[${ev.stopReason}]`, DIM); perm = null; }
    else if (ev.t === "notice") line(ev.text, DIM);
    else if (ev.t === "permission") {
      perm = ev;
      line(`${YEL}? ${ev.toolCall?.title ?? "permission needed"}${END}`);
      line(ev.options.map((o, i) => `${i + 1}) ${o.name}`).join("   "), YEL);
    } else if (ev.t === "update") {
      const u = ev.update;
      if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") stream(u.content.text);
      else if (u.sessionUpdate === "tool_call") line(`⏺ ${u.title}`, DIM);
      else if (u.sessionUpdate === "tool_call_update" && u.status === "failed") line("  ✗ failed", DIM);
    }
    paint();
  }

  // ── painting: the whole screen from state, throttled; the cursor ends on the input line ──
  function paint() { if (!dirty) { dirty = true; setTimeout(draw, 30); } }
  function draw() {
    dirty = false;
    const rows = R(), cols = C(), body = Math.max(1, rows - 2 - status.length), shown = [];
    for (let i = log.length - 1; i >= 0 && shown.length < body; i--) { // shortcut: no scrollback, the view shows the newest rows; `claude --resume` has the full history
      const chunks = log[i].t.match(new RegExp(`.{1,${cols}}`, "gu")) ?? [""];
      for (let j = chunks.length - 1; j >= 0 && shown.length < body; j--) shown.unshift(log[i].s + chunks[j] + END);
    }
    while (shown.length < body) shown.unshift("");
    const prompt = perm ? `pick 1-${perm.options.length}> ` : "> ";
    const screen = [...shown, `${DIM}${"─".repeat(cols)}${END}`, ...status, prompt + Array.from(input).slice(-(cols - prompt.length - 1)).join("")];
    out("\x1b[?25l" + screen.map((l, i) => `\x1b[${i + 1};1H${l}\x1b[K`).join("") + `\x1b[${rows};1H\x1b[?25h`);
  }

  // ── the status line: the user's own statusLine.command on a payload built from ACP data ──
  let busy = false;
  function refreshStatus() {
    if (busy || !hello) return;
    let cmd;
    try { cmd = JSON.parse(readFileSync(join(HOME, ".claude/settings.json"), "utf8")).statusLine; } catch {}
    if (cmd?.type !== "command") return;
    busy = true;
    const rates = rateLimits(tail(join(HOME, ".agents/state/ai-tidemark/claude-code", `${new Date().toISOString().slice(0, 7)}.jsonl`)));
    const p = spawn("sh", ["-c", cmd.command], { cwd: hello.cwd, stdio: ["pipe", "pipe", "ignore"], timeout: 5000 });
    let o = "";
    p.stdout.on("data", (d) => (o += d));
    p.stdin.on("error", () => {});
    p.stdin.end(JSON.stringify(statusPayload({ ...st, ...hello, rates, version })));
    p.on("close", () => { busy = false; status = o.trimEnd().split("\n").filter(Boolean).slice(0, 3); paint(); });
    p.on("error", () => { busy = false; });
  }

  // ── input ──
  const conn = net.connect(sock);
  const sendLine = (m) => conn.write(JSON.stringify(m) + "\n");
  function submit() {
    const text = input.trim(); input = "";
    if (!text) return;
    if (perm) {
      const o = perm.options[Number(text) - 1];
      if (!o) return line(`pick a number from 1 to ${perm.options.length}`, DIM);
      sendLine({ t: "permission", id: perm.id, optionId: o.optionId }); perm = null;
    } else sendLine({ t: "prompt", text });
  }
  process.stdin.setRawMode?.(true);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    for (const ch of d.replace(/\x1b(?:\[[0-9;]*[A-Za-z~]|O.)/g, "")) {
      if (ch === "\r" || ch === "\n") submit();
      else if (ch === "\x7f" || ch === "\b") input = Array.from(input).slice(0, -1).join("");
      else if (ch === "\x15") input = "";
      else if (ch === "\x03" || ch === "\x04") return quit(0);
      else if (ch >= " ") input += ch;
    }
    paint();
  });
  process.stdout.on("resize", paint);

  // ── the socket ──
  let buf = "";
  conn.setEncoding("utf8");
  conn.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { onEvent(JSON.parse(l)); } catch {} } });
  conn.on("error", (e) => { reset(); console.error(`openlive-herdr view: cannot reach ${sock}: ${e.message}`); process.exit(1); });
  conn.on("close", () => {
    reset();
    if (!hello) process.exit(0);
    // OpenLive let the session go: hand the pane to the real Claude Code on the same session.
    const r = spawnSync(hello.claude || "claude", ["--resume", hello.sessionId], { cwd: hello.cwd, stdio: "inherit" });
    process.exit(r.status ?? 1);
  });

  function reset() { process.stdin.setRawMode?.(false); out("\x1b[?7h\x1b[?25h\x1b[2J\x1b[H"); }
  function quit(code) { reset(); process.exit(code); }
  out("\x1b[?7l"); // a long status line is cut at the edge, not wrapped over our rows
  setInterval(refreshStatus, 30000).unref();
  paint();
  conn.once("data", () => {
    const r = spawn(hello?.claude || "claude", ["--version"], { stdio: ["ignore", "pipe", "ignore"] }); // the payload's version
    let v = ""; r.stdout.on("data", (d) => (v += d)); r.on("close", () => { version = v.split(" ")[0]; }); r.on("error", () => {});
  });
}
