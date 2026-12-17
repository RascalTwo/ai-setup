// A stand-in ACP adapter for the wrapper tests. Appends what it receives and finishes to $FAKE_LOG.
// A prompt whose text contains "slow" takes 400 ms; "perm" asks the client for permission first.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const note = (s) => appendFileSync(process.env.FAKE_LOG, s + "\n");
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const waiting = new Map();
const update = (u) => out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: u } });

createInterface({ input: process.stdin }).on("line", async (line) => {
  note("recv " + line);
  const m = JSON.parse(line);
  if (!m.method && waiting.has(m.id)) return waiting.get(m.id)(m);
  if (m.method === "initialize") // odd spacing on purpose: a relay that re-serialises would change these bytes
    return process.stdout.write(`{"jsonrpc":"2.0",  "id":${JSON.stringify(m.id)},"result":{"protocolVersion":1}}\n`);
  if (m.method === "session/new")
    return out({ jsonrpc: "2.0", id: m.id, result: { sessionId: "s1", configOptions: [{ id: "model", category: "model", currentValue: "haiku" }, { id: "effort", category: "thought_level", currentValue: "low" }] } });
  if (m.method === "x/env") return out({ jsonrpc: "2.0", id: m.id, result: { exe: process.env.CLAUDE_CODE_EXECUTABLE, path: process.env.PATH } });
  if (m.method === "x/garbage") return process.stdout.write("not json at all\n");
  if (m.method !== "session/prompt") return;
  const text = m.params.prompt[0].text;
  if (text.includes("perm")) {
    const answer = new Promise((r) => waiting.set(900, r));
    out({ jsonrpc: "2.0", id: 900, method: "session/request_permission", params: { sessionId: "s1", toolCall: { title: "Run ls" }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] } });
    note("permission answered " + JSON.stringify((await answer).result));
  }
  if (text.includes("slow")) await new Promise((r) => setTimeout(r, 400));
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "reply to " + text } });
  update({ sessionUpdate: "usage_update", used: 500, size: 1000, _meta: { "_claude/model": "claude-haiku-5-5" } });
  note("done " + m.id);
  out({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
});
