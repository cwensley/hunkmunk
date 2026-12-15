import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { operate, syncSelectedBranch } from '../src/operations';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-push-modules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', ...args],
  { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  function repository(name: string) {
    const root = join(dir, name), remote = root + '.git';
    mkdirSync(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '--allow-empty', '-qm', 'Initial');
    git(dir, 'init', '--bare', '-q', '-b', 'main', remote);
    git(root, 'remote', 'add', 'origin', remote);
    git(root, 'push', '-qu', 'origin', 'main');
    return { root, remote };
  }
  const nestedSource = repository('nested'), childSource = repository('child'), parent = repository('parent');
  git(childSource.root, 'submodule', 'add', nestedSource.remote, 'nested module');
  git(childSource.root, 'commit', '-qam', 'Add nested module');
  git(childSource.root, 'push', '-q');
  git(parent.root, 'submodule', 'add', childSource.remote, 'child module');
  git(parent.root, 'submodule', 'update', '--init', '--recursive');
  git(parent.root, 'commit', '-qam', 'Add child module');
  git(parent.root, 'push', '-q');
  const child = join(parent.root, 'child module'), nested = join(child, 'nested module');
  git(nested, 'switch', 'main');
  const parentBefore = git(parent.remote, 'rev-parse', 'main');
  const childBefore = git(childSource.remote, 'rev-parse', 'main');
  const nestedBefore = git(nestedSource.remote, 'rev-parse', 'main');
  git(nested, 'commit', '--allow-empty', '-qm', 'Unpublished nested commit');
  git(child, 'add', '.');
  git(child, 'commit', '-qm', 'Unpublished child commit');
  git(parent.root, 'add', '.');
  git(parent.root, 'commit', '-qm', 'Reference unpublished module commits');
  return { dir, git, root: parent.root, parentRemote: parent.remote, child, nested,
    childRemote: childSource.remote, nestedRemote: nestedSource.remote, parentBefore, childBefore, nestedBefore };
}

for (const choice of ['push', 'skip', undefined] as const) {
  test(`submodule push prompt ${choice ?? 'cancel'} controls recursive pushes before the parent`, async t => {
    const f = fixture(t);
    let prompts = 0;
    const result = await operate(f.root, { kind: 'push' }, false, undefined, async details => {
      prompts++;
      assert.equal(details.remote, 'origin');
      assert.equal(details.destination, 'refs/heads/main');
      assert.ok(details.paths.includes('child module'));
      assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.parentBefore);
      assert.equal(f.git(f.childRemote, 'rev-parse', 'main'), f.childBefore);
      assert.equal(f.git(f.nestedRemote, 'rev-parse', 'main'), f.nestedBefore);
      return choice;
    });
    assert.equal(prompts, 1);
    assert.equal(result, choice === undefined ? null : undefined);
    assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), choice === undefined ? f.parentBefore : f.git(f.root, 'rev-parse', 'main'));
    assert.equal(f.git(f.childRemote, 'rev-parse', 'main'), choice === 'push' ? f.git(f.child, 'rev-parse', 'main') : f.childBefore);
    assert.equal(f.git(f.nestedRemote, 'rev-parse', 'main'), choice === 'push' ? f.git(f.nested, 'rev-parse', 'main') : f.nestedBefore);
    if (choice === 'push') {
      await operate(f.root, { kind: 'push' }, false, undefined, async () => assert.fail('Published module commits must not prompt again.'));
    }
  });
}

test('failed submodule pushes abort the parent push', async t => {
  const f = fixture(t);
  writeFileSync(join(f.nestedRemote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await assert.rejects(operate(f.root, { kind: 'push' }, false, undefined, async () => 'push'));
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.parentBefore);
  assert.equal(f.git(f.childRemote, 'rev-parse', 'main'), f.childBefore);
});

test('publishing a differently named branch checks its referenced submodules', async t => {
  const f = fixture(t);
  f.git(f.root, 'switch', '-c', 'feature/publish');
  f.git(f.root, 'switch', 'main');
  assert.equal(await operate(f.root, { kind: 'push', branch: 'feature/publish', remote: 'origin' }, false, undefined, async () => undefined), null);
  assert.throws(() => f.git(f.root, 'config', '--get', 'branch.feature/publish.merge'));
  assert.throws(() => f.git(f.parentRemote, 'rev-parse', '--verify', 'refs/heads/feature/publish'));
  await operate(f.root, { kind: 'push', branch: 'feature/publish', remote: 'origin' }, false, undefined, async () => 'push');
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'feature/publish'), f.git(f.root, 'rev-parse', 'feature/publish'));
  assert.equal(f.git(f.childRemote, 'rev-parse', 'main'), f.git(f.child, 'rev-parse', 'main'));
  assert.equal(f.git(f.root, 'config', '--get', 'branch.feature/publish.merge'), 'refs/heads/feature/publish');
});

test('a published child still prompts for an unpublished nested module', async t => {
  const f = fixture(t);
  f.git(f.child, 'push', '--recurse-submodules=no', 'origin', 'main');
  let prompts = 0;
  await operate(f.root, { kind: 'push' }, false, undefined, async details => {
    prompts++;
    assert.deepEqual(details.paths, ['child module/nested module']);
    return 'push';
  });
  assert.equal(prompts, 1);
  assert.equal(f.git(f.nestedRemote, 'rev-parse', 'main'), f.git(f.nested, 'rev-parse', 'main'));
});

