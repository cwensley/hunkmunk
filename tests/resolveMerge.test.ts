import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareMergeResolution } from '../src/resolveMerge';
import { integrationState } from '../src/rebase';

function fixture(t: TestContext, keepLocal = false) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-resolve-merge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const root = join(dir, 'local'), remote = join(dir, 'remote.git'), peer = join(dir, 'peer');
  mkdirSync(root);
  git(root, 'init', '-q', '-b', '9.x');
  git(root, 'config', 'user.name', 'Test'); git(root, 'config', 'user.email', 'test@example.test'); git(root, 'config', 'commit.gpgSign', 'false');
  writeFileSync(join(root, 'file'), 'base\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'Base');
  git(dir, 'init', '--bare', '-q', '-b', '9.x', remote);
  git(root, 'remote', 'add', 'origin', remote); git(root, 'push', '-qu', 'origin', '9.x');
  const branch = 'curtis/example-merge-9.x';
  git(root, 'switch', '-c', branch);
  writeFileSync(join(root, 'file'), 'feature\n'); git(root, 'commit', '-qam', 'Feature');
  git(root, 'push', '-qu', 'origin', branch);
  const feature = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '9.x');
  if (!keepLocal) git(root, 'branch', '-D', branch);
  git(dir, 'clone', '-q', remote, peer);
  writeFileSync(join(peer, 'file'), 'new base\n'); git(peer, 'commit', '-qam', 'New base'); git(peer, 'push', '-q');
  const incoming = git(peer, 'rev-parse', 'HEAD');
  return { root, remote, peer, branch, feature, incoming, git };
}

test('remote branch conflict preparation fetches, creates a tracking checkout, and leaves the expected merge paused', async t => {
  const f = fixture(t);
  const ref = 'refs/remotes/origin/' + f.branch;
  assert.deepEqual(await prepareMergeResolution(f.root, ref, f.feature, 'refs/remotes/origin/9.x', false), { paused: true, conflicts: true });
  assert.equal(f.git(f.root, 'branch', '--show-current'), f.branch);
  assert.equal(f.git(f.root, 'config', '--get', 'branch.' + f.branch + '.merge'), 'refs/heads/' + f.branch);
  assert.equal(f.git(f.root, 'rev-parse', 'MERGE_HEAD'), f.incoming);
  assert.equal(f.git(f.remote, 'rev-parse', f.branch), f.feature);
  assert.ok((await integrationState(f.root))?.kind === 'merge');
});

test('existing local branch preparation fast-forwards its own upstream before merging the chosen base', async t => {
  const f = fixture(t, true);
  f.git(f.peer, 'switch', f.branch);
  writeFileSync(join(f.peer, 'extra'), 'remote update\n');
  f.git(f.peer, 'add', '.'); f.git(f.peer, 'commit', '-qm', 'Advance feature'); f.git(f.peer, 'push', '-q');
  const advanced = f.git(f.peer, 'rev-parse', 'HEAD');
  writeFileSync(join(f.root, 'local-work'), 'keep untracked work\n');
  await prepareMergeResolution(f.root, 'refs/heads/' + f.branch, f.feature, 'refs/remotes/origin/9.x', true);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), advanced);
  assert.equal(f.git(f.root, 'rev-parse', 'MERGE_HEAD'), f.incoming);
  assert.equal(readFileSync(join(f.root, 'local-work'), 'utf8'), 'keep untracked work\n');
});

test('stale selections and cancellation do not switch branches or begin a merge', async t => {
  const f = fixture(t);
  const ref = 'refs/remotes/origin/' + f.branch;
  await assert.rejects(prepareMergeResolution(f.root, ref, f.incoming, 'refs/remotes/origin/9.x', false), /selected branch moved/);
  assert.equal(await prepareMergeResolution(f.root, ref, f.feature, 'refs/remotes/origin/9.x', false, () => false), null);
  assert.equal(f.git(f.root, 'branch', '--show-current'), '9.x');
  assert.equal(await integrationState(f.root), null);
  assert.throws(() => f.git(f.root, 'show-ref', '--verify', 'refs/heads/' + f.branch));
});

test('preparation refuses divergent local upstream history instead of resetting or creating an unexpected merge', async t => {
  const f = fixture(t, true);
  f.git(f.peer, 'switch', f.branch);
  writeFileSync(join(f.peer, 'remote-only'), 'remote'); f.git(f.peer, 'add', '.'); f.git(f.peer, 'commit', '-qm', 'Remote divergence'); f.git(f.peer, 'push', '-q');
  f.git(f.root, 'switch', f.branch);
  writeFileSync(join(f.root, 'local-only'), 'local'); f.git(f.root, 'add', '.'); f.git(f.root, 'commit', '-qm', 'Local divergence');
  const local = f.git(f.root, 'rev-parse', 'HEAD');
  f.git(f.root, 'switch', '9.x');
  await assert.rejects(prepareMergeResolution(f.root, 'refs/heads/' + f.branch, local, 'refs/remotes/origin/9.x', false), /fast-forward/i);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), local);
  assert.equal(await integrationState(f.root), null);
});
