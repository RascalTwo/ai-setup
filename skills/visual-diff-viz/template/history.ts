// How the viewer names a capture. Every capture of a source is kept, and is one "item": the source and the run (the time the
// capture was started) it came from, written `source@run`. Pure: the viewer and the tests both use it.

export const keyOf = (source: string, run: string): string => `${source}@${run}`;

/** A key back into its source and run. A source's own name may hold an "@"; a run (an ISO time) never does. */
export function parseKey(key: string): { source: string; run: string } {
  const i = key.lastIndexOf("@");
  return i < 0 ? { source: key, run: "" } : { source: key.slice(0, i), run: key.slice(i + 1) };
}

/** A commit's parent in an exported copy is its own image, keyed `<commit's key>~p`: an internal copy, not a capture of its own. */
export const exportedParent = (key: string): string => `${key}~p`;
export const isExportedParent = (key: string): boolean => key.endsWith("~p");

/**
 * The captures History lists at a page and width: every real one, without the parent copies an export makes. Captures of
 * commits (`commitOf` gives their index) are in commit order, not capture order, so a commit recaptured later still sits
 * in its place; other captures keep their slots.
 */
export function historyKeys(keys: string[], here: (key: string) => boolean, commitOf?: (key: string) => number | undefined): string[] {
  const out = keys.filter((k) => here(k) && !isExportedParent(k));
  const slots = out.flatMap((k, i) => (commitOf?.(k) === undefined ? [] : [i]));
  const byCommit = slots.map((i) => out[i] ?? "").toSorted((x, y) => (commitOf?.(x) ?? 0) - (commitOf?.(y) ?? 0));
  slots.forEach((slot, j) => {
    out[slot] = byCommit[j] ?? "";
  });
  return out;
}

const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * A run's time as the viewer writes it: "4:30 PM" when it is today or on the same day as the runs it is listed with
 * (`neighbours`), else "Dec 3, 4:30 PM". Two in one minute get their seconds.
 */
export function timeLabel(run: string, neighbours: string[], now: Date = new Date(), locale?: string): string {
  const at = new Date(run);
  const minute = (iso: string): number => Math.floor(Date.parse(iso) / 60_000);
  // Two captures in the same minute (a recapture straight after another) are told apart by the second.
  const clash = neighbours.some((n) => n !== run && minute(n) === minute(run));
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", ...(clash ? { second: "2-digit" } : {}) });
  if (sameDay(at, now) || neighbours.every((n) => sameDay(new Date(n), at))) return time;
  return `${at.toLocaleDateString(locale, { month: "short", day: "numeric" })}, ${time}`;
}

/**
 * What a capture is called in the pickers and captions: just the source while it is the latest and the only one of that
 * source being shown, else "source · time". `shown` are the keys in play (ticked and the left and right of swipe and diff);
 * `latest` is each source's latest key here.
 */
export function displayName(key: string, shown: string[], latest: Record<string, string | undefined>, now: Date = new Date(), locale?: string): string {
  const { source, run } = parseKey(key);
  const mine = shown.filter((k) => parseKey(k).source === source);
  if (latest[source] === key && mine.filter((k) => k !== key).length === 0) return source;
  return `${source} · ${timeLabel(run, [...new Set([...mine, key])].map((k) => parseKey(k).run), now, locale)}`;
}
