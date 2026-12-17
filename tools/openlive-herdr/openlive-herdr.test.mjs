// Run: node --test tools/openlive-herdr/openlive-herdr.test.mjs
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import { displayName, rateLimits, statusPayload } from "./view.mjs";

const test = (name, fn) => nodeTest(name, { timeout: 15000 }, fn); // a misbehaving wrapper fails a test instead of hanging the gate
const FIX = join(import.meta.dirname, "fixtures");
const WRAPPER = join(import.meta.dirname, "wrapper.mjs");
const until = async (f, what) => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } assert.fail("timed out waiting for " + what); };

// Starts the wrapper the way OpenLive would: ACP over stdio, against the fake adapter and fake herdr.
function start({ herdr = true, hasWs = false } = {}) {
  const dir = mkdtempSync("/tmp/olh-"); // short: a Unix socket path holds ~100 bytes
  const files = { adapter: join(dir, "adapter.log"), herdr: join(dir, "herdr.log") };
  writeFileSync(files.adapter, ""); writeFileSync(files.herdr, "");
  const env = {
    PATH: `${herdr ? FIX + ":" : ""}${dirname(process.execPath)}:/usr/bin:/bin`, HOME: process.env.HOME,
    SHELL: join(FIX, "shell"), FAKE_CLAUDE: process.execPath, // any file that exists
    OPENLIVE_HERDR_STATE: dir, OPENLIVE_HERDR_ADAPTER: `${process.execPath} ${join(FIX, "fake-adapter.mjs")}`,
    FAKE_LOG: files.adapter, HERDR_LOG: files.herdr, ...(hasWs && { HERDR_HAS_WS: "1" }),
  };
  const p = spawn(process.execPath, [WRAPPER], { env, stdio: ["pipe", "pipe", "pipe"] });
  const stdout = [];
  p.stdout.on("data", (d) => stdout.push(d));
  const t = {
    dir, files, p,
    out: () => Buffer.concat(stdout).toString("utf8"),
    raw: () => Buffer.concat(stdout),
    send: (line) => p.stdin.write(line.endsWith("\n") ? line : line + "\n"),
    rpc: (id, method, params = {}) => t.send(JSON.stringify({ jsonrpc: "2.0", id, method, params })),
    adapterLog: () => readFileSync(files.adapter, "utf8").split("\n").filter(Boolean),
    herdrLog: () => readFileSync(files.herdr, "utf8").split("\n").filter(Boolean),
    // plays the herdr view: connects to the session's socket and collects its events
    async view() {
      const sock = join(dir, "run/s1.sock");
      await until(() => existsSync(sock), "the session socket");
      const events = [], c = net.connect(sock); let buf = "";
      c.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { events.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
      return { events, c, say: (m) => c.write(JSON.stringify(m) + "\n") };
    },
    async session() { t.rpc(1, "initialize"); t.rpc(2, "session/new", { cwd: "/tmp", mcpServers: [] }); await until(() => t.out().includes('"s1"'), "session/new"); },
    async end() { p.stdin.end(); await new Promise((r) => p.on("close", r)); },
  };
  return t;
}

test("relays every line byte for byte, both ways, including ones that are not JSON", async () => {
  const w = start({ herdr: false });
  const sent = [`{"jsonrpc":"2.0",  "id":1,"method":"initialize","params":{"a":"é"}}`, `{"jsonrpc":"2.0","id":3,"method":"x/garbage"}`];
  for (const l of sent) w.send(l);
  await until(() => w.out().includes("not json at all"), "the adapter's replies");
  await w.end();
  assert.equal(w.out(), `{"jsonrpc":"2.0",  "id":1,"result":{"protocolVersion":1}}\nnot json at all\n`);
  assert.deepEqual(w.adapterLog(), sent.map((l) => "recv " + l));
});

test("the adapter gets the real claude and the login shell's PATH", async () => {
  const w = start({ herdr: false });
  w.rpc(7, "x/env");
  await until(() => w.out().includes('"exe"'), "x/env reply");
  const r = JSON.parse(w.out().split("\n")[0]).result;
  assert.equal(r.exe, process.execPath);
  assert.ok(r.path.startsWith("/fake/login/bin:"), r.path);
  await w.end();
});

test("a typed prompt runs on the same adapter session and its response never reaches OpenLive", async () => {
  const w = start();
  await w.session();
  const v = await w.view();
  v.say({ t: "prompt", text: "hello there" });
  await until(() => v.events.some((e) => e.t === "turn_end"), "the injected turn to end");
  assert.ok(w.adapterLog().some((l) => l.includes('"id":"olh-1"') && l.includes('"sessionId":"s1"') && l.includes("hello there")));
  assert.ok(!w.out().includes("olh-"), "an injected id leaked to OpenLive");
  assert.ok(v.events.some((e) => e.t === "turn" && e.from === "typed" && e.text === "hello there"));
  assert.ok(v.events.some((e) => e.t === "update" && e.update.content.text === "reply to hello there"));
  assert.ok(v.events.some((e) => e.t === "state" && e.model === "claude-haiku-5-5" && e.effort === "low" && e.used === 500 && e.size === 1000));
  v.c.destroy(); await w.end();
});

test("OpenLive's prompt waits while an injected turn runs, then goes through", async () => {
  const w = start();
  await w.session();
  const v = await w.view();
  v.say({ t: "prompt", text: "slow one" });
  await until(() => w.adapterLog().some((l) => l.includes("olh-1")), "the injected prompt to reach the adapter");
  w.rpc(5, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "from openlive" }] });
  await until(() => w.out().includes('"id":5'), "OpenLive's prompt to be answered");
  const order = w.adapterLog().filter((l) => /recv .*"session\/prompt"|^done/.test(l)).map((l) => (l.startsWith("done") ? l : l.includes("olh-1") ? "recv olh-1" : "recv 5"));
  assert.deepEqual(order, ["recv olh-1", "done olh-1", "recv 5", "done 5"]);
  assert.ok(v.events.some((e) => e.t === "turn" && e.from === "openlive" && e.text === "from openlive"));
  v.c.destroy(); await w.end();
});

