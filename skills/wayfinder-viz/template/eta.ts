// eta.ts — the ETA in words, shared by the page and `wayfinder.ts eta`.
import type { MapView, Range } from "./contract.ts";

export const dur = (min: number): string => {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
export const range = (r: Range): string =>
  r.lo < 1
    ? `up to ${dur(r.hi)}`
    : Math.round(r.lo) === Math.round(r.hi)
      ? dur(r.lo)
      : `${dur(r.lo)} to ${dur(r.hi)}`;

/** Clock time, with the day when it isn't today. */
export const clock = (ms: number, now: number): string => {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString()
    ? time
    : `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`;
};

export const finish = ({ eta, now }: MapView): string => {
  const at = (m: number): string => clock(now + m * 60_000, now);
  if (eta.complete)
    return eta.chain.hi === 0
      ? "Done"
      : `${at(eta.chain.lo)} to ${at(eta.chain.hi)}, if every question is answered as it comes`;
  return eta.chain.hi > 0 ? `Unknown; not before ${at(eta.chain.lo)}` : "Unknown";
};

export const etaLines = (v: MapView): string[] => [
  `${v.title}: ${v.eta.done} of ${v.tickets.length} known tickets done, ${v.eta.running} running, ${v.eta.yours} need you, ${v.eta.agents} with agents, ${v.eta.fog} fog`,
  ...v.tickets
    .filter((t) => t.state === "now")
    .map(
      (t) =>
        `  now: ${t.name} (${t.who === "you" ? "your turn" : "agent's turn"}${t.segments.at(-1)?.label ? `: ${t.segments.at(-1)?.label}` : ""}), left: ${t.left ? range(t.left) : `unknown (${t.unsized})`}`,
    ),
  `Finish: ${finish(v)}`,
  ...v.eta.why.map((w) => `  because: ${w}`),
];
