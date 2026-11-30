// contract.ts — the shapes the map page, its api.ts and the skill's lib/map.ts share.

export type Who = "you" | "agent";
export type State = "done" | "now" | "ready" | "blocked";

/** One entry of a ticket's `Timeline:` line: whose turn began, or that it paused or finished. */
export interface TurnEvent {
  at: string;
  turn: Who | "idle" | "done";
  label?: string;
}
export interface Segment {
  start: number;
  end: number;
  who: Who;
  label?: string;
}
/** Minutes, low to high. */
export interface Range {
  lo: number;
  hi: number;
}

export interface Ticket {
  id: string;
  /** Its file, relative to the effort. */
  file: string;
  /** The title up to its colon: what the human calls it. */
  name: string;
  title: string;
  type: string;
  state: State;
  /** Who it waits on now, or who it needs. */
  who: Who;
  dep: string[];
  segments: Segment[];
  /** When it was finished, if known. */
  finished?: number;
  size?: Range;
  /** What is left of it; absent when it can't be said, and `unsized` says why. */
  left?: Range;
  unsized?: string;
  body: string;
}

export interface Eta {
  done: number;
  running: number;
  yours: number;
  agents: number;
  fog: number;
  /** The longest chain still open, over the tickets that have a range. */
  chain: Range;
  /** True when nothing is missing from `chain`. */
  complete: boolean;
  /** Why a finish time can't be given, or is only a floor. */
  why: string[];
}

/** Something coming that can't be put as one clear question yet. */
export interface Fog {
  text: string;
  /** The tickets its text says it hangs on. */
  after: { name: string; done: boolean }[];
}

export interface MapView {
  title: string;
  destination: string;
  effort: string;
  now: number;
  tickets: Ticket[];
  fog: Fog[];
  outOfScope: string[];
  problems: string[];
  eta: Eta;
}

/** `wayfinder.json`, written by `wayfinder.ts open`. */
export interface PageConfig {
  skillDir: string;
  effort: string;
}

export interface Routes {
  "/map": { body: null; reply: MapView };
  /** A file in the effort that a ticket links to. */
  "/file": { body: null; query: { path: string }; reply: { text: string } };
}
