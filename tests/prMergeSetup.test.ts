import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareMergeResolution } from '../src/resolveMerge';
import { CommitMessageRequests } from '../src/commitMessageRequests';
import { conflictVersions, integrationState, resolveConflict, resumeMerge } from '../src/rebase';
import { readPendingMergeSetup, type MergePullRequest } from '../src/mergePullRequest';

function fixture(t: TestContext, conflict: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-pr-merge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'user.name=Test',
    '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const root = join(dir, 'parent'), source = join(dir, 'child-source'), remote = root + '.git', childRemote = source + '.git';
  for (const repo of [root, source]) { mkdirSync(repo); git(repo, 'init', '-q', '-b', repo === root ? '9.x' : 'release-new'); }
  writeFileSync(join(source, 'file'), 'base\n'); git(source, 'add', '.'); git(source, 'commit', '-qm', 'Base child');
  git(source, 'switch', '-c', 'release-old'); writeFileSync(join(source, 'file'), 'old release\n'); git(source, 'commit', '-qam', 'Old release changes');
  const oldRelease = git(source, 'rev-parse', 'HEAD');
  git(source, 'switch', 'release-new'); writeFileSync(join(source, conflict ? 'file' : 'new-file'), 'new release\n');
  git(source, 'add', '.'); git(source, 'commit', '-qm', 'New release changes');
  const newRelease = git(source, 'rev-parse', 'HEAD');
  git(dir, 'init', '--bare', '-q', '-b', 'release-new', childRemote);
  git(source, 'remote', 'add', 'origin', childRemote); git(source, 'push', '-qu', 'origin', 'release-old', 'release-new');
  const name = 'modules/child with spaces', child = join(root, name);
  git(root, 'submodule', 'add', childRemote, name);
  for (const repo of [root, child]) {
    git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'user.email', 'test@example.test'); git(repo, 'config', 'commit.gpgSign', 'false');
  }
  writeFileSync(join(root, 'file'), 'base\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial parent');
  git(dir, 'init', '--bare', '-q', '-b', '9.x', remote); git(root, 'remote', 'add', 'origin', remote); git(root, 'push', '-qu', 'origin', '9.x');
  const branch = 'feature-merge-9.x';
  git(root, 'switch', '-c', branch); writeFileSync(join(root, 'feature-file'), 'feature\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'Feature');
  const feature = git(root, 'rev-parse', 'HEAD'); git(root, 'push', '-qu', 'origin', branch);
  git(root, 'switch', '9.x'); git(root, 'branch', '-D', branch);
  writeFileSync(join(root, 'incoming-file'), 'incoming\n'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'New base'); git(root, 'push', '-q');
  const pr: MergePullRequest = { number: 17, url: 'https://github.com/example/project/pull/17', baseRefName: '9.x', headRefName: branch,
    submodules: [{ path: name, branch: 'release-new', source: 'origin/release-old' }] };
  return { root, child, name, git, branch, feature, oldRelease, newRelease, remote, childRemote, pr };
}

test('PR setup prepares submodule branches and commits only their references before merging the base', async t => {
  const f = fixture(t, false);
  writeFileSync(join(f.root, 'user-staged'), 'unrelated work\n'); f.git(f.root, 'add', 'user-staged');
  const result = await prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', true, () => true, f.pr);
  assert.deepEqual(result, { paused: false, conflicts: false });
  assert.equal(f.git(f.child, 'branch', '--show-current'), 'release-new');
  assert.equal(f.git(f.child, 'merge-base', '--is-ancestor', f.oldRelease, 'HEAD'), '');
  const update = f.git(f.root, 'log', '--format=%H', '--grep=Update submodules for PR #17', '-1');
  assert.ok(update);
  assert.equal(f.git(f.root, 'rev-parse', update + ':' + f.name), f.git(f.child, 'rev-parse', 'HEAD'));
  assert.throws(() => f.git(f.root, 'cat-file', '-e', update + ':user-staged'));
  assert.equal(f.git(f.root, 'diff', '--cached', '--name-only'), 'user-staged');
  assert.equal(f.git(f.root, 'diff', '--name-only'), '');
  assert.equal(f.git(f.remote, 'rev-parse', f.branch), f.feature);
  assert.equal(f.git(f.childRemote, 'rev-parse', 'release-new'), f.newRelease);
});

