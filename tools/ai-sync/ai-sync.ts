// ai-sync.ts — keeps the Mac and the home PC in step through the Forgejo hub on the NAS.
// Both machines run this every 30 minutes (launchd on the Mac, the "ai-setup sync" task on the PC).
// Per repo, on its main branch only: stash uncommitted edits, fetch the hub, rebase local commits
// onto it, push, reapply the edits. Nothing is ever reset away: a conflict backs out and is logged,
// and the next run tries again. Why: docs/adr/2026-12-01-sync-both-machines-through-a-nas-hub.md.
// Which hub, repos and links: ~/.agents/ai-sync.json (see README.md); nothing machine-specific lives here.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** ~/.agents/ai-sync.json. repos: home-relative path → the one branch that syncs (others are never touched).
 * links: home-relative link → home-relative target, made when missing (machine-local files kept in a private repo). */
export type Config = { hub: string; repos: Record<string, string>; links?: Record<string, string> };
export function loadConfig(file: string): Config {
	if (!fs.existsSync(file)) throw new Error(`no ${file}: link it to your private config (see the ai-sync skill)`);
	const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Config;
	if (typeof c.hub !== 'string' || !c.repos || typeof c.repos !== 'object') throw new Error(`${file}: needs "hub" and "repos"`);
	return c;
}
/** Makes each missing link; never replaces anything already there. */
export function ensureLinks(home: string, links: Record<string, string>, log: Log) {
	for (const [link, target] of Object.entries(links)) {
		const at = path.join(home, link);
		if (fs.lstatSync(at, { throwIfNoEntry: false })) continue;
		fs.mkdirSync(path.dirname(at), { recursive: true });
		fs.symlinkSync(path.join(home, target), at);
		log(`linked ${link} -> ${target}`);
	}
}

type Log = (line: string) => void;
export type Outcome = 'in step' | 'pulled' | 'pushed' | 'pulled and pushed' | 'skipped' | 'conflict';

function git(dir: string, ...args: string[]) {
	const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
	return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
const must = (dir: string, ...args: string[]) => {
	const r = git(dir, ...args);
	if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.err || r.out}`);
	return r.out;
};

/** Syncs one repo's `branch` with `remote`. Never discards a commit or an edit. */
export function syncRepo(dir: string, branch: string, log: Log, remote = 'hub'): Outcome {
	const name = path.basename(dir);
	const current = git(dir, 'branch', '--show-current').out;
	if (current !== branch) return skip(`${name}: on "${current || 'detached HEAD'}", not ${branch}; left alone`);
	const gitDir = must(dir, 'rev-parse', '--absolute-git-dir');
	if (['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD'].some((f) => fs.existsSync(path.join(gitDir, f))))
		return skip(`${name}: a rebase, merge or cherry-pick is in progress; left alone`);
	const fetched = git(dir, 'fetch', '--quiet', remote, branch);
	if (!fetched.ok) return skip(`${name}: can't reach ${remote} (${fetched.err.split('\n')[0]}); left alone`);
	const theirs = must(dir, 'rev-parse', 'FETCH_HEAD');
	const before = must(dir, 'rev-parse', 'HEAD');

	// Tracked edits only: untracked files are never touched by a rebase anyway.
	const dirty = git(dir, 'status', '--porcelain', '--untracked-files=no').out !== '';
	if (dirty) must(dir, 'stash', 'push', '--quiet', '-m', 'ai-sync: edits set aside during sync');

	let outcome: Outcome = 'in step';
	if (git(dir, 'merge-base', '--is-ancestor', theirs, 'HEAD').ok) {
		if (theirs !== before) outcome = 'pushed';
	} else if (git(dir, 'merge-base', '--is-ancestor', 'HEAD', theirs).ok) {
		must(dir, 'merge', '--ff-only', '--quiet', theirs);
		outcome = 'pulled';
	} else if (git(dir, 'rebase', '--quiet', theirs).ok) {
		outcome = 'pulled and pushed';
	} else {
		git(dir, 'rebase', '--abort');
		restore(dir, dirty, name, log);
		log(`${name}: CONFLICT rebasing local commits onto ${remote}/${branch}; nothing changed here. Resolve with: git -C "${dir}" rebase ${remote}/${branch}`);
		return 'conflict';
	}

	if (outcome === 'pushed' || outcome === 'pulled and pushed') {
		const pushed = git(dir, 'push', '--quiet', remote, `HEAD:${branch}`);
		if (!pushed.ok) log(`${name}: push to ${remote} failed (${pushed.err.split('\n').pop()}); local commits kept, next run retries`);
	}
	restore(dir, dirty, name, log);
	const now = must(dir, 'rev-parse', '--short', 'HEAD');
	if (outcome === 'pushed') log(`${name}: pushed ${now} to ${remote}`);
	else if (outcome !== 'in step') log(`${name}: ${outcome} (${before.slice(0, 7)} → ${now})`);
	return outcome;

	function skip(line: string): Outcome {
		log(line);
		return 'skipped';
	}
}

