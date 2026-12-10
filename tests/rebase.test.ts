import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conflictVersions, integrationState, startMerge, resumeMerge, rebaseState, resolveConflict, resumeRebase, startRebase } from '../src/rebase';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-rebase-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd();
  const write = (path: string, content: string) => writeFileSync(join(root, path), content);
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'step'); return git('rev-parse', 'HEAD'); };
  git('init', '-qb', 'main');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.org'); git('config', 'commit.gpgSign', 'false');
  const paths = ['keep', 'take [1]', 'edited', 'deleted'];
  paths.forEach(path => write(path, 'base'));
  const base = commit();
  git('switch', '-qc', 'topic');
  paths.forEach(path => write(path, 'topic'));
  const first = commit();
  write('edited', 'second commit'); const head = commit();
  git('switch', '-q', 'main');
  paths.forEach(path => write(path, 'main'));
  git('rm', '-f', 'deleted');
  const target = commit();
  git('switch', '-q', 'topic');
  return { root, head, target, first, base, git, write };
}

test('conflicted rebase previews and stages either side, a deletion and manual edits across consecutive stops', async t => {
  const { root, head, target, first, git, write } = fixture(t);
  assert.deepEqual(await startRebase(root, 'topic', head, target, 'refs/heads/main', false), { paused: true, conflicts: true });
  const state = (await rebaseState(root))!;
  assert.equal(state.branch, 'topic'); assert.equal(state.commit, first); assert.equal(state.onto, target);
  await assert.rejects(resumeRebase(root, 'continue', state.token), /Resolve each/);
  const current = await conflictVersions(root, 'keep');
  assert.deepEqual(current.current, { text: 'main' }); assert.deepEqual(current.incoming, { text: 'topic' });
  await assert.rejects(resolveConflict(root, 'keep', 'current', 'stale'), /conflict changed/);
  await resolveConflict(root, 'keep', 'current', current.token);
  const incoming = await conflictVersions(root, 'take [1]');
  await resolveConflict(root, 'take [1]', 'incoming', incoming.token);
  const deleted = await conflictVersions(root, 'deleted');
  assert.equal(deleted.current, null);
  await resolveConflict(root, 'deleted', 'current', deleted.token);
  write('edited', 'manual resolution');
  await resolveConflict(root, 'edited', 'edited', (await conflictVersions(root, 'edited')).token);
  assert.equal(git('ls-files', '-u'), '');
  assert.deepEqual(await resumeRebase(root, 'continue', state.token), { paused: true, conflicts: true });
  const next = (await rebaseState(root))!;
  assert.notEqual(state.token, next.token);
  await assert.rejects(resumeRebase(root, 'skip', state.token), /step changed/);
  assert.deepEqual(await resumeRebase(root, 'skip', next.token), { paused: false, conflicts: false });
  assert.equal(await rebaseState(root), null);
  assert.equal(git('branch', '--show-current'), 'topic');
  assert.equal(git('rev-parse', 'HEAD^'), target);
  assert.equal(git('show', 'HEAD:keep'), 'main');
  assert.equal(git('show', 'HEAD:take [1]'), 'topic');
  assert.equal(git('show', 'HEAD:edited'), 'manual resolution');
  assert.equal(git('ls-files', '--', 'deleted'), '');
});

test('rebase guards the current tip and target, preserves dirty work, and can abort from a linked worktree', async t => {
  const { root, head, target, base, git, write } = fixture(t);
  await assert.rejects(startRebase(root, 'topic', head, head, undefined, false), /different commit/);
  await assert.rejects(startRebase(root, 'main', head, target, undefined, false), /checked-out branch changed/);
  await assert.rejects(startRebase(root, 'topic', head, base, 'refs/heads/main', false), /target branch moved/);
  write('edited', 'local dirty work');
  await assert.rejects(startRebase(root, 'topic', head, target, undefined, false));
  assert.equal(await rebaseState(root), null);
  git('restore', 'edited');
  const linked = join(root, 'linked');
  git('worktree', 'add', '-qb', 'linked-topic', linked, head);
  writeFileSync(join(linked, 'edited'), 'local dirty work');
  assert.equal((await startRebase(linked, 'linked-topic', head, target, undefined, true)).paused, true);
  assert.equal(await rebaseState(root), null);
  await resumeRebase(linked, 'abort', (await rebaseState(linked))!.token);
  assert.equal(git('-C', linked, 'rev-parse', 'HEAD'), head);
  assert.match(git('-C', linked, 'diff'), /local dirty work/);
});