test('PR setup pauses in a conflicted submodule and can continue after its merge is resolved', async t => {
  const f = fixture(t, true);
  const first = await prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', false, () => true, f.pr);
  assert.equal(first?.pendingSubmodule?.path, f.name);
  assert.equal(first?.pendingSubmodule?.ref, 'refs/heads/' + f.branch);
  assert.equal(await integrationState(f.root), null);
  const saved = (await readPendingMergeSetup(f.root, f.branch))!;
  assert.deepEqual(saved.pr.submodules, f.pr.submodules);
  const active = (await integrationState(f.child))!;
  assert.equal(active.kind, 'merge');
  writeFileSync(join(f.child, 'file'), 'resolved child\n');
  await resolveConflict(f.child, 'file', 'edited', (await conflictVersions(f.child, 'file')).token);
  await resumeMerge(f.child, 'continue', active.token);
  const childMerge = f.git(f.child, 'rev-parse', 'HEAD');
  const result = await prepareMergeResolution(f.root, 'refs/heads/' + f.branch, f.git(f.root, 'rev-parse', 'HEAD'),
    saved.source, false, () => true, saved.pr);
  assert.deepEqual(result, { paused: false, conflicts: false });
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD:' + f.name), childMerge);
  assert.equal(f.git(f.root, 'status', '--porcelain'), '');
  assert.equal(f.git(f.remote, 'rev-parse', f.branch), f.feature);
  assert.equal(await readPendingMergeSetup(f.root, f.branch), undefined);
});

for (const custom of [true, false]) {
  test(`the parent submodule commit uses ${custom ? 'the supplied message and description' : 'the generated message when fields are blank'}`, async t => {
    const f = fixture(t, false);
    const expected = custom ? 'Integrate the widget releases\n\nCarry forward the upstream fixes.\n\nKeep unrelated parent edits separate.' : 'Update submodules for PR #17';
    let prompts = 0;
    await prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', false, () => true, f.pr,
      async details => {
        prompts++;
        assert.equal(details.generatedMessage, 'Update submodules for PR #17');
        assert.deepEqual(details.paths, [f.name]);
        assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.feature);
        return custom ? { message: ' Integrate the widget releases ', description: ' Carry forward the upstream fixes.\n\nKeep unrelated parent edits separate. ' }
          : { message: '  ', description: '\n ' };
      });
    assert.equal(prompts, 1);
    const update = f.git(f.root, 'rev-parse', 'HEAD^1');
    assert.equal(f.git(f.root, 'show', '-s', '--format=%B', update), expected);
  });
}

test('cancelling the submodule commit prompt leaves the parent uncommitted and unmerged', async t => {
  const f = fixture(t, false);
  assert.equal(await prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', false, () => true, f.pr,
    async () => undefined), null);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.feature);
  assert.equal(await integrationState(f.root), null);
  assert.equal(f.git(f.remote, 'rev-parse', f.branch), f.feature);
});

test('a submodule that changes during the commit prompt is reviewed again before committing the parent', async t => {
  const f = fixture(t, false);
  await assert.rejects(prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', false, () => true, f.pr,
    async () => {
      f.git(f.child, 'commit', '--allow-empty', '-qm', 'Changed during prompt');
      return { message: 'Update the widget' };
    }), /changed while reviewing the commit message/);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.feature);
});


test('the parent workflow waits for the inline commit review before creating its commit', async t => {
  const f = fixture(t, false);
  const reviews = new CommitMessageRequests();
  let ready!: () => void;
  const opened = new Promise<void>(resolve => { ready = resolve; });
  const work = prepareMergeResolution(f.root, 'refs/remotes/origin/' + f.branch, f.feature, 'refs/remotes/origin/9.x', false, () => true, f.pr,
    details => {
      const pending = reviews.create(f.root, details);
      ready();
      return pending.result;
    });
  await opened;
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.feature);
  assert.equal((await readPendingMergeSetup(f.root))?.branch, f.branch);
  const request = reviews.current(f.root)!;
  assert.equal(request.generatedMessage, 'Update submodules for PR #17');
  reviews.respond(f.root, request.id, { message: 'Reviewed widget update', description: 'Written in the bottom composer.' });
  assert.deepEqual(await work, { paused: false, conflicts: false });
  reviews.finish(f.root, request.id);
  assert.equal(f.git(f.root, 'show', '-s', '--format=%B', 'HEAD^1'), 'Reviewed widget update\n\nWritten in the bottom composer.');
});
