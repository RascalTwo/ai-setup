// stamp.ts — add a turn to a ticket's one `Timeline:` line, creating it above the first heading.
export function stamp(src: string, turn: string, label: string, at = new Date()): string {
  const clean = label.replaceAll(";", ",").replaceAll(/["\n]/gu, "'");
  const entry = `${at.toISOString().replace(/\.\d+Z$/u, "Z")} ${turn}${clean ? ` "${clean}"` : ""}`;
  return setField(src, "Timeline", (old) => (old ? `${old}; ${entry}` : entry));
}

/** Set a header field in place, or add it under Status (else at the top). */
export function setField(src: string, name: string, next: (old: string) => string): string {
  const cut = src.search(/^## /mu);
  const head = cut === -1 ? src : src.slice(0, cut);
  const rest = cut === -1 ? "" : src.slice(cut);
  const line = new RegExp(`^${name}:[ \\t]*(.*)$`, "mu").exec(head);
  if (line) return head.replace(line[0], () => `${name}: ${next(line[1] ?? "")}`) + rest;
  const status = /^Status:.*\n/mu.exec(head);
  const add = `${name}: ${next("")}\n`;
  return (status ? head.replace(status[0], () => status[0] + add) : add + head) + rest;
}
