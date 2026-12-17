// ai-sync.test.ts — the promises ai-sync makes, against real git repos: a bare hub and two clones
// standing in for the Mac and the PC. Run: node --test ai-sync.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureLinks, loadConfig, reinstallSteps, syncRepo } from './ai-sync.ts';

const B = 'private/trunk';
function sh(dir: string, ...args: string[]) {
	const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
	assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.trim();
}
function world() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sync-'));
	const hub = path.join(root, 'hub.git');
	spawnSync('git', ['init', '--quiet', '--bare', '-b', B, hub]);
	const seed = path.join(root, 'seed');
	spawnSync('git', ['init', '--quiet', '-b', B, seed]);
	for (const d of [seed]) { sh(d, 'config', 'user.email', 't@t'); sh(d, 'config', 'user.name', 't'); }
	fs.writeFileSync(path.join(seed, 'a.txt'), 'one\ntwo\nthree\n');
	sh(seed, 'add', '.'); sh(seed, 'commit', '-qm', 'seed'); sh(seed, 'remote', 'add', 'hub', hub); sh(seed, 'push', '-q', 'hub', B);
	const clone = (n: string) => {
		const d = path.join(root, n);
		spawnSync('git', ['clone', '--quiet', '--origin', 'hub', '--branch', B, hub, d]);
		sh(d, 'config', 'user.email', `${n}@t`); sh(d, 'config', 'user.name', n);
		return d;
	};
	const lines: string[] = [];
	return { mac: clone('mac'), pc: clone('pc'), hub, lines, log: (l: string) => lines.push(l) };
}
function commit(dir: string, file: string, text: string, msg: string) {
	fs.writeFileSync(path.join(dir, file), text);
	sh(dir, 'add', file); sh(dir, 'commit', '-qm', msg);
}
const head = (d: string) => sh(d, 'rev-parse', 'HEAD');
const hubHead = (w: ReturnType<typeof world>) => sh(w.mac, 'ls-remote', 'hub', B).split('\t')[0];

test('Given the PC is behind, when it syncs, then it fast-forwards to the hub', () => {
	const w = world();
	commit(w.mac, 'b.txt', 'mac\n', 'mac work'); sh(w.mac, 'push', '-q', 'hub', B);
	assert.equal(syncRepo(w.pc, B, w.log), 'pulled');
	assert.equal(head(w.pc), head(w.mac));
});

test('Given the PC has its own commits, when it syncs, then they reach the hub and the Mac gets them next', () => {
	const w = world();
	commit(w.pc, 'pc.txt', 'pc\n', 'pc work');
	assert.equal(syncRepo(w.pc, B, w.log), 'pushed');
	assert.equal(hubHead(w), head(w.pc));
	assert.equal(syncRepo(w.mac, B, w.log), 'pulled');
	assert.equal(head(w.mac), head(w.pc));
});

test('Given both committed different files, when the PC syncs, then its commits rebase onto the Mac\'s and history stays linear', () => {
	const w = world();
	commit(w.mac, 'mac.txt', 'mac\n', 'mac work'); sh(w.mac, 'push', '-q', 'hub', B);
	commit(w.pc, 'pc.txt', 'pc\n', 'pc work');
	assert.equal(syncRepo(w.pc, B, w.log), 'pulled and pushed');
	assert.deepEqual(sh(w.pc, 'log', '--format=%s').split('\n'), ['pc work', 'mac work', 'seed']);
	assert.equal(hubHead(w), head(w.pc));
});

test('Given both changed the same line, when the PC syncs, then nothing changes on the PC and the conflict is logged', () => {
	const w = world();
	commit(w.mac, 'a.txt', 'one\nMAC\nthree\n', 'mac edit'); sh(w.mac, 'push', '-q', 'hub', B);
	commit(w.pc, 'a.txt', 'one\nPC\nthree\n', 'pc edit');
	const before = head(w.pc);
	assert.equal(syncRepo(w.pc, B, w.log), 'conflict');
	assert.equal(head(w.pc), before);
	assert.equal(sh(w.pc, 'status', '--porcelain'), '');
	assert.match(w.lines.join('\n'), /CONFLICT/);
});

