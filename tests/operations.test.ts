import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { operate, repositoryInfo } from '../src/operations';
import { history, lastCommitMessage, mutate } from '../src/git';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-operations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const root = join(dir, 'local');
  const bare = join(dir, 'upstream.git');
  mkdirSync(root);
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(root, 'init', '-q', '-b', 'main');
  function identity(cwd: string) {
    git(cwd, 'config', 'user.name', 'Test Author');
    git(cwd, 'config', 'user.email', 'author@example.test');
    git(cwd, 'config', 'commit.gpgSign', 'false');
  }
  identity(root);
  git(root, 'remote', 'add', 'origin', bare);
  const write = (name: string, value: string) => writeFileSync(join(root, name), value);
  return { dir, git, root, bare, identity, write };
}

test('commit takes the staged snapshot and push publishes exactly one branch with upstream', async t => {
  const { root, bare, git, write } = setup(t);
  await assert.rejects(operate(root, { kind: 'commit', message: '  ' }), /message/);
  write('a', 'staged');
  await mutate(root, 'stage');
  write('a', 'later edit');
  await operate(root, { kind: 'commit', message: 'first commit' });
  assert.equal(git(root, 'show', 'HEAD:a'), 'staged');
  await assert.rejects(operate(root, { kind: 'commit', message: 'empty index' }));
  await assert.rejects(operate(root, { kind: 'push' }), /no upstream/);
  await assert.rejects(operate(root, { kind: 'pull' }), /no upstream/);
  await assert.rejects(operate(root, { kind: 'fetch', remote: '/unexpected' }), /configured remote/);
  git(root, 'branch', 'other');
  await operate(root, { kind: 'push', remote: 'origin' });
  assert.equal((await repositoryInfo(root)).upstream, 'origin/main');
  assert.equal(git(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads'), 'refs/heads/main');
  await mutate(root, 'stage');
  await operate(root, { kind: 'commit', message: 'second' });
  await operate(root, { kind: 'push' });
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), git(root, 'rev-parse', 'HEAD'));
  const current = git(root, 'rev-parse', 'HEAD');
  await operate(root, { kind: 'push', branch: 'other', remote: 'origin' });
  assert.equal(git(bare, 'rev-parse', 'refs/heads/other'), git(root, 'rev-parse', 'other'));
  assert.equal(git(root, 'rev-parse', 'HEAD'), current);
  assert.equal((await repositoryInfo(root)).localUpstreams.other, 'origin/other');
  assert.equal((await repositoryInfo(root)).branch, 'main');
  git(root, 'switch', '--detach', '-q');
  assert.equal((await repositoryInfo(root)).branch, null);
  await assert.rejects(operate(root, { kind: 'push' }), /detached/);
  await assert.rejects(operate(root, { kind: 'pull' }), /detached/);
  await operate(root, { kind: 'checkout', branch: 'other' });
  assert.equal((await repositoryInfo(root)).branch, 'other');
});

test('amend can reword HEAD or include staged changes and rejects a stale target', async t => {
  const { root, git, write } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'Parent');
  const parent = git(root, 'rev-parse', 'HEAD');
  write('notes', 'original');
  await mutate(root, 'stage');
  await operate(root, { kind: 'commit', message: 'Subject\n\nFirst paragraph.\n\nSecond paragraph.' });
  const original = git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(await lastCommitMessage(root), { head: original, message: 'Subject\n\nFirst paragraph.\n\nSecond paragraph.\n' });

  const revised = 'New subject\n\nRevised body.';
  await operate(root, { kind: 'amend', head: original, message: revised });
  const reworded = git(root, 'rev-parse', 'HEAD');
  assert.deepEqual(await lastCommitMessage(root), { head: reworded, message: revised + '\n' });
  assert.equal(git(root, 'rev-parse', 'HEAD^{tree}'), git(root, 'rev-parse', original + '^{tree}'));

  write('notes', 'staged');
  await mutate(root, 'stage');
  write('notes', 'later edit');
  await assert.rejects(operate(root, { kind: 'amend', head: original }), /HEAD changed/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), reworded);
  await operate(root, { kind: 'amend', head: reworded });
  assert.equal(git(root, 'rev-parse', 'HEAD^'), parent);
  assert.equal(git(root, 'show', 'HEAD:notes'), 'staged');
  assert.equal(git(root, 'diff', '--name-only'), 'notes');
  assert.equal((await lastCommitMessage(root)).message, revised + '\n');
});

