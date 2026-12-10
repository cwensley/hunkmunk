import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { conflictVersions, integrationState, resolveConflict, resumeMerge, startMerge } from '../src/rebase';
import { status } from '../src/git';
import { openableSubmodule } from '../src/submodules';

function fixture(t: TestContext, textConflict = false, gitlinkConflict = false) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-merge-submodule-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', ...args],
  { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const root = join(dir, 'parent'), source = join(dir, 'source');
  for (const repo of [root, source]) {
    mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'user.email', 'test@example.test');
    git(repo, 'config', 'commit.gpgSign', 'false');
  }
  writeFileSync(join(source, 'file'), 'base\n');
  git(source, 'add', '.'); git(source, 'commit', '-qm', 'Base');
  const baseChild = git(source, 'rev-parse', 'HEAD');
  git(source, 'switch', '-c', 'topic');
  writeFileSync(join(source, 'file'), 'topic\n'); git(source, 'commit', '-qam', 'Child topic');
  const topicChild = git(source, 'rev-parse', 'HEAD');
  git(source, 'switch', 'main');
  writeFileSync(join(source, 'file'), 'incoming\n'); git(source, 'commit', '-qam', 'Child incoming');
  const incomingChild = git(source, 'rev-parse', 'HEAD');
  const name = 'modules/child with spaces', child = join(root, name);
  git(root, 'submodule', 'add', source, name);
  git(child, 'checkout', '--detach', baseChild);
  writeFileSync(join(root, 'file'), 'base\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial parent');
  git(root, 'switch', '-c', 'feature');
  if (gitlinkConflict) git(child, 'checkout', '--detach', topicChild);
  writeFileSync(join(root, textConflict ? 'file' : 'feature-file'), 'feature\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Parent feature');
  const head = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', 'main');
  git(child, 'checkout', '--detach', incomingChild);
  writeFileSync(join(root, textConflict ? 'file' : 'incoming-file'), 'incoming\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Parent incoming');
  const target = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', 'feature');
  git(child, 'checkout', '--detach', gitlinkConflict ? topicChild : baseChild);
  git(root, 'config', 'submodule.recurse', 'true');
  const start = (autoStash = false) => startMerge(root, 'feature', head, target, 'refs/heads/main', autoStash);
  return { root, child, name, baseChild, incomingChild, topicChild, git, start };
}

test('a clean merge checks out only the changed submodule gitlinks without false modifications', async t => {
  const f = fixture(t);
  assert.deepEqual(await f.start(), { paused: false, conflicts: false });
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.incomingChild);
  assert.deepEqual(await status(f.root), []);
});

test('a paused merge synchronizes clean submodules, and abort restores their original commits', async t => {
  const f = fixture(t, true);
  assert.deepEqual(await f.start(), { paused: true, conflicts: true });
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.incomingChild);
  assert.ok(!(await status(f.root)).some(change => change.path === f.name && change.group === 'unstaged'));
  const state = (await integrationState(f.root))!;
  assert.ok(existsSync(join(f.root, '.git', 'hunkmunk-merge-submodules.json')));
  await resumeMerge(f.root, 'abort', state.token);
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.baseChild);
  assert.deepEqual(await status(f.root), []);
  assert.equal(existsSync(join(f.root, '.git', 'hunkmunk-merge-submodules.json')), false);
});

for (const kind of ['staged', 'unstaged', 'untracked', 'commit'] as const) {
  test(`merge synchronization preserves pre-existing ${kind} submodule changes`, async t => {
    const f = fixture(t);
    if (kind === 'commit') f.git(f.child, 'checkout', '--detach', f.topicChild);
    else {
      writeFileSync(join(f.child, kind === 'untracked' ? 'new' : 'file'), 'local work\n');
      if (kind === 'staged') f.git(f.child, 'add', 'file');
    }
    const before = f.git(f.child, 'rev-parse', 'HEAD');
    const changes = f.git(f.child, 'status', '--porcelain');
    await f.start(true);
    assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), before);
    assert.equal(f.git(f.child, 'status', '--porcelain'), changes);
    if (kind !== 'commit') assert.equal(readFileSync(join(f.child, kind === 'untracked' ? 'new' : 'file'), 'utf8'), 'local work\n');
  });
}

test('abort preserves an intentional submodule checkout even if it matched the merged gitlink', async t => {
  const f = fixture(t, true);
  f.git(f.child, 'checkout', '--detach', f.incomingChild);
  await f.start(true);
  await resumeMerge(f.root, 'abort', (await integrationState(f.root))!.token);
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.incomingChild);
});

test('unresolved gitlinks remain untouched until an explicit conflict resolution', async t => {
  const f = fixture(t, false, true);
  assert.deepEqual(await f.start(), { paused: true, conflicts: true });
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.topicChild);
  const versions = await conflictVersions(f.root, f.name);
  assert.equal(versions.submodule, true);
  assert.ok((await openableSubmodule(f.root, f.name)).endsWith(f.name));
  await resolveConflict(f.root, f.name, 'incoming', versions.token);
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.incomingChild);
  assert.ok(!(await status(f.root)).some(change => change.path === f.name && change.group === 'unstaged'));
  await resumeMerge(f.root, 'continue', (await integrationState(f.root))!.token);
  assert.deepEqual(await status(f.root), []);
});

test('submodule work begun while a parent merge is paused survives parent abort', async t => {
  const f = fixture(t, true);
  await f.start();
  f.git(f.child, 'checkout', '--detach', f.topicChild);
  await resumeMerge(f.root, 'abort', (await integrationState(f.root))!.token);
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.topicChild);
});

test('resolving .gitmodules enables deferred synchronization before completing a merge', async t => {
  const f = fixture(t);
  f.git(f.root, 'config', '--file', '.gitmodules', 'submodule.' + f.name + '.branch', 'feature-setting');
  f.git(f.root, 'add', '.gitmodules'); f.git(f.root, 'commit', '-qm', 'Feature module setting');
  const head = f.git(f.root, 'rev-parse', 'HEAD');
  f.git(f.root, 'switch', '--no-recurse-submodules', 'main');
  f.git(f.root, 'config', '--file', '.gitmodules', 'submodule.' + f.name + '.branch', 'main-setting');
  f.git(f.root, 'add', '.gitmodules'); f.git(f.root, 'commit', '-qm', 'Main module setting');
  const target = f.git(f.root, 'rev-parse', 'HEAD');
  f.git(f.root, 'switch', '--no-recurse-submodules', 'feature');
  await startMerge(f.root, 'feature', head, target, 'refs/heads/main', false);
  assert.ok(f.git(f.root, 'ls-files', '-u', '--', '.gitmodules'));
  await resolveConflict(f.root, '.gitmodules', 'current', (await conflictVersions(f.root, '.gitmodules')).token);
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.incomingChild);
  await resumeMerge(f.root, 'continue', (await integrationState(f.root))!.token);
  assert.deepEqual(await status(f.root), []);
});