test('direct URL pushes do not prompt for already published submodule commits', async t => {
  const f = fixture(t);
  f.git(f.nested, 'push', '--recurse-submodules=no', 'origin', 'main');
  f.git(f.child, 'push', '--recurse-submodules=no', 'origin', 'main');
  const remote = 'file://' + f.parentRemote;
  f.git(f.root, 'config', 'branch.main.remote', remote);
  f.git(f.root, 'config', 'branch.main.pushRemote', remote);
  await operate(f.root, { kind: 'push' }, false, undefined,
    async () => assert.fail('Published submodules must not prompt on a direct URL push.'));
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.git(f.root, 'rev-parse', 'main'));
});

test('a direct URL push ignores historical submodule commits already in the parent remote', async t => {
  const f = fixture(t);
  // An older parent commit referenced an unavailable child commit, then
  // restored the published gitlink. Both commits are already on the remote.
  f.git(f.root, 'push', '--recurse-submodules=no', 'origin', 'main');
  f.git(f.root, 'update-index', '--cacheinfo', '160000', f.childBefore, 'child module');
  f.git(f.root, 'commit', '-qm', 'Restore published submodule');
  f.git(f.root, 'push', '--recurse-submodules=no', 'origin', 'main');
  f.git(f.root, 'commit', '--allow-empty', '-qm', 'Documentation only');
  const remote = 'file://' + f.parentRemote;
  f.git(f.root, 'config', 'branch.main.remote', remote);
  f.git(f.root, 'config', 'branch.main.pushRemote', remote);
  await operate(f.root, { kind: 'push' }, false, undefined,
    async () => assert.fail('Historical submodule commits must not prompt again.'));
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.git(f.root, 'rev-parse', 'main'));
  f.git(f.root, 'commit', '--allow-empty', '-qm', 'Another documentation update');
  // A caller without a confirmation callback must also be able to push.
  await operate(f.root, { kind: 'push' });
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.git(f.root, 'rev-parse', 'main'));
});

test('submodules the branch does not change never prompt, even with stale submodule remote refs', async t => {
  const f = fixture(t);
  f.git(f.nested, 'push', '--recurse-submodules=no', 'origin', 'main');
  f.git(f.child, 'push', '--recurse-submodules=no', 'origin', 'main');
  f.git(f.root, 'push', '--recurse-submodules=no', 'origin', 'main');
  // Not fetched since: the submodules no longer know their commits are published.
  f.git(f.child, 'update-ref', '-d', 'refs/remotes/origin/main');
  f.git(f.nested, 'update-ref', '-d', 'refs/remotes/origin/main');
  f.git(f.root, 'switch', '-qc', 'feature');
  f.git(f.root, 'commit', '--allow-empty', '-qm', 'Unrelated change');
  await operate(f.root, { kind: 'push', branch: 'feature', remote: 'origin' }, false, undefined,
    async () => assert.fail('Unchanged submodules must not prompt.'));
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'feature'), f.git(f.root, 'rev-parse', 'feature'));
});

test('direct URL pushes still prompt for required unpublished submodules and publish them first', async t => {
  const f = fixture(t);
  const remote = 'file://' + f.parentRemote;
  f.git(f.root, 'config', 'branch.main.remote', remote);
  let prompts = 0;
  await operate(f.root, { kind: 'push' }, false, undefined, async details => {
    prompts++;
    assert.deepEqual(details.paths, ['child module/nested module', 'child module']);
    assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.parentBefore);
    return 'push';
  });
  assert.equal(prompts, 1);
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.git(f.root, 'rev-parse', 'main'));
  assert.equal(f.git(f.childRemote, 'rev-parse', 'main'), f.git(f.child, 'rev-parse', 'main'));
  assert.equal(f.git(f.nestedRemote, 'rev-parse', 'main'), f.git(f.nested, 'rev-parse', 'main'));
});

test('bulk branch pushes offer the same submodule check', async t => {
  const f = fixture(t);
  let prompts = 0;
  await syncSelectedBranch(f.root, 'push', { name: 'main', tip: f.git(f.root, 'rev-parse', 'main'), upstream: 'refs/remotes/origin/main' }, async () => {
    prompts++;
    return 'push';
  });
  assert.equal(prompts, 1);
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.git(f.root, 'rev-parse', 'main'));
});

test('a rejected submodule push never offers to force push the parent', async t => {
  const f = fixture(t);
  const peer = join(f.dir, 'peer');
  f.git(f.dir, 'clone', '-q', f.childRemote, peer);
  f.git(peer, 'commit', '--allow-empty', '-qm', 'Other changes');
  f.git(peer, 'push', '-q');
  await assert.rejects(operate(f.root, { kind: 'push' }, false,
    async () => assert.fail('Submodule rejections must not trigger a parent force-push prompt.'),
    async () => 'push'), /Submodule.*could not be pushed/s);
  assert.equal(f.git(f.parentRemote, 'rev-parse', 'main'), f.parentBefore);
});
