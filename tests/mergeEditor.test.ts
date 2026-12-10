import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { conflictVersions, integrationState, resumeMerge, saveConflictResolution, startMerge } from '../src/rebase';
import { chooseMergeSides, parseMergeText } from '../src/mergeText';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-merge-editor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  git('init', '-qb', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
  git('config', 'commit.gpgSign', 'false'); git('config', 'merge.conflictStyle', 'diff3');
  const name = 'file with spaces.txt', file = join(root, name);
  const contents = (a: string, b: string) => [a, ...Array.from({ length: 15 }, (_, i) => `unchanged ${i}`), b, ''].join('\n');
  const commit = (text: string) => { writeFileSync(file, text); chmodSync(file, 0o755); git('add', '.'); git('commit', '-qm', 'step'); return git('rev-parse', 'HEAD'); };
  commit(contents('base one', 'base two'));
  git('switch', '-qc', 'topic'); const head = commit(contents('left one', 'left two'));
  git('switch', 'main'); const target = commit(contents('right one', 'right two'));
  git('switch', 'topic');
  const start = () => startMerge(root, 'topic', head, target, 'refs/heads/main', false);
  return { root, file, name, git, start };
}

test('the merge editor saves independent left/right/both choices and stages the exact executable result', async t => {
  const f = fixture(t); await f.start();
  const versions = await conflictVersions(f.root, f.name);
  assert.ok(versions.working);
  const parts = parseMergeText(versions.working.text)!;
  assert.equal(parts.filter(part => part.kind === 'conflict').length, 2);
  let index = 0;
  const result = parts.map(part => part.kind === 'context' ? part.text : chooseMergeSides(part, ++index === 1, true)).join('');
  assert.match(result, /^left one\nright one\n/);
  assert.match(result, /\nright two\n$/);
  await saveConflictResolution(f.root, f.name, versions.token, versions.working.token, result);
  assert.equal(readFileSync(f.file, 'utf8'), result);
  assert.equal(f.git('show', ':' + f.name) + '\n', result);
  assert.equal(lstatSync(f.file).mode & 0o111, 0o111);
  assert.equal(f.git('ls-files', '-u'), '');
  await resumeMerge(f.root, 'continue', (await integrationState(f.root))!.token);
  assert.match(f.git('show', '-s', '--format=%B'), /Conflicts resolved:\n- file with spaces\.txt/);
});

test('saving rejects changed conflict stages, newer disk edits, unresolved markers and binary text without overwriting work', async t => {
  const f = fixture(t); await f.start();
  const versions = await conflictVersions(f.root, f.name), working = versions.working!;
  await assert.rejects(saveConflictResolution(f.root, f.name, 'stale', working.token, 'resolved'), /conflict changed/);
  await assert.rejects(saveConflictResolution(f.root, f.name, versions.token, working.token, working.text), /every conflict marker/);
  await assert.rejects(saveConflictResolution(f.root, f.name, versions.token, working.token, 'binary\0text'), /every conflict marker/);
  assert.equal(readFileSync(f.file, 'utf8'), working.text);
  writeFileSync(f.file, 'newer external edits');
  await assert.rejects(saveConflictResolution(f.root, f.name, versions.token, working.token, 'stale draft'), /changed on disk/);
  assert.equal(readFileSync(f.file, 'utf8'), 'newer external edits');
  const refreshed = await conflictVersions(f.root, f.name);
  await saveConflictResolution(f.root, f.name, refreshed.token, refreshed.working!.token, 'manual resolution\n');
  assert.equal(f.git('ls-files', '-u'), '');
});

test('non-text and symlink working files are not overwritten by the merge editor', async t => {
  const f = fixture(t); await f.start();
  const versions = await conflictVersions(f.root, f.name);
  writeFileSync(f.file, Buffer.from([0xff, 0xfe]));
  assert.equal((await conflictVersions(f.root, f.name)).working, undefined);
  rmSync(f.file);
  const dir = join(f.root, 'other'); mkdirSync(dir);
  const target = join(dir, 'saved'); writeFileSync(target, 'keep'); symlinkSync(target, f.file);
  assert.equal((await conflictVersions(f.root, f.name)).working, undefined);
  await assert.rejects(saveConflictResolution(f.root, f.name, versions.token, versions.working!.token, 'replacement'), /changed on disk/);
  assert.equal(readFileSync(target, 'utf8'), 'keep');
});
