import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchActivity, editLocalBranch, localBranchStatus, operate, repositoryInfo, branchDeletionStatus } from '../src/operations';
import { unmergedDeleteTarget } from '../src/types';
import { history, lastCommitMessage, mutate } from '../src/git';
import { graphBranchLabels } from '../webview/graphRefs';
import { buildBranchTree } from '../webview/branchTree';
import { describeBranches } from '../webview/branchStatus';
import { availableWorktreeBranches, createWorktree, deleteWorktree, openableWorktree, worktreeForDeletion, worktrees } from '../src/worktrees';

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

test('create worktrees on an existing branch or a new branch at the selected checkout', async t => {
  const { root, dir, git } = setup(t);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
  git(root, 'branch', 'releases/one');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'second');
  const existing = join(realpathSync(dir), 'release candidate');
  const fresh = join(realpathSync(dir), 'new checkout');
  assert.deepEqual(await availableWorktreeBranches(root), ['releases/one']);
  mkdirSync(existing);
  await createWorktree(root, existing, 'releases/one', 'existing');
  assert.deepEqual(await availableWorktreeBranches(root), []);
  assert.equal(git(existing, 'branch', '--show-current'), 'releases/one');
  await createWorktree(existing, fresh, 'topic/new', 'new');
  assert.equal(git(fresh, 'rev-parse', 'HEAD'), git(existing, 'rev-parse', 'HEAD'));
  assert.equal(git(fresh, 'branch', '--show-current'), 'topic/new');
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal((await worktrees(root)).length, 3);
});

test('worktree creation rejects occupied folders, stale branches and duplicate names', async t => {
  const { root, dir, git } = setup(t);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
  const folder = join(dir, 'candidate');
  await assert.rejects(createWorktree(root, root, 'topic', 'new'), /new or empty folder/);
  assert.equal(git(root, 'branch', '--list', 'topic'), '');
  await assert.rejects(createWorktree(root, folder, 'main', 'existing'), /no longer available/);
  await assert.rejects(createWorktree(root, folder, 'gone', 'existing'), /no longer available/);
  await assert.rejects(createWorktree(root, folder, 'main', 'new'), /already exists/);
  assert.equal(existsSync(folder), false);
  assert.equal((await worktrees(root)).length, 1);
});

test('worktree navigation lists sibling checkouts and opens only a registered, available folder', async t => {
  const { root, dir, git, bare } = setup(t);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'initial');
  const primary = realpathSync(root);
  const linked = join(realpathSync(dir), 'release candidate');
  const detached = join(realpathSync(dir), 'review');
  git(root, 'worktree', 'add', '-q', '-b', 'release/next', linked);
  git(root, 'worktree', 'add', '-q', '--detach', detached);
  git(root, 'worktree', 'lock', linked);
  const entries = await worktrees(linked);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.find(w => w.current), {
    path: linked, name: 'release candidate', revision: 'release/next', current: true, prunable: false, main: false, locked: true,
  });
  assert.equal(entries.find(w => w.path === primary)?.revision, 'main');
  assert.match(entries.find(w => w.path === detached)!.revision, /^Detached HEAD · [0-9a-f]{8}$/);
  assert.equal(await openableWorktree(root, linked), linked);
  assert.equal(await openableWorktree(linked, primary), primary);
  assert.equal(await openableWorktree(linked, detached), detached);
  assert.deepEqual(await worktrees(bare), []);
  await assert.rejects(openableWorktree(linked, bare), /no longer available/);
  rmSync(detached, { recursive: true });
  assert.equal((await worktrees(root)).find(w => w.path === detached)?.prunable, true);
  await assert.rejects(openableWorktree(root, detached), /no longer available/);
  rmSync(linked, { recursive: true });
  git(dir, 'init', '-q', linked);
  await assert.rejects(openableWorktree(root, linked), /no longer a worktree/);
});

