import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { integrationState, conflictVersions, resolveConflict, resumeMerge, saveConflictResolution } from '../src/rebase';
import { chooseMergeSides, parseMergeText } from '../src/mergeText';
import { readPendingMergeSetup } from '../src/mergePullRequest';
import { prepareMergeResolution } from '../src/resolveMerge';
import { status } from '../src/git';
import { discard, prepareDiscard } from '../src/discard';

const script = join(import.meta.dirname, '../scripts/demo-merge.mjs');
const project = join(import.meta.dirname, '..');
const generate = (directory: string, reset = false) => execFileSync(process.execPath,
  ['--import', 'tsx', script, '--directory', directory, ...(reset ? ['--reset'] : [])],
  { cwd: project, encoding: 'utf8', stdio: 'pipe' });

test('the real walkthrough generator exercises submodule resolution, parent continuation, and reset offline', async t => {
  const base = mkdtempSync(join(tmpdir(), 'hunkmunk-demo-walkthrough-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'sample'), child = join(root, 'modules/widget');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  generate(root);
  assert.equal(git(root, 'branch', '--show-current'), 'feature/merge-demo');
  assert.equal(await integrationState(root), null);
  const saved = (await readPendingMergeSetup(root))!;
  assert.equal(saved.path, 'modules/widget');
  assert.equal(saved.branch, 'feature/merge-demo');
  const merge = (await integrationState(child))!;
  assert.equal(merge.kind, 'merge');
  assert.match(readFileSync(join(child, 'widget.txt'), 'utf8'), /<<<<<<< HEAD/);
  assert.equal(existsSync(join(root, 'modules/restore-checkout')), false);
  assert.equal(existsSync(join(root, 'modules/new-module/support.txt')), false);
  assert.equal(readFileSync(join(root, 'modules/clean-update/support.txt'), 'utf8'), 'version one\n');
  writeFileSync(join(root, 'keep-my-work'), 'keep');
  assert.match(generate(root), /Keeping the existing merge walkthrough/);
  assert.equal(readFileSync(join(root, 'keep-my-work'), 'utf8'), 'keep');
  assert.equal((await integrationState(child))!.token, merge.token);
  rmSync(join(root, 'keep-my-work'));

  await resolveConflict(child, 'widget.txt', 'current', (await conflictVersions(child, 'widget.txt')).token);
  await resumeMerge(child, 'continue', merge.token);
  assert.match(git(child, 'show', '-s', '--format=%B'), /Conflicts resolved:\n- widget\.txt/);
  const childCommit = git(child, 'rev-parse', 'HEAD');
  assert.deepEqual(await prepareMergeResolution(root, 'refs/heads/' + saved.branch, git(root, 'rev-parse', 'HEAD'),
    saved.source, false, () => true, saved.pr), { paused: true, conflicts: true });
  assert.equal(await readPendingMergeSetup(root), undefined);
  assert.match(readFileSync(join(root, 'integration.txt'), 'utf8'), /<<<<<<< HEAD/);
  const merging = await status(root);
  assert.ok(!merging.some(change => change.path === 'modules/widget'));
  assert.deepEqual(merging.filter(change => change.group === 'conflict').map(change => change.path), ['integration.txt']);
  for (const [name, expected] of [
    ['clean-update', 'M'], ['restore-checkout', 'M'], ['new-module', 'A'],
  ]) {
    const path = 'modules/' + name;
    assert.deepEqual(merging.filter(change => change.path === path), [{ path, status: expected, group: 'staged' }]);
    assert.equal(git(join(root, path), 'rev-parse', 'HEAD'), git(root, 'rev-parse', ':' + path));
    assert.equal(readFileSync(join(root, path, 'support.txt'), 'utf8'), 'version two\n');
  }
  assert.ok(merging.some(change => change.path === 'modules/removed-module' && change.group === 'staged' && change.status === 'D'));
  assert.equal(git(root, 'rev-parse', 'HEAD:modules/widget'), childCommit);
  const versions = await conflictVersions(root, 'integration.txt');
  const parts = parseMergeText(versions.working!.text)!;
  assert.equal(parts.filter(part => part.kind === 'conflict').length, 2);
  let index = 0;
  const resolution = parts.map(part => part.kind === 'context' ? part.text : chooseMergeSides(part, ++index === 1, index === 2)).join('');
  await saveConflictResolution(root, 'integration.txt', versions.token, versions.working!.token, resolution);
  assert.match(readFileSync(join(root, 'integration.txt'), 'utf8'), /^title = feature branch\n/);
  assert.match(readFileSync(join(root, 'integration.txt'), 'utf8'), /footer = main footer\n$/);
  await resumeMerge(root, 'continue', (await integrationState(root))!.token);
  const message = git(root, 'show', '-s', '--format=%B');
  assert.match(message, /Conflicts resolved:\n- integration\.txt/);
  assert.ok(!message.includes('modules/clean-update'));
  assert.ok(!message.includes('modules/new-module'));
  // Git keeps removed submodule files. They are a real untracked directory,
  // rather than an out-of-date checkout of a still-registered submodule.
  const remaining = await status(root);
  assert.deepEqual(remaining, [{ path: 'modules/removed-module', status: '??', group: 'unstaged', untrackedDirectory: true }]);
  const removed = join(root, 'modules/removed-module');
  assert.equal(readFileSync(join(removed, 'support.txt'), 'utf8'), 'version one\n');
  const metadata = git(removed, 'rev-parse', '--absolute-git-dir');
  const trash = join(base, 'discarded-submodule');
  await discard(root, remaining, await prepareDiscard(root, remaining), async directory => { renameSync(directory, trash); });
  assert.equal(readFileSync(join(trash, 'support.txt'), 'utf8'), 'version one\n');
  assert.ok(existsSync(metadata));
  assert.deepEqual(await status(root), []);

  generate(root, true);
  assert.equal((await integrationState(child))?.kind, 'merge');
  assert.equal((await readPendingMergeSetup(root))?.path, 'modules/widget');
});

test('the walkthrough generator refuses to replace an unrelated directory', t => {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-demo-safety-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const other = join(root, 'unrelated'); mkdirSync(other); writeFileSync(join(other, 'keep'), 'saved');
  assert.throws(() => generate(other, true), /unrecognized directory/);
  assert.equal(readFileSync(join(other, 'keep'), 'utf8'), 'saved');
});
