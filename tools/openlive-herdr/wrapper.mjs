#!/usr/bin/env node
// Stands in for OpenLive's ACP adapter. OpenLive spawns this (setting `acpCommand:claude-code`); this spawns the real
// adapter and relays every line both ways, byte for byte. stdout IS the ACP channel: nothing but relayed adapter
// bytes may be written to it. Everything else goes to the log file, a Unix socket (the herdr view) or herdr.
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

const STATE = process.env.OPENLIVE_HERDR_STATE ?? join(homedir(), ".agents/state/openlive-herdr");
const VIEW = join(import.meta.dirname, "view.mjs");
mkdirSync(join(STATE, "logs"), { recursive: true });
const log = (...a) => { try { appendFileSync(join(STATE, "logs/wrapper.log"), `${new Date().toISOString()} [${process.pid}] ${a.join(" ")}\n`); } catch {} };

// ── the real claude and the login shell's PATH (a Dock launch has macOS's bare PATH) ──
const shell = process.env.SHELL || "/bin/zsh";
const login = (cmd) => { try { return execFileSync(shell, ["-lc", cmd], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch (e) { log("login shell failed:", cmd, e.message); return ""; } };
let claude = login("whence -p claude");
if (!claude || !existsSync(claude)) claude = existsSync(join(homedir(), ".local/bin/claude")) ? join(homedir(), ".local/bin/claude") : "";
if (!claude) log("no claude binary found; the adapter keeps its bundled one");
const PATH = [...new Set([...login('printf %s "$PATH"').split(delimiter), dirname(process.execPath), ...(process.env.PATH ?? "").split(delimiter)])].filter(Boolean).join(delimiter);
const env = { ...process.env, PATH, ...(claude && { CLAUDE_CODE_EXECUTABLE: claude }) };

const [cmd, ...args] = (process.env.OPENLIVE_HERDR_ADAPTER ?? "npx -y @agentclientprotocol/claude-agent-acp@0.100.0").split(/\s+/);
const adapter = spawn(cmd, args, { env, stdio: ["pipe", "pipe", "inherit"] });
adapter.on("error", (e) => { log("adapter spawn failed:", e.message); process.exit(1); });

// ── state tapped from the stream ──
let sessionId = "", cwd = "";
const reqs = new Map(); // OpenLive's request id -> method, until its response
const inflight = new Set(); // ids of OpenLive's session/prompt calls with no response yet
const held = []; // OpenLive prompt lines waiting for an injected turn to finish
const typed = []; // texts typed in the view, waiting for a quiet moment
let injected = null; // the one injected session/prompt running now: { id }
let n = 0;
const st = {}; // model, effort, used, size: what the status line needs
const history = []; // events a view that connects late replays
const clients = new Set();
const perms = new Map(); // wrapper-answered permission requests: adapter request id -> event

const emit = (ev, keep = true) => {
  if (keep) { history.push(ev); if (history.length > 5000) history.shift(); }
  for (const c of clients) c.write(JSON.stringify(ev) + "\n");
};
const send = (msg) => adapter.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
const textOf = (blocks) => (blocks ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");

function applyOptions(opts) {
  for (const o of opts ?? []) {
    if (o.category === "model") st.model ??= o.currentValue;
    if (o.category === "thought_level") st.effort = o.currentValue;
  }
}
const pushState = () => emit({ t: "state", ...st }, false);

// ── one line from OpenLive ──
function fromOpenLive(line) {
  const m = parse(line);
  if (m?.method === "session/prompt") {
    if (injected) return held.push(line); // forwarded when the injected turn answers
    return forwardPrompt(line, m);
  }
  if (m?.id !== undefined && ["session/new", "session/load", "session/resume"].includes(m.method)) {
    reqs.set(m.id, m.method);
    if (m.method !== "session/new") adopt(m.params.sessionId, m.params.cwd);
    else cwd ||= m.params.cwd;
  }
  adapter.stdin.write(line);
}
function forwardPrompt(line, m) {
  wantTab = true; maybeTab(); // a tab only for a session that gets a turn: OpenLive's warm-up sessions never do
  inflight.add(m.id);
  reqs.set(m.id, "session/prompt");
  emit({ t: "turn", from: "openlive", text: textOf(m.params.prompt) });
  adapter.stdin.write(line);
}

// ── one line from the adapter ──
function fromAdapter(line) {
  const m = parse(line);
  if (!m) return out(line);
  if (typeof m.id === "string" && m.id.startsWith("olh-") && !m.method) return onInjectedDone(m); // never reaches OpenLive
  if (m.method === "session/request_permission" && injected) return askView(m);
  if (m.method === "session/update") tapUpdate(m.params);
  else if (m.id !== undefined && !m.method && reqs.has(m.id)) {
    const method = reqs.get(m.id);
    reqs.delete(m.id);
    if (method === "session/new" && m.result?.sessionId) { applyOptions(m.result.configOptions); st.model ??= m.result.models?.currentModelId; adopt(m.result.sessionId, cwd); }
    if (method === "session/prompt") { inflight.delete(m.id); emit({ t: "turn_end", from: "openlive", stopReason: m.result?.stopReason ?? "error" }); queueMicrotask(pump); }
  }
  out(line);
}
function tapUpdate({ update: u, sessionId: sid }) {
  if (sid !== sessionId || !u) return;
  if (u.sessionUpdate === "usage_update") { st.used = u.used; st.size = u.size; st.model = u._meta?.["_claude/model"] ?? st.model; pushState(); }
  else if (u.sessionUpdate === "config_option_update") { applyOptions(u.configOptions); pushState(); }
  else emit({ t: "update", update: u });
}
const out = (line) => process.stdout.write(line);

// ── injected turns: typed in the view, run on the same adapter session ──
function pump() {
  if (injected || inflight.size || held.length || !typed.length || !sessionId) return;
  const text = typed.shift();
  injected = { id: `olh-${++n}` };
  emit({ t: "turn", from: "typed", text });
  send({ id: injected.id, method: "session/prompt", params: { sessionId, prompt: [{ type: "text", text }] } });
}
function onInjectedDone(m) {
  injected = null;
  cancelAll();
  emit({ t: "turn_end", from: "typed", stopReason: m.result?.stopReason ?? `error: ${m.error?.message}` });
  const lines = held.splice(0); // OpenLive first: it is waiting on a voice turn
  for (const l of lines) forwardPrompt(l, parse(l));
  pump();
}
function askView(m) {
  if (!clients.size) return send({ id: m.id, result: { outcome: { outcome: "cancelled" } } });
  const ev = { t: "permission", id: m.id, toolCall: m.params.toolCall, options: m.params.options };
  perms.set(m.id, ev);
  emit(ev, false);
}
function answer(id, outcome) {
  if (perms.delete(id)) send({ id, result: { outcome } });
}
const cancelAll = () => { for (const id of [...perms.keys()]) answer(id, { outcome: "cancelled" }); };
function fromView(msg) {
  if (msg.t === "prompt" && msg.text?.trim()) { typed.push(msg.text); if (injected || inflight.size) emit({ t: "notice", text: "queued: it runs when the current turn ends" }, false); pump(); }
  if (msg.t === "permission") answer(msg.id, { outcome: "selected", optionId: msg.optionId });
}

// ── the view: a socket, a herdr tab ──
let server = null, sockPath = "", listening = false, wantTab = false, tabOpen = false;
function maybeTab() {
  if (!listening || !wantTab || tabOpen) return;
  tabOpen = true;
  openTab().catch((e) => log("herdr setup failed:", e.message));
}
function adopt(sid, dir) {
  if (sessionId || !sid) return; // first session only: shortcut, one tab per wrapper; later sessions pass through untouched
  sessionId = sid; cwd = dir || cwd || process.cwd();
  try {
    mkdirSync(join(STATE, "run"), { recursive: true, mode: 0o700 }); chmodSync(join(STATE, "run"), 0o700);
    sockPath = join(STATE, "run", `${sid}.sock`);
    try { unlinkSync(sockPath); } catch {}
    server = net.createServer((c) => {
      clients.add(c);
      c.write(JSON.stringify({ t: "hello", sessionId, cwd, claude }) + "\n");
      for (const ev of history) c.write(JSON.stringify(ev) + "\n");
      c.write(JSON.stringify({ t: "state", ...st }) + "\n");
      for (const ev of perms.values()) c.write(JSON.stringify(ev) + "\n");
      let buf = "";
      c.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { fromView(JSON.parse(l)); } catch (e) { log("bad view line:", e.message); } } });
      c.on("error", () => {});
      c.on("close", () => { clients.delete(c); if (!clients.size) cancelAll(); });
    });
    server.on("error", (e) => log("socket failed:", e.message));
    server.listen(sockPath, () => { chmodSync(sockPath, 0o600); listening = true; maybeTab(); });
  } catch (e) { log("view setup failed:", e.message); }
}
const herdr = (...a) => new Promise((res) => execFile("herdr", a, { env, timeout: 15000 }, (err, so) => {
  if (err) { log("herdr", a.slice(0, 2).join(" "), "failed:", err.message); return res(null); }
  try { res(so.trim() ? JSON.parse(so).result : {}); /* `pane run` prints nothing */ } catch { log("herdr gave non-JSON:", so.slice(0, 200)); res(null); }
}));
const q = (s) => `'${s.replaceAll("'", "'\\''")}'`;
async function openTab() {
  const label = `OpenLive · ${new Date().toTimeString().slice(0, 5)}`;
  const ws = (await herdr("workspace", "list"))?.workspaces?.find((w) => w.label === "OpenLive");
  let pane;
  if (ws) pane = (await herdr("tab", "create", "--workspace", ws.workspace_id, "--cwd", cwd, "--label", label, "--no-focus"))?.root_pane?.pane_id;
  else { // a new workspace already has one tab: use it instead of leaving an empty one beside ours
    const r = await herdr("workspace", "create", "--label", "OpenLive", "--cwd", cwd, "--no-focus");
    pane = r?.root_pane?.pane_id;
    if (r?.tab?.tab_id) await herdr("tab", "rename", r.tab.tab_id, label);
  }
  if (pane) await herdr("pane", "run", pane, `${q(process.execPath)} ${q(VIEW)} ${q(sockPath)}`);
}