test('worktree deletion rechecks the selected checkout and preserves branches and local changes', async t => {
  const { root, dir, git } = setup(t);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'initial');
  const linked = join(realpathSync(dir), 'topic checkout');
  git(root, 'worktree', 'add', '-q', '-b', 'topic', linked);
  const selected = await worktreeForDeletion(root, linked);
  await assert.rejects(worktreeForDeletion(linked, realpathSync(root)), /main worktree/);
  await assert.rejects(deleteWorktree(linked, selected), /another worktree/);
  await assert.rejects(worktreeForDeletion(root, realpathSync(dir)), /no longer registered/);
  git(root, 'worktree', 'lock', linked);
  await assert.rejects(deleteWorktree(root, selected), /Unlock/);
  git(root, 'worktree', 'unlock', linked);
  writeFileSync(join(linked, 'local.txt'), 'working');
  await assert.rejects(deleteWorktree(root, selected), /untracked|modified/i);
  assert.ok(existsSync(join(linked, 'local.txt')));
  git(linked, 'add', 'local.txt');
  await assert.rejects(deleteWorktree(root, selected), /untracked|modified/i);
  git(linked, 'commit', '-qm', 'keep this commit');
  const tip = git(linked, 'rev-parse', 'HEAD');
  git(linked, 'switch', '-q', '--detach');
  await assert.rejects(deleteWorktree(root, selected), /worktree changed/);
  git(linked, 'switch', '-q', 'topic');
  await deleteWorktree(root, selected);
  assert.equal(existsSync(linked), false);
  assert.equal(git(root, 'rev-parse', 'refs/heads/topic'), tip);
  assert.deepEqual((await worktrees(root)).map(w => w.path), [realpathSync(root)]);
});

test('deleting a missing worktree registration leaves other registrations and replacement folders alone', async t => {
  const { root, dir, git } = setup(t);
  git(root, 'commit', '-q', '--allow-empty', '-m', 'initial');
  const first = join(realpathSync(dir), 'first');
  const second = join(realpathSync(dir), 'second');
  for (const folder of [first, second]) {
    git(root, 'worktree', 'add', '-q', '--detach', folder);
    rmSync(folder, { recursive: true });
  }
  const selected = await worktreeForDeletion(root, first);
  mkdirSync(first);
  writeFileSync(join(first, 'mine'), 'keep');
  await assert.rejects(deleteWorktree(root, selected), /folder/);
  assert.ok(existsSync(join(first, 'mine')));
  rmSync(first, { recursive: true });
  await deleteWorktree(root, selected);
  const remaining = await worktrees(root);
  assert.equal(remaining.length, 2);
  assert.ok(remaining.some(w => w.path === second && w.prunable));
});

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
  assert.equal((await repositoryInfo(root)).localUpstreams.other, 'refs/remotes/origin/other');
  assert.equal((await repositoryInfo(root)).branch, 'main');
  git(root, 'switch', '--detach', '-q');
  assert.equal((await repositoryInfo(root)).branch, null);
  await assert.rejects(operate(root, { kind: 'push' }), /detached/);
  await assert.rejects(operate(root, { kind: 'pull' }), /detached/);
  await operate(root, { kind: 'checkout', branch: 'other' });
  assert.equal((await repositoryInfo(root)).branch, 'other');
});