test('fetch exposes remote branches, checkout tracks one, and pull permits only fast forwards', async t => {
  const { root, bare, dir, git, identity, write } = setup(t);
  write('main', 'start');
  await mutate(root, 'stage');
  await operate(root, { kind: 'commit', message: 'base' });
  await operate(root, { kind: 'push', remote: 'origin' });
  const peer = join(dir, 'peer');
  git(dir, 'clone', '-q', bare, peer); identity(peer);
  git(peer, 'switch', '-qc', 'topic');
  writeFileSync(join(peer, 'topic'), 'new');
  git(peer, 'add', '.'); git(peer, 'commit', '-qm', 'topic'); git(peer, 'push', '-qu', 'origin', 'topic');
  await operate(root, { kind: 'fetch', remote: 'origin' });
  assert.ok((await repositoryInfo(root)).remoteBranches.some(b => b.remote === 'origin' && b.branch === 'topic'));
  await operate(root, { kind: 'checkout', remote: 'origin', branch: 'topic' });
  assert.equal((await repositoryInfo(root)).upstream, 'origin/topic');
  writeFileSync(join(peer, 'topic'), 'updated');
  git(peer, 'commit', '-qam', 'fast forward'); git(peer, 'push', '-q');
  await assert.rejects(operate(root, { kind: 'pull', branch: 'main' }), /checked-out branch changed/);
  await operate(root, { kind: 'pull', branch: 'topic' });
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(peer, 'rev-parse', 'HEAD'));
  write('local', 'separate');
  await mutate(root, 'stage'); await operate(root, { kind: 'commit', message: 'local divergence' });
  const local = git(root, 'rev-parse', 'HEAD');
  writeFileSync(join(peer, 'topic'), 'again');
  git(peer, 'commit', '-qam', 'remote divergence'); git(peer, 'push', '-q');
  await assert.rejects(operate(root, { kind: 'pull' }), /fast.forward/i);
  assert.equal(git(root, 'rev-parse', 'HEAD'), local);
  await assert.rejects(operate(root, { kind: 'push' }));
  assert.equal(git(bare, 'rev-parse', 'refs/heads/topic'), git(peer, 'rev-parse', 'HEAD'));
});

test('revealing a branch outside the loaded graph uses its exact ref and keeps all-branch order', async t => {
  const { root, git, write } = setup(t);
  write('notes', 'first');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'old tip');
  const oldTip = git(root, 'rev-parse', 'HEAD');
  git(root, 'branch', 'origin/topic');
  // Put the tip outside a small graph page and give a remote ref the same short name.
  for (let i = 0; i < 25; i++) git(root, 'commit', '--allow-empty', '-qm', 'update ' + i);
  const latest = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/topic', latest);
  const { branchTips } = await repositoryInfo(root);
  assert.equal(branchTips['refs/heads/origin/topic'], oldTip);
  assert.equal(branchTips['refs/remotes/origin/topic'], latest);
  const { commits: all } = await history(root, 30);
  assert.ok(!(await history(root, 21)).commits.some(commit => commit.hash === oldTip));
  const window = await history(root, 21, oldTip);
  assert.deepEqual(window.commits, all.slice(-21));
  assert.equal(window.commits.at(-1)?.hash, oldTip);
  const page = await history(root, 5, all[15].hash);
  assert.equal(page.hasMore, true);
  const rest = await history(root, all.length - page.offset - 5, undefined, page.offset + 5);
  assert.equal(rest.hasMore, false);
  assert.deepEqual([...page.commits, ...rest.commits], all.slice(page.offset));
  assert.equal(git(root, 'branch', '--show-current'), 'main');
});

test('HEAD resolves before and after detaching, including a commit with no branch tip', async t => {
  const { root, git } = setup(t);
  assert.equal((await repositoryInfo(root)).head, null);
  git(root, 'commit', '--allow-empty', '-qm', 'On main');
  assert.equal((await repositoryInfo(root)).head, git(root, 'rev-parse', 'main'));
  git(root, 'switch', '--detach', '-q');
  git(root, 'commit', '--allow-empty', '-qm', 'Detached commit');
  const info = await repositoryInfo(root);
  const head = git(root, 'rev-parse', 'HEAD');
  assert.equal(info.branch, null);
  assert.equal(info.head, head);
  assert.ok(!Object.values(info.branchTips).includes(head));
  assert.ok((await history(root, 10, head)).commits.some(commit => commit.hash === head));
});

test('fetch all discovers new branches from both configured remotes', async t => {
  const { root, dir, bare, git } = setup(t);
  const second = join(dir, 'second.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', second);
  git(root, 'remote', 'add', 'second', second);
  git(root, 'commit', '--allow-empty', '-qm', 'Seed remotes');
  const head = git(root, 'rev-parse', 'HEAD');
  // Push by path so the local remote-tracking refs appear only after fetching.
  git(root, 'push', '-q', bare, 'HEAD:refs/heads/one');
  git(root, 'push', '-q', second, 'HEAD:refs/heads/two');
  assert.deepEqual((await repositoryInfo(root)).remoteBranches, []);
  await operate(root, { kind: 'fetchAll' });
  assert.equal(git(root, 'rev-parse', 'refs/remotes/origin/one'), head);
  assert.equal(git(root, 'rev-parse', 'refs/remotes/second/two'), head);
});