test("a typed prompt waits for OpenLive's turn in flight", async () => {
  const w = start();
  await w.session();
  const v = await w.view();
  w.rpc(5, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "slow openlive" }] });
  await until(() => w.adapterLog().some((l) => l.includes("slow openlive")), "OpenLive's prompt to reach the adapter");
  v.say({ t: "prompt", text: "typed" });
  await until(() => v.events.some((e) => e.t === "turn_end" && e.from === "typed"), "the typed turn");
  const order = w.adapterLog().filter((l) => /^done/.test(l));
  assert.deepEqual(order, ["done 5", "done olh-1"]);
  v.c.destroy(); await w.end();
});

test("a permission request during an injected turn goes to the view, not OpenLive", async () => {
  const w = start();
  await w.session();
  const v = await w.view();
  v.say({ t: "prompt", text: "perm please" });
  const ask = await until(() => v.events.find((e) => e.t === "permission"), "the permission question");
  assert.equal(ask.toolCall.title, "Run ls");
  assert.ok(!w.out().includes("request_permission"));
  v.say({ t: "permission", id: ask.id, optionId: "allow" });
  await until(() => v.events.some((e) => e.t === "turn_end"), "the turn to end");
  assert.ok(w.adapterLog().includes('permission answered {"outcome":{"outcome":"selected","optionId":"allow"}}'));
  v.c.destroy(); await w.end();
});

test("herdr: one workspace lookup, tab and pane run per session, in an existing OpenLive workspace", async () => {
  const w = start({ hasWs: true });
  await w.session();
  w.rpc(3, "session/new", { cwd: "/tmp", mcpServers: [] }); // a second session in the same wrapper adds nothing
  w.rpc(5, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] });
  await until(() => w.herdrLog().some((l) => l.startsWith("pane run")), "pane run");
  await w.end();
  const log = w.herdrLog();
  assert.equal(log.length, 3, log.join("\n"));
  assert.equal(log[0], "workspace list");
  assert.match(log[1], /^tab create --workspace w9 --cwd \/tmp --label OpenLive · \d\d:\d\d --no-focus$/);
  assert.match(log[2], new RegExp(`^pane run w9:p3 '.*node' '.*view\\.mjs' '${w.dir}/run/s1\\.sock'$`));
});

test("herdr: with no OpenLive workspace yet, creates it and names its first tab", async () => {
  const w = start();
  await w.session();
  w.rpc(5, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] });
  await until(() => w.herdrLog().some((l) => l.startsWith("pane run")), "pane run");
  await w.end();
  const log = w.herdrLog();
  assert.match(log[1], /^workspace create --label OpenLive --cwd \/tmp --no-focus$/);
  assert.match(log[2], /^tab rename w9:t1 OpenLive · \d\d:\d\d$/);
  assert.match(log[3], /^pane run w9:p1 /);
});

test("herdr: a session that never gets a turn opens no tab (OpenLive's warm-up sessions)", async () => {
  const w = start();
  await w.session();
  const v = await w.view(); // the socket is up, so only the missing turn holds the tab back
  v.c.destroy(); await w.end();
  assert.deepEqual(w.herdrLog(), []);
});

test("the relay keeps working when herdr is missing", async () => {
  const w = start({ herdr: false });
  await w.session();
  const v = await w.view();
  w.rpc(5, "session/prompt", { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] });
  await until(() => w.out().includes('"id":5'), "the prompt's answer");
  assert.match(w.out(), /"stopReason":"end_turn"/);
  v.c.destroy(); await w.end();
  assert.match(readFileSync(join(w.dir, "logs/wrapper.log"), "utf8"), /herdr workspace list failed/);
});

test("the view's socket closes when the adapter exits, so the view can resume the session", async () => {
  const w = start({ herdr: false });
  await w.session();
  const v = await w.view();
  const closed = new Promise((r) => v.c.on("close", r));
  await w.end();
  await closed;
  assert.ok(!existsSync(join(w.dir, "run/s1.sock")));
});

test("the status payload is built from ACP data, and rate limits from the newest ai-tidemark line", () => {
  assert.equal(displayName("claude-haiku-5-5"), "Haiku 5.5");
  assert.equal(displayName("haiku"), "Haiku");
  const rates = rateLimits(`{"usage":{"seven_day":{"utilization":10,"resets_at":"2026-12-19T06:00:00+00:00"}}}\n{"t":"x","usage":{"five_hour":null,"seven_day":{"utilization":28,"resets_at":"2026-12-19T06:00:00.495919+00:00"}}}\n`);
  assert.deepEqual(rates, { seven_day: { used_percentage: 28, resets_at: 1797660000 } });
  const p = statusPayload({ sessionId: "abc", cwd: "/a/b.c", model: "claude-haiku-5-5", effort: "low", used: 500, size: 1000, rates, version: "2.1.347" });
  assert.match(p.transcript_path, /\.claude\/projects\/-a-b-c\/abc\.jsonl$/);
  assert.deepEqual([p.model.display_name, p.effort.level, p.context_window.used_percentage, p.version], ["Haiku 5.5", "low", 50, "2.1.347"]);
  assert.deepEqual(rateLimits("garbage"), {}); // unreadable history gives {} and never throws
});
