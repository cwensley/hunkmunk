import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conflictVersions, integrationState, resolveConflict, resumeCherryPick, startCherryPick } from '../src/rebase';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-pick-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  const write = (path: string, content: string) => writeFileSync(join(root, path), content);
  const commit = (message: string) => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };
  git('init', '-qb', 'main');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.org'); git('config', 'commit.gpgSign', 'false');
  write('f', 'base'); commit('base');
  git('switch', '-qc', 'side');
  write('f', 'side'); const conflicting = commit('conflicting');
  write('g', 'g'); const clean = commit('clean');
  write('h', 'h'); const later = commit('later');
  git('switch', '-q', 'main');
  write('f', 'main'); const head = commit('main');
  return { root, git, write, head, conflicting, clean, later };
}

test('cherry-picks commits in the given order and commits each one', async t => {
  const { root, git, head, clean, later } = fixture(t);
  assert.deepEqual(await startCherryPick(root, 'main', head, [clean, later], false), { paused: false, conflicts: false, noCommit: false });
  assert.equal(git('log', '--format=%s', '-3'), 'later\nclean\nmain');
  assert.equal(git('status', '--porcelain'), '');
});

test('--no-commit leaves the changes staged without committing', async t => {
  const { root, git, head, clean, later } = fixture(t);
  assert.deepEqual(await startCherryPick(root, 'main', head, [clean, later], true), { paused: false, conflicts: false, noCommit: true });
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), 'A  g\nA  h');
});

test('a conflicting cherry-pick pauses until its conflicts are resolved and continued', async t => {
  const { root, git, head, conflicting, clean, later } = fixture(t);
  assert.deepEqual(await startCherryPick(root, 'main', head, [clean, conflicting, later], false), { paused: true, conflicts: true, noCommit: false });
  const state = (await integrationState(root))!;
  assert.equal(state.kind, 'cherry-pick');
  assert.ok(state.kind === 'cherry-pick' && state.commit === conflicting && state.remaining === 1 && state.branch === 'main');
  await assert.rejects(resumeCherryPick(root, 'continue', state.token), /Resolve each/);
  await assert.rejects(resumeCherryPick(root, 'abort', 'stale'), /cherry-pick changed/);
  await resolveConflict(root, 'f', 'incoming', (await conflictVersions(root, 'f')).token);
  assert.deepEqual(await resumeCherryPick(root, 'continue', state.token), { paused: false, conflicts: false });
  assert.equal(await integrationState(root), null);
  assert.equal(git('log', '--format=%s', '-4'), 'later\nconflicting\nclean\nmain');
  assert.equal(git('show', 'HEAD:f'), 'side');
});

test('skip and abort end a paused cherry-pick', async t => {
  const { root, git, head, conflicting, later } = fixture(t);
  await startCherryPick(root, 'main', head, [conflicting, later], false);
  assert.deepEqual(await resumeCherryPick(root, 'skip', (await integrationState(root))!.token), { paused: false, conflicts: false });
  assert.equal(git('log', '--format=%s', '-2'), 'later\nmain');
  const tip = git('rev-parse', 'HEAD');
  await startCherryPick(root, 'main', tip, [conflicting], false);
  await resumeCherryPick(root, 'abort', (await integrationState(root))!.token);
  assert.equal(await integrationState(root), null);
  assert.equal(git('rev-parse', 'HEAD'), tip);
});

test('--no-commit stops at the first conflict without leaving an operation in progress', async t => {
  const { root, git, write, head, conflicting, clean, later } = fixture(t);
  write('staged', 'kept'); git('add', 'staged');
  assert.deepEqual(await startCherryPick(root, 'main', head, [clean, conflicting, later], true),
    { paused: false, conflicts: true, noCommit: true, stopped: conflicting, unapplied: [later] });
  assert.equal(await integrationState(root), null);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), 'UU f\nA  g\nA  staged');
});

test('rejects merge commits and a moved branch', async t => {
  const { root, git, head, clean } = fixture(t);
  await assert.rejects(startCherryPick(root, 'main', clean, [clean], false), /checked-out branch changed/);
  git('merge', '-q', '--no-ff', '--no-edit', 'side', '-X', 'theirs');
  const merge = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'other', head);
  await assert.rejects(startCherryPick(root, 'other', head, [merge], false), /Merge commits/);
});
