import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addRemote, removeRemote, remoteNameError, createTag, tagNameError, checkoutTag, deleteReference, referenceForDeletion } from '../src/referenceActions';
import { repositoryInfo } from '../src/operations';
import { buildBranchTree } from '../webview/branchTree';

function repo(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-reference-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
  git('config', 'commit.gpgSign', 'false'); git('config', 'tag.gpgSign', 'false');
  git('commit', '--allow-empty', '-qm', 'first');
  return { root, git, tip: git('rev-parse', 'HEAD') };
}

test('tag checkout detaches at the peeled commit and deletion handles annotated tags', async t => {
  const { root, git, tip } = repo(t);
  git('tag', '-a', 'release/v1', '-m', 'Release');
  git('commit', '--allow-empty', '-qm', 'second');
  const main = git('rev-parse', 'HEAD');
  await checkoutTag(root, 'refs/tags/release/v1', tip, false);
  assert.equal(git('rev-parse', 'HEAD'), tip);
  assert.equal(git('branch', '--show-current'), '');
  const target = await referenceForDeletion(root, 'refs/tags/release/v1', tip);
  assert.notEqual(target.oid, tip);
  await deleteReference(root, target);
  assert.equal(git('tag', '--list'), '');
  assert.equal(git('rev-parse', 'refs/heads/main'), main);
});

test('tag actions reject stale tips and replaced annotations before deleting', async t => {
  const { root, git, tip } = repo(t);
  git('tag', '-a', 'v1', '-m', 'Original');
  const target = await referenceForDeletion(root, 'refs/tags/v1', tip);
  git('tag', '-fa', 'v1', '-m', 'Replacement');
  await assert.rejects(deleteReference(root, target), /reference moved/);
  git('commit', '--allow-empty', '-qm', 'second');
  git('tag', '-f', 'v1');
  await assert.rejects(checkoutTag(root, 'refs/tags/v1', tip, false), /tag moved/);
  await assert.rejects(referenceForDeletion(root, 'refs/heads/main', tip), /remote branch or tag/);
});

test('remote branch deletion uses a lease and preserves local branches', async t => {
  const { root, git, tip } = repo(t);
  const bare = join(root, 'remote.git');
  git('init', '--bare', '-q', bare);
  git('remote', 'add', 'team/origin', bare);
  git('push', '-q', 'team/origin', 'main:feature/one');
  const target = await referenceForDeletion(root, 'refs/remotes/team/origin/feature/one', tip);
  git('commit', '--allow-empty', '-qm', 'second');
  const next = git('rev-parse', 'HEAD');
  // Simulate another clone pushing without updating our remote-tracking ref.
  git('push', '-q', 'team/origin', 'main:unrelated');
  git('--git-dir=' + bare, 'update-ref', 'refs/heads/feature/one', next);
  await assert.rejects(deleteReference(root, target), /stale info|rejected/);
  assert.equal(git('--git-dir=' + bare, 'rev-parse', 'refs/heads/feature/one'), next);
  git('fetch', '-q', 'team/origin');
  await deleteReference(root, await referenceForDeletion(root, target.ref, next));
  assert.equal(git('--git-dir=' + bare, 'branch', '--list', 'feature/one'), '');
  assert.equal(git('rev-parse', 'refs/heads/main'), next);
});

test('creating tags validates names and never replaces an existing tag', async t => {
  const { root, git, tip } = repo(t);
  await createTag(root, 'release/v1', tip);
  assert.equal(git('rev-parse', 'refs/tags/release/v1'), tip);
  assert.equal(git('cat-file', '-t', 'refs/tags/release/v1'), 'commit');
  git('commit', '--allow-empty', '-qm', 'second');
  await assert.rejects(createTag(root, 'release/v1', git('rev-parse', 'HEAD')), /already exists/);
  for (const name of ['', '-bad', 'bad name', 'bad..name', 'bad\0name']) {
    assert.ok(await tagNameError(root, name));
    await assert.rejects(createTag(root, name, tip));
  }
  assert.equal(git('rev-parse', 'refs/tags/release/v1'), tip);
});

test('remotes can be added and removed without changing local or remote repository branches', async t => {
  const { root, git, tip } = repo(t);
  const bare = join(root, 'remote.git');
  git('init', '--bare', '-q', bare);
  await addRemote(root, 'team/origin', bare);
  assert.equal(git('remote', 'get-url', 'team/origin'), bare);
  await assert.rejects(addRemote(root, 'team/origin', 'other'), /already exists/);
  for (const name of ['', '-bad', 'bad name', 'bad..name', 'bad\0name']) {
    assert.ok(await remoteNameError(root, name));
    await assert.rejects(addRemote(root, name, bare));
  }
  await assert.rejects(addRemote(root, 'empty', ''), /URL/);
  git('push', '-qu', 'team/origin', 'main');
  await removeRemote(root, 'team/origin');
  assert.equal(git('remote'), '');
  assert.equal(git('for-each-ref', 'refs/remotes/'), '');
  assert.equal(git('rev-parse', 'refs/heads/main'), tip);
  assert.equal(git('--git-dir=' + bare, 'rev-parse', 'refs/heads/main'), tip);
  await assert.rejects(removeRemote(root, 'team/origin'), /existing remote/);
});

test('tag trees sort newest first independently of branch ordering, including tag folders', async t => {
  const { root, git, tip } = repo(t);
  const dated = (date: string, ...args: string[]) => execFileSync('git', args, { cwd: root,
    env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date }, stdio: 'pipe' });
  dated('2020-01-01T00:00:00Z', 'tag', '-a', 'z-old', '-m', 'Old', tip);
  dated('2021-01-01T00:00:00Z', 'commit', '--allow-empty', '-qm', 'Lightweight target');
  await createTag(root, 'middle', git('rev-parse', 'HEAD'));
  dated('2022-01-01T00:00:00Z', 'tag', '-a', 'release/z-older', '-m', 'Older', tip);
  dated('2023-01-01T00:00:00Z', 'tag', '-a', 'release/a-newest', '-m', 'Newest', tip);
  const info = await repositoryInfo(root);
  assert.equal(info.tagDates?.['z-old'], Date.parse('2020-01-01T00:00:00Z') / 1000);
  assert.equal(info.tagDates?.middle, Date.parse('2021-01-01T00:00:00Z') / 1000);
  for (const order of ['alphabetical', 'reverse', 'recent', 'commit'] as const) {
    const { tags } = buildBranchTree(info, new Set(), order);
    assert.deepEqual(tags.map(node => node.label), ['release', 'middle', 'z-old']);
    assert.deepEqual(tags[0].children?.map(node => node.label), ['a-newest', 'z-older']);
  }
});
