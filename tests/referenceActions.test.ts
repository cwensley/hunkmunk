import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkoutTag, deleteReference, referenceForDeletion } from '../src/referenceActions';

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