test('local rename preserves tracking and safe delete protects checked-out and unmerged branches', async t => {
  const { root, bare, git, dir } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-qu', 'origin', 'main');
  await editLocalBranch(root, 'main', base, { kind: 'rename', newName: 'team/trunk' });
  assert.equal(git(root, 'branch', '--show-current'), 'team/trunk');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
  await assert.rejects(editLocalBranch(root, 'team/trunk', base, { kind: 'delete' }));
  await assert.rejects(editLocalBranch(root, 'team/trunk', base, { kind: 'delete', force: true }));
  git(root, 'switch', '-qc', 'feature');
  git(root, 'commit', '--allow-empty', '-qm', 'feature work');
  const feature = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', 'team/trunk');
  await assert.rejects(editLocalBranch(root, 'feature', base, { kind: 'delete' }), /tip changed/);
  await assert.rejects(editLocalBranch(root, 'feature', feature, { kind: 'delete' }), /merged/i);
  await assert.rejects(editLocalBranch(root, 'feature', feature, { kind: 'rename', newName: 'team/trunk' }));
  await assert.rejects(editLocalBranch(root, 'feature', feature, { kind: 'rename', newName: 'bad..name' }));
  await editLocalBranch(root, 'feature', feature, { kind: 'rename', newName: 'team/task' });
  assert.equal(git(root, 'branch', '--show-current'), 'team/trunk');
  git(root, 'merge', '--ff-only', 'team/task');
  const other = join(dir, 'other');
  git(root, 'worktree', 'add', '-q', other, 'team/task');
  await assert.rejects(editLocalBranch(root, 'team/task', feature, { kind: 'delete' }));
  await assert.rejects(branchDeletionStatus(root, 'team/task', feature), /worktree/);
  await assert.rejects(editLocalBranch(root, 'team/task', feature, { kind: 'delete', force: true }));
  git(root, 'worktree', 'remove', other);
  await editLocalBranch(root, 'team/task', feature, { kind: 'delete' });
  assert.deepEqual((await repositoryInfo(root)).localBranches, ['team/trunk']);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/main'), base);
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

test('graph labels pair only exact upstreams at the same tip and retain tags and detached HEAD', async t => {
  const { root, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-qu', 'origin', 'HEAD:refs/heads/release/base');
  git(root, 'tag', '-a', 'v1', '-m', 'release');
  git(root, 'update-ref', 'refs/remotes/origin/extra', base);
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release/base');
  let labels = graphBranchLabels(await repositoryInfo(root));
  assert.deepEqual(labels.get(base), [
    { ref: 'refs/heads/main', text: 'HEAD → main', remote: 'origin/release/base' },
    { ref: 'refs/remotes/origin/extra', text: 'origin/extra', remote: 'origin/extra' },
  ]);
  assert.equal((await history(root, 1)).commits[0].refs, 'tag: v1');
  git(root, 'commit', '--allow-empty', '-qm', 'ahead');
  const ahead = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '--detach', base);
  labels = graphBranchLabels(await repositoryInfo(root));
  assert.deepEqual(labels.get(ahead), [{ ref: 'refs/heads/main', text: 'main' }]);
  assert.deepEqual(labels.get(base)?.map(label => label.text), ['HEAD', 'origin/extra', 'origin/release/base']);
});

test('branch tree orders pins, nested branches and remotes by name, checkout history or tip date', async t => {
  const { root, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  for (const name of ['feat/one', 'feat/two', 'zulu', 'alpha']) git(root, 'branch', name);
  git(root, 'remote', 'add', 'second', root);
  git(root, 'update-ref', 'refs/remotes/second/nested/two', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/one', 'HEAD');
  git(root, 'branch', '--set-upstream-to=second/nested/two', 'feat/two');
  git(root, 'switch', '-q', 'feat/two');
  git(root, 'switch', '-q', 'zulu');
  const info = await repositoryInfo(root);
  const pins = new Set(['alpha', 'main']);
  const alphabetical = buildBranchTree(info, pins, 'alphabetical');
  const reverse = buildBranchTree(info, pins, 'reverse');
  assert.deepEqual(alphabetical.pinned.map(n => n.label), ['alpha', 'main']);
  assert.deepEqual(reverse.pinned.map(n => n.label), ['main', 'alpha']);
  assert.deepEqual(reverse.locals.map(n => n.label), ['zulu', 'feat']);
  assert.deepEqual(reverse.locals[1].children?.map(n => n.label), ['two', 'one']);
  assert.deepEqual(reverse.remotes.map(n => n.label), ['second', 'origin']);
  const used = await branchActivity(root, 'recent');
  assert.ok(used['refs/heads/zulu'] > used['refs/heads/feat/two']);
  const recent = buildBranchTree(info, pins, 'recent', used);
  assert.deepEqual(recent.locals.map(n => n.label), ['zulu', 'feat']);
  assert.deepEqual(recent.locals[1].children?.map(n => n.label), ['two', 'one']);
  assert.deepEqual(recent.remotes.map(n => n.label), ['second', 'origin']);
  const dates = await branchActivity(root, 'commit');
  assert.equal(dates['refs/heads/feat/two'], Number(git(root, 'show', '-s', '--format=%ct', 'feat/two')));
  dates['refs/heads/feat/one']++;
  const newest = buildBranchTree(info, pins, 'commit', dates);
  assert.deepEqual(newest.locals.map(n => n.label), ['feat', 'zulu']);
  assert.deepEqual(newest.locals[0].children?.map(n => n.label), ['one', 'two']);
});

test('local branch states distinguish missing upstreams, safe deletion and worktree occupancy', async t => {
  const { dir, root, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  git(root, 'push', '-qu', 'origin', 'main');
  git(root, 'branch', 'merged');
  git(root, 'branch', 'occupied');
  git(root, 'worktree', 'add', '-q', join(dir, 'other'), 'occupied');
  git(root, 'switch', '-qc', 'feature');
  git(root, 'commit', '--allow-empty', '-qm', 'work');
  git(root, 'push', '-qu', 'origin', 'feature');
  git(root, 'branch', '--track', 'ahead', 'origin/main');
  git(root, 'branch', '-f', 'ahead', 'feature');
  git(root, 'branch', 'unpublished');
  git(root, 'branch', '--track', 'gone-unmerged', 'origin/feature');
  git(root, 'branch', '--track', 'gone-merged', 'origin/feature');
  git(root, 'branch', '-f', 'gone-merged', 'main');
  git(root, 'switch', '-q', 'main');
  const states = async () => {
    const info = await repositoryInfo(root);
    return describeBranches(info, await localBranchStatus(root, info.head));
  };
  let labels = await states();
  const featureTip = git(root, 'rev-parse', 'feature');
  assert.equal(unmergedDeleteTarget(await branchDeletionStatus(root, 'feature', featureTip)), undefined);
  assert.equal(unmergedDeleteTarget(await branchDeletionStatus(root, 'unpublished', featureTip)), 'the current checkout');
  assert.equal(labels.get('refs/heads/main')?.kind, 'current');
  assert.equal(labels.get('refs/heads/feature')?.kind, 'published');
  assert.equal(labels.get('refs/heads/merged')?.kind, 'merged');
  assert.equal(labels.get('refs/heads/occupied')?.kind, 'occupied');
  assert.equal(labels.get('refs/heads/unpublished')?.kind, 'unmerged');
  assert.equal(labels.get('refs/heads/ahead')?.kind, 'unmerged');
  assert.equal(labels.get('refs/heads/gone-merged')?.missing, undefined);
  git(root, 'update-ref', '-d', 'refs/remotes/origin/feature');
  labels = await states();
  for (const name of ['gone-merged', 'gone-unmerged']) {
    assert.match(labels.get('refs/heads/' + name)?.missing ?? '', /origin\/feature/);
  }
  assert.equal(labels.get('refs/heads/gone-merged')?.kind, 'merged');
  assert.equal(labels.get('refs/heads/gone-unmerged')?.kind, 'unmerged');
  git(root, 'branch', '-d', 'gone-merged');
  await assert.rejects(editLocalBranch(root, 'gone-unmerged', git(root, 'rev-parse', 'feature'), { kind: 'delete' }));
  git(root, 'switch', '--detach', '-q', 'ahead');
  labels = await states();
  assert.equal(labels.get('refs/heads/ahead')?.kind, 'unmerged'); // HEAD contains it but its upstream does not.
  assert.equal(labels.get('refs/heads/unpublished')?.kind, 'merged');
  assert.equal(unmergedDeleteTarget(await branchDeletionStatus(root, 'ahead', featureTip)), 'origin/main');
  assert.equal(unmergedDeleteTarget(await branchDeletionStatus(root, 'gone-unmerged', featureTip)), undefined);
  await assert.rejects(editLocalBranch(root, 'ahead', git(root, 'rev-parse', 'main'), { kind: 'delete', force: true }), /tip changed/);
  await editLocalBranch(root, 'ahead', featureTip, { kind: 'delete', force: true });
  assert.ok(!(await repositoryInfo(root)).localBranches.includes('ahead'));
  assert.equal(git(root, 'rev-parse', 'origin/main'), git(root, 'rev-parse', 'main'));
});

test('remote default merge detection follows the tracking remote and fetched default tip', async t => {
  const { root, bare, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-qu', 'origin', 'main');
  git(root, 'remote', 'add', 'team/fork', bare);
  git(root, 'switch', '-qc', 'topic');
  git(root, 'commit', '--allow-empty', '-qm', 'feature');
  const tip = git(root, 'rev-parse', 'HEAD');
  git(root, 'branch', 'untracked-topic');
  git(root, 'update-ref', 'refs/remotes/team/fork/topic', base);
  git(root, 'branch', '--set-upstream-to=team/fork/topic', 'topic');
  git(root, 'commit', '--allow-empty', '-qm', 'later changes on default');
  git(root, 'update-ref', 'refs/remotes/team/fork/release/stable', git(root, 'rev-parse', 'HEAD'));
  git(root, 'symbolic-ref', 'refs/remotes/team/fork/HEAD', 'refs/remotes/team/fork/release/stable');
  git(root, 'switch', '-q', 'main');
  git(root, 'branch', '-f', 'topic', tip);
  git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

  const info = await repositoryInfo(root);
  const states = await localBranchStatus(root, info.head);
  const labels = describeBranches(info, states);
  assert.equal(labels.get('refs/heads/topic')?.kind, 'merged');
  assert.match(labels.get('refs/heads/topic')!.description, /team\/fork\/release\/stable/);
  assert.equal(labels.get('refs/heads/untracked-topic')?.kind, 'unmerged');
  const deletion = await branchDeletionStatus(root, 'topic', tip);
  assert.equal(deletion.mergedIntoRemoteDefault, 'team/fork/release/stable');
  assert.equal(unmergedDeleteTarget(deletion), 'team/fork/topic');
  git(root, 'update-ref', '-d', 'refs/remotes/team/fork/topic');
  const gone = await localBranchStatus(root, info.head);
  assert.equal(gone['refs/heads/topic'].mergedIntoRemoteDefault, 'team/fork/release/stable');
  assert.match(describeBranches(info, gone).get('refs/heads/topic')!.missing!, /team\/fork\/topic/);

  git(root, 'update-ref', 'refs/remotes/origin/main', tip);
  assert.equal((await branchDeletionStatus(root, 'untracked-topic', tip)).mergedIntoRemoteDefault, 'origin/main');
  git(root, 'update-ref', 'refs/remotes/team/fork/release/stable', base);
  assert.equal((await branchDeletionStatus(root, 'topic', tip)).mergedIntoRemoteDefault, undefined);
  await assert.rejects(editLocalBranch(root, 'topic', tip, {
    kind: 'delete', force: true, confirmedRemoteDefault: 'team/fork/release/stable',
  }), /remote default branch changed/);
  assert.equal(git(root, 'rev-parse', 'refs/heads/topic'), tip);
  git(root, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  assert.equal((await branchDeletionStatus(root, 'untracked-topic', tip)).mergedIntoRemoteDefault, undefined);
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