// ── plumbing: line framing that keeps the original bytes ──
const parse = (line) => { try { const m = JSON.parse(line.toString("utf8")); return m && typeof m === "object" ? m : null; } catch { return null; } };
function lines(stream, onLine, onEnd) {
  let buf = Buffer.alloc(0);
  stream.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    let i;
    while ((i = buf.indexOf(10)) >= 0) { const l = buf.subarray(0, i + 1); buf = buf.subarray(i + 1); try { onLine(l); } catch (e) { log("relay error:", e.stack); (onLine === fromOpenLive ? adapter.stdin : process.stdout).write(l); } }
  });
  stream.on("end", () => { if (buf.length) (onLine === fromOpenLive ? adapter.stdin : process.stdout).write(buf); onEnd(); });
}
lines(process.stdin, fromOpenLive, () => adapter.stdin.end());
lines(adapter.stdout, fromAdapter, () => {});
adapter.stdin.on("error", () => {});
process.stdout.on("error", () => {});
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => adapter.kill(s));
adapter.on("close", (code, signal) => {
  log("adapter exited", code, signal);
  for (const c of clients) c.end(); // the view's cue to become `claude --resume`
  server?.close();
  try { if (sockPath) unlinkSync(sockPath); } catch {}
  process.stdin.destroy();
  process.exitCode = code ?? 1;
  setTimeout(() => process.exit(process.exitCode), 2000).unref();
});