test('Given uncommitted PC edits, when the Mac moved on elsewhere, then the PC updates and keeps its edits', () => {
	const w = world();
	commit(w.mac, 'mac.txt', 'mac\n', 'mac work'); sh(w.mac, 'push', '-q', 'hub', B);
	fs.writeFileSync(path.join(w.pc, 'a.txt'), 'one\ntwo\nthree\nPC EDIT\n');
	assert.equal(syncRepo(w.pc, B, w.log), 'pulled');
	assert.equal(head(w.pc), head(w.mac));
	assert.match(fs.readFileSync(path.join(w.pc, 'a.txt'), 'utf8'), /PC EDIT/);
	assert.equal(sh(w.pc, 'stash', 'list'), '');
});

test('Given uncommitted PC edits that clash with incoming work, when it syncs, then it updates and the edits wait in the stash', () => {
	const w = world();
	commit(w.mac, 'a.txt', 'one\nMAC\nthree\n', 'mac edit'); sh(w.mac, 'push', '-q', 'hub', B);
	fs.writeFileSync(path.join(w.pc, 'a.txt'), 'one\nPC EDIT\nthree\n');
	assert.equal(syncRepo(w.pc, B, w.log), 'pulled');
	assert.equal(fs.readFileSync(path.join(w.pc, 'a.txt'), 'utf8').replaceAll('\r\n', '\n'), 'one\nMAC\nthree\n'); // autocrlf on Windows
	assert.match(sh(w.pc, 'stash', 'show', '-p'), /PC EDIT/);
	assert.match(w.lines.join('\n'), /stash@\{0\}/);
});

test('Given another branch is checked out, when it syncs, then that repo is left alone', () => {
	const w = world();
	sh(w.pc, 'switch', '-qc', 'feature');
	assert.equal(syncRepo(w.pc, B, w.log), 'skipped');
	assert.equal(sh(w.pc, 'branch', '--show-current'), 'feature');
});

test('Given the hub is unreachable, when it syncs, then nothing changes', () => {
	const w = world();
	commit(w.pc, 'pc.txt', 'pc\n', 'pc work');
	const before = head(w.pc);
	fs.rmSync(w.hub, { recursive: true, force: true });
	assert.equal(syncRepo(w.pc, B, w.log), 'skipped');
	assert.equal(head(w.pc), before);
});

test('Given ai-setup moved on the Mac, when it reinstalls, then node runs install.ts there too', () => {
	assert.deepEqual(reinstallSteps('darwin', '/Users/me', false), [[process.execPath, ['install.ts']]]);
	assert.deepEqual(reinstallSteps('darwin', '/Users/me', true), [[process.execPath, ['install.ts', '--externals']]]);
});

test('Given ai-setup moved on the PC, when it reinstalls, then bun installs only the runtime packages (the dev dep fails on Windows) and runs install.ts', () => {
	const bun = path.join('C:/Users/me', '.bun', 'bin', 'bun.exe');
	assert.deepEqual(reinstallSteps('win32', 'C:/Users/me', true), [[bun, ['install', '--production']], [bun, ['install.ts', '--externals']]]);
});

test('Given no config file, when it loads, then it says which file to link', () => {
	const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sync-cfg-')), 'ai-sync.json');
	assert.throws(() => loadConfig(f), /no .*ai-sync\.json: link it/);
	fs.writeFileSync(f, '{"repos": {}}');
	assert.throws(() => loadConfig(f), /needs "hub" and "repos"/);
});

test('Given a missing link and an existing file, when links are ensured, then only the missing one is made', () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sync-links-'));
	fs.mkdirSync(path.join(home, '.agents'));
	fs.writeFileSync(path.join(home, 'target.json'), '{}');
	fs.writeFileSync(path.join(home, '.agents', 'kept.json'), 'mine');
	const lines: string[] = [];
	ensureLinks(home, { '.agents/new.json': 'target.json', '.agents/kept.json': 'target.json' }, (l) => lines.push(l));
	assert.equal(fs.readlinkSync(path.join(home, '.agents', 'new.json')), path.join(home, 'target.json'));
	assert.equal(fs.readFileSync(path.join(home, '.agents', 'kept.json'), 'utf8'), 'mine');
	assert.deepEqual(lines, ['linked .agents/new.json -> target.json']);
});