/** Reapplies stashed edits. On a conflict the tree goes back to HEAD and the edits stay in the stash. */
function restore(dir: string, dirty: boolean, name: string, log: Log) {
	if (!dirty) return;
	if (git(dir, 'stash', 'apply', '--quiet').ok) {
		must(dir, 'stash', 'drop', '--quiet');
		return;
	}
	// The tree was clean before the apply, so --merge only undoes the half-applied stash.
	must(dir, 'reset', '--merge');
	log(`${name}: your uncommitted edits conflict with what came in; they're safe in stash@{0} ("ai-sync: edits set aside during sync"). Reapply with: git -C "${dir}" stash pop`);
}

/** The commands that relink ai-setup after a pull moved it, in its folder. Both machines need them: each skill is
 * its own link, so a new skill reaches the other machine's checkout but isn't seen until install.ts runs there.
 * The PC keeps the bun the old PowerShell sync used; the Mac uses the node running this script (Homebrew's). */
export function reinstallSteps(platform: string, home: string, externals: boolean): [string, string[]][] {
	const flags = externals ? ['--externals'] : [];
	if (platform !== 'win32') return [[process.execPath, ['install.ts', ...flags]]];
	const bun = path.join(home, '.bun', 'bin', 'bun.exe');
	return [[bun, ['install', '--production']], [bun, ['install.ts', ...flags]]]; // install.ts needs only the runtime deps; bun can't resolve the file: dev dep r2-test-kit here
}

const AI_SETUP = path.resolve(import.meta.dirname, '../..'); // this script lives in ai-setup/tools/ai-sync
function reinstall(home: string, externals: boolean, log: Log) {
	const cwd = AI_SETUP;
	log('ai-setup moved: re-running install.ts');
	for (const [cmd, args] of reinstallSteps(process.platform, home, externals)) execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

/** Windows-only upkeep the old PowerShell sync did; the Mac needs none of it. */
function pcUpkeep(home: string) {
	// Hooks run in Git Bash, where `python3` is the Microsoft Store stub. ~/bin is first on its PATH.
	const shim = path.join(home, 'bin', 'python3');
	if (!fs.existsSync(shim)) {
		fs.mkdirSync(path.dirname(shim), { recursive: true });
		fs.writeFileSync(shim, '#!/bin/sh\nexec /c/Python312/python "$@"\n');
	}
	// settings.json's herdr hook runs herdr-agent-state.sh; herdr on Windows generates a .ps1.
	const herdr = path.join(home, '.claude', 'hooks', 'herdr-agent-state');
	if (fs.existsSync(`${herdr}.ps1`) && !fs.existsSync(`${herdr}.sh`))
		fs.writeFileSync(`${herdr}.sh`, `exec powershell -NoProfile -ExecutionPolicy Bypass -File "${herdr.replaceAll('\\', '/')}.ps1" "$@"\n`);
}

function main() {
	const home = os.homedir();
	const logFile = path.join(home, '.agents', 'state', 'ai-sync.log');
	fs.mkdirSync(path.dirname(logFile), { recursive: true });
	const log: Log = (line) => {
		const stamped = `${new Date().toISOString()} ${line}`;
		console.log(stamped);
		fs.appendFileSync(logFile, stamped + '\n');
	};
	const config = loadConfig(path.join(home, '.agents', 'ai-sync.json'));
	let aiSetupMoved = false;
	let externalsMoved = false;
	const tally: Record<string, number> = {};
	for (const [rel, branch] of Object.entries(config.repos)) {
		const dir = path.join(home, rel);
		if (!fs.existsSync(path.join(dir, '.git'))) {
			execFileSync('git', ['clone', '-c', 'core.symlinks=true', '--branch', branch, '--origin', 'hub', `${config.hub}/${path.basename(rel)}.git`, dir], { stdio: 'inherit' });
			log(`${path.basename(rel)}: cloned from the hub`);
			if (rel.endsWith('/ai-setup')) aiSetupMoved = externalsMoved = true;
			continue;
		}
		const before = git(dir, 'rev-parse', 'HEAD').out;
		let outcome = 'error';
		try {
			outcome = syncRepo(dir, branch, log);
		} catch (e) {
			log(`${path.basename(rel)}: ERROR ${(e as Error).message}`);
		}
		tally[outcome] = (tally[outcome] ?? 0) + 1;
		if (rel.endsWith('/ai-setup') && git(dir, 'rev-parse', 'HEAD').out !== before) {
			aiSetupMoved = true;
			externalsMoved = git(dir, 'diff', '--name-only', before, 'HEAD', '--', 'external-skills.json').out !== '';
		}
	}
	// One line per run, so a quiet run still shows it happened.
	log(`run on ${os.hostname()}: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ')}`);
	ensureLinks(home, config.links ?? {}, log);
	if (process.platform === 'win32') pcUpkeep(home);
	const force = process.argv.includes('--force');
	if (aiSetupMoved || force) reinstall(home, externalsMoved || force, log);
}

if (import.meta.filename === process.argv[1] || process.argv[1]?.endsWith('ai-sync.ts')) main();