test('merging a remote branch can abort or resolve files and create a two-parent commit', async t => {
  const { root, head, target, git } = fixture(t);
  const ref = 'refs/remotes/origin/main';
  git('update-ref', ref, target);
  const start = () => startMerge(root, 'topic', head, target, ref, false);
  assert.deepEqual(await start(), { paused: true, conflicts: true });
  const state = await integrationState(root);
  assert.ok(state?.kind === 'merge');
  assert.deepEqual(state.targets, [target]);
  assert.equal(state.branch, 'topic');
  assert.equal(await rebaseState(root), null);
  await assert.rejects(resumeMerge(root, 'continue', state.token), /Resolve each/);
  await assert.rejects(resumeMerge(root, 'abort', 'stale'), /merge changed/);
  await resumeMerge(root, 'abort', state.token);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(await integrationState(root), null);

  await start();
  const active = (await integrationState(root))!;
  const file = await conflictVersions(root, 'take [1]');
  assert.deepEqual(file.current, { text: 'topic' });
  assert.deepEqual(file.incoming, { text: 'main' });
  for (const name of ['keep', 'take [1]', 'edited', 'deleted']) {
    await resolveConflict(root, name, name === 'keep' ? 'current' : 'incoming', (await conflictVersions(root, name)).token);
  }
  assert.deepEqual(await resumeMerge(root, 'continue', active.token), { paused: false, conflicts: false });
  assert.equal(git('show', '-s', '--format=%P'), head + ' ' + target);
  assert.equal(git('show', 'HEAD:keep'), 'topic');
  assert.equal(git('show', 'HEAD:take [1]'), 'main');
  assert.equal(git('ls-files', 'deleted'), '');
  const message = git('show', '-s', '--format=%B');
  assert.match(message, /^Merge origin\/main into topic\n\nConflicts resolved:\n- deleted\n- edited\n- keep\n- take \[1\]/);
  assert.equal(await integrationState(root), null);
});

test('merge by SHA fast-forwards, accepts an ancestor as already merged, and guards stale targets', async t => {
  const { root, head, base, target, git } = fixture(t);
  git('switch', '-qc', 'review', base);
  await assert.rejects(startMerge(root, 'review', base, head, 'refs/heads/main', false), /target branch moved/);
  await assert.rejects(startMerge(root, 'topic', base, head, undefined, false), /checked-out branch changed/);
  assert.deepEqual(await startMerge(root, 'review', base, target, undefined, false), { paused: false, conflicts: false });
  assert.equal(git('rev-parse', 'HEAD'), target);
  await startMerge(root, 'review', target, base, undefined, false);
  assert.equal(git('rev-parse', 'HEAD'), target);
});

test('a clean divergent merge commits immediately and reapplies tracked edits with autostash', async t => {
  const { root, head, base, git, write } = fixture(t);
  git('switch', '-qc', 'docs', base);
  write('notes', 'new documentation');
  git('add', 'notes'); git('commit', '-qm', 'docs');
  const incoming = git('rev-parse', 'HEAD');
  git('switch', '-q', 'topic');
  write('edited', 'work in progress');
  assert.deepEqual(await startMerge(root, 'topic', head, incoming, 'refs/heads/docs', true), { paused: false, conflicts: false });
  assert.equal(git('rev-list', '-1', '--parents', 'HEAD').split(' ').slice(1).join(' '), head + ' ' + incoming);
  assert.equal(git('show', 'HEAD:notes'), 'new documentation');
  assert.ok(!git('show', '-s', '--format=%B').includes('Conflicts resolved:'));
  assert.match(git('diff'), /work in progress/);
});
