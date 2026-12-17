// Commit mode: a source can be a git range, captured commit by commit. The pure parts: reading the log, choosing which
// commits to capture, linking to a commit's code, and what a range must say.

/** A source made of a git range: each commit is checked out in a worktree of its own and captured with the app served from it. */
export type Range = {
  repo: string; // the repository
  base: string; // the commit the range starts after (captured too, as the baseline, unless `baseline` is false)
  head: string; // the last commit
  serve: string; // the command that serves the app from the worktree, e.g. "npx vite --port 5201"; the URLs of the source's pages must point at it
  cwd?: string; // where in the worktree it runs
  copy?: string[]; // untracked files the app needs, copied from the repo into each worktree (paths from the repo root)
  link?: string[]; // and ones linked instead (node_modules, a sibling service)
  worktree?: string; // where the worktree lives (default: beside compare.json)
  commitUrl?: string; // a link to a commit's code, with {sha} and {short}: a GitLab commit page, a review page
  only?: (string | number)[]; // capture just these: a commit message, or its place in the range counted from 1 (default: all)
  baseline?: boolean; // capture the base commit too, so the first commit has something to compare with (default true)
  exclude?: string[]; // leave these out, by SHA (or its first characters) or message, and number the rest without them (a commit the merge request doesn't have)
};

export type Commit = { index: number; sha: string; subject: string }; // index counts from 1 in the range; the baseline is 0

/** `git log --reverse --format=%H%x09%s base..head` into commits numbered from 1. */
export function parseLog(text: string): Commit[] {
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      const tab = l.indexOf("\t");
      return { index: i + 1, sha: l.slice(0, tab), subject: l.slice(tab + 1).trim() };
    });
}

/** The commits `only` names (all when it is empty), in range order. A name that matches nothing is an error. */
export function pick(commits: Commit[], only: (string | number)[] = []): Commit[] {
  if (only.length === 0) return commits;
  const out = new Set<Commit>();
  for (const o of only) {
    const hit = typeof o === "number" ? commits.find((c) => c.index === o) : commits.find((c) => c.subject === o.trim());
    if (!hit) throw new Error(`commit "${String(o)}" isn't in the range (${commits.length} commits)`);
    out.add(hit);
  }
  return commits.filter((c) => out.has(c));
}

/** Whether `exclude` names this commit, by its message or the start of its SHA. The base is never left out. */
export const isExcluded = (c: { index: number; sha: string; subject: string }, exclude: string[] = []): boolean =>
  c.index > 0 && exclude.some((e) => e.trim() === c.subject || (/^[\da-f]{4,40}$/iu.test(e.trim()) && c.sha.startsWith(e.trim().toLowerCase())));

/** A commit's number once the excluded ones (`gone`, by their numbers in the range) are left out: the merge request's order. */
export const renumber = (index: number, gone: number[]): number => index - new Set(gone.filter((g) => g > 0 && g < index)).size;

export { commitLink } from "../template/commits.ts";

/** Why a range can't be used, or null. */
export function rangeError(name: string, r: Range): string | null {
  for (const k of ["repo", "base", "head", "serve"] as const) if (!String(r[k] ?? "").trim()) return `range "${name}" needs a ${k}`;
  if (r.only?.some((o) => (typeof o === "number" ? !Number.isInteger(o) || o < 1 : !String(o).trim()))) return `range "${name}": "only" lists commit messages or numbers from 1`;
  if (r.exclude?.some((e) => typeof e !== "string" || !e.trim())) return `range "${name}": "exclude" lists commit SHAs or messages`;
  return null;
}
