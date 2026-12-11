// map.ts — the one reader of a Wayfinder effort (map.md and issues/*.md). The page and the CLI both
// call it, so they can never disagree. The tickets are the source of truth; nothing here writes them.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { Eta, Fog, MapView, Range, Segment, Ticket, TurnEvent, Who } from "../template/contract.ts";

const MIN = 60_000;

export const pad = (n: string): string => n.padStart(2, "0");
/** The lines above the first `## `, where a ticket keeps its fields. */
const header = (src: string): string => src.split(/^## /mu)[0] ?? "";
const field = (src: string, name: string): string =>
  (new RegExp(`^${name}:[ \\t]*(.*)$`, "mu").exec(header(src))?.[1] ?? "").trim();
const section = (src: string, name: string): string =>
  (src.split(/^## /mu).find((s) => s.startsWith(`${name}\n`)) ?? "").slice(name.length).replaceAll(/<!--.*?-->/gsu, "").trim();
const bullets = (text: string): string[] =>
  text.split("\n").filter((l) => /^[-*] /u.test(l)).map((l) => plain(l.slice(2)));

/** Markdown a one-line label should not show. */
const plain = (s: string): string => s.replaceAll(/\[([^\]]+)\]\([^)]+\)/gu, "$1").replaceAll(/\*\*|`/gu, "").trim();

/** `2026-11-25T01:50:00Z agent "Draft schema"; 2026-11-25T02:12:00Z you` */
export function parseTimeline(line: string): TurnEvent[] {
  return line.split(";").flatMap((part): TurnEvent[] => {
    const m = /^\s*(\S+)\s+(you|agent|idle|done)(?:\s+"([^"]*)")?\s*$/u.exec(part);
    if (!m?.[1] || Number.isNaN(Date.parse(m[1]))) return [];
    const e: TurnEvent = { at: m[1], turn: m[2] as TurnEvent["turn"] };
    if (m[3]) e.label = m[3];
    return [e];
  });
}

export function parseSize(text: string): Range | undefined {
  const m = /^(\d+)(?:\s*-\s*(\d+))?\s*(m|h)$/u.exec(text);
  if (!m) return undefined;
  const k = m[3] === "h" ? 60 : 1;
  const a = Number(m[1]) * k;
  const b = m[2] ? Number(m[2]) * k : a;
  return { lo: Math.min(a, b), hi: Math.max(a, b) };
}

/** Turns become spans; only a ticket still claimed runs up to now. */
export function segmentsOf(events: TurnEvent[], now: number, open: boolean): Segment[] {
  const sorted = events.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return sorted.flatMap((e, i): Segment[] => {
    if (e.turn === "idle" || e.turn === "done") return [];
    const start = Date.parse(e.at);
    const next = sorted[i + 1];
    const end = next ? Date.parse(next.at) : open ? Math.max(now, start) : start;
    const s: Segment = { start, end, who: e.turn };
    if (e.label) s.label = e.label;
    return [s];
  });
}

const minutes = (t: Ticket): number => t.segments.reduce((sum, s) => sum + (s.end - s.start), 0) / MIN;

/** Who a ticket needs, from its type (wayfinder's ticket types). */
function needs(type: string, src: string): Who {
  if (type === "grilling" || type === "prototype") return "you";
  // A quoted banner shared by every ticket says nothing about this one.
  if (type === "task") return /^(?!>).*\bHITL\b/mu.test(src) ? "you" : "agent";
  return "agent";
}

/** What is left of one open ticket: its Size, else the spread of finished tickets of its type. */
function price(t: Ticket, all: Ticket[]): void {
  const past = all.filter((o) => o.state === "done" && o.type === t.type).map(minutes).filter((m) => m >= 1);
  const est = t.size ?? (past.length >= 2 ? { lo: Math.min(...past), hi: Math.max(...past) } : undefined);
  if (!est) {
    t.unsized = `no size, and fewer than 2 timed ${t.type} tickets to go by`;
    return;
  }
  const spent = minutes(t);
  if (spent > est.hi) {
    t.unsized = `${Math.round(spent)} min so far, past ${t.size ? "its" : `the longest timed ${t.type} ticket's`} ${Math.round(est.hi)} min`;
    return;
  }
  t.left = { lo: Math.max(0, est.lo - spent), hi: est.hi - spent };
}

/** The longest chain of open tickets. Unsized ones count as zero, and `complete` says so. */
function longest(tickets: Ticket[], end: "lo" | "hi"): number {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const memo = new Map<string, number>();
  const walk = (id: string, path_: string[]): number => {
    const t = byId.get(id);
    if (!t || t.state === "done" || path_.includes(id)) return 0;
    const known = memo.get(id);
    if (known !== undefined) return known;
    const v = (t.left?.[end] ?? 0) + Math.max(0, ...t.dep.map((d) => walk(d, [...path_, id])));
    memo.set(id, v);
    return v;
  };
  return Math.max(0, ...tickets.map((t) => walk(t.id, [])));
}

function etaOf(tickets: Ticket[], fog: Fog[], decisionsOnly: boolean): Eta {
  const open = tickets.filter((t) => t.state !== "done");
  const why = open.filter((t) => t.unsized).map((t) => `${t.name}: ${t.unsized}`);
  if (!decisionsOnly && !tickets.some((t) => t.type === "build")) why.push("The build has no tickets yet");
  if (fog.length > 0) why.push(`${fog.length} thing${fog.length > 1 ? "s" : ""} not figured out yet may add work`);
  return {
    done: tickets.length - open.length,
    running: open.filter((t) => t.state === "now").length,
    yours: open.filter((t) => t.who === "you").length,
    agents: open.filter((t) => t.who === "agent").length,
    fog: fog.length,
    chain: { lo: longest(tickets, "lo"), hi: longest(tickets, "hi") },
    complete: why.length === 0,
    why,
  };
}

/** Ids that sit on a blocking loop: nothing on it can ever become ready. */
function looped(tickets: Ticket[]): Ticket[] {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  return tickets.filter((t) => {
    const seen = new Set<string>();
    const queue = [...t.dep];
    for (let id = queue.pop(); id; id = queue.pop()) {
      if (id === t.id) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(byId.get(id)?.dep ?? []));
    }
    return false;
  });
}

/** `extra`: turns known from outside the tickets (recovered from a transcript, seen by the page),
 *  by ticket id. A ticket's own Timeline line wins. */
export function readMap(effort: string, extra: Record<string, TurnEvent[]> = {}, now = Date.now()): MapView {
  const map = readFileSync(path.join(effort, "map.md"), "utf8");
  const dir = path.join(effort, "issues");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+.*\.md$/u.test(f)).toSorted() : [];
  const problems: string[] = [];

  const tickets = files.map((file): Ticket => {
    const src = readFileSync(path.join(dir, file), "utf8");
    const id = pad(/^\d+/u.exec(file)?.[0] ?? "");
    const title = plain(/^# (.+)$/mu.exec(src)?.[1] ?? file).replace(/^\d+\s*[—–:.-]\s*/u, "");
    const status = field(src, "Status").toLowerCase();
    const type = field(src, "Type").toLowerCase() || "task";
    const own = parseTimeline(field(src, "Timeline"));
    const events = own.length > 0 ? own : (extra[id] ?? []);
    const segments = segmentsOf(events, now, status === "claimed");
    const t: Ticket = {
      id,
      file: `issues/${file}`,
      name: title.split(":")[0]?.trim() ?? title,
      title,
      type,
      state: status === "resolved" ? "done" : status === "claimed" ? "now" : "blocked",
      who: (status === "claimed" ? segments.at(-1)?.who : undefined) ?? needs(type, src),
      dep: [...field(src, "Blocked by").matchAll(/\d+/gu)].map((m) => pad(m[0])),
      segments,
      body: src.slice(header(src).length).trim(),
    };
    const done = events.findLast((e) => e.turn === "done");
    if (done && t.state === "done") t.finished = Date.parse(done.at);
    const size = parseSize(field(src, "Size"));
    if (size) t.size = size;
    return t;
  });

  const byId = new Map(tickets.map((t) => [t.id, t]));
  for (const t of tickets) {
    for (const d of t.dep) if (!byId.has(d)) problems.push(`${t.name} is blocked by ${d}, which does not exist`);
    // A missing blocker can never resolve, so it blocks, as wayfinder's rule says.
    if (t.state === "blocked" && t.dep.every((d) => byId.get(d)?.state === "done")) t.state = "ready";
  }
  const loop = looped(tickets);
  if (loop.length > 0) problems.push(`These block each other in a loop: ${loop.map((t) => t.name).join(", ")}`);
  for (const t of tickets) if (t.state !== "done") price(t, tickets);

  const fog = bullets(section(map, "Not yet specified")).map((text): Fog => {
    const clause = /(?:hangs? on|belongs in)\s+(.*)$/iu.exec(text)?.[1]?.toLowerCase() ?? "";
    return { text, after: tickets.filter((t) => clause.includes(t.name.toLowerCase())).map((t) => ({ name: t.name, done: t.state === "done" })) };
  });
  return {
    title: (/^# (.+)$/mu.exec(map)?.[1] ?? path.basename(effort)).trim(),
    destination: plain(section(map, "Destination")),
    effort,
    now,
    tickets,
    fog,
    outOfScope: bullets(section(map, "Out of scope")),
    problems,
    eta: etaOf(tickets, fog, /^Ends at:\s*decisions\b/imu.test(header(map))),
  };
}

type Turns = Record<string, TurnEvent[]>;
const readTurns = (file: string): Turns => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Turns) : {});

/** Turns for tickets with no Timeline line: rebuilt from a transcript (recovered.json, the agent's)
 *  and the status changes the page saw (observed.json, its api.ts's). */
export function extraTurns(page: string): Turns {
  const out = readTurns(path.join(page, "recovered.json"));
  for (const [id, seen] of Object.entries(readTurns(path.join(page, ".viz-data", "observed.json"))))
    // A recovered ticket that was still open already has its start.
    out[id] = out[id] ? [...out[id], ...seen.filter((e) => e.turn === "done" || e.turn === "idle")] : seen;
  return out;
}

/** A text file inside the effort, or null: links out of it, missing files and big ones are refused. */
export function readLinked(effort: string, rel: string): string | null {
  const full = path.resolve(effort, rel);
  if (!existsSync(full)) return null;
  const real = realpathSync(full);
  const inside = real.startsWith(realpathSync(effort) + path.sep);
  const stat = statSync(real);
  return inside && stat.isFile() && stat.size < 1_000_000 ? readFileSync(real, "utf8") : null;
}
