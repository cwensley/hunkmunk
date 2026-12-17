import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { branchActivity, createLocalBranch, editLocalBranch, localBranchStatus, operate, repositoryInfo, branchDeletionStatus } from '../src/operations';
import { unmergedDeleteTarget } from '../src/types';
import { applyBranchSelection } from '../src/branchSelection';
import { withAutoStash } from '../src/autoStash';
import { createStash, editStash, listStashes } from '../src/stashes';
import { diff, files, history, lastCommitMessage, mutate } from '../src/git';
import { snapshotEntries, snapshotPreview } from '../src/commitInspector';
import { searchCommits } from '../src/commitSearch';
import { graphBranchLabels, graphTagLabels } from '../webview/graphRefs';
import { localBranchActions } from '../webview/branchActions';
import { branchUpstreamLabel } from '../webview/branchMenuLabels';
import { commitReferenceMenus } from '../webview/referenceMenus';
import { buildBranchTree } from '../webview/branchTree';
import { historyPageRequest, mergeHistoryPage } from '../webview/historyPages';
import { canSelectMergedBranch, describeBranches } from '../webview/branchStatus';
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

test('gh-style direct fork upstreams push and pull the PR branch without publishing to a named remote', async t => {
  const { dir, git, root, bare, write } = setup(t);
  write('file', 'base\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'Base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', 'HEAD:review/topic', 'HEAD:untouched');
  git(root, 'switch', '-qc', 'local/pr.checkout');
  const fork = 'file://' + bare;
  git(root, 'config', 'branch.local/pr.checkout.remote', fork);
  git(root, 'config', 'branch.local/pr.checkout.pushRemote', fork);
  git(root, 'config', 'branch.local/pr.checkout.merge', 'refs/heads/review/topic');
  const info = await repositoryInfo(root);
  assert.deepEqual(info.directUpstreams?.['local/pr.checkout'], { remote: fork, pushRemote: fork, remoteRef: 'refs/heads/review/topic' });
  assert.equal(info.localUpstreams['local/pr.checkout'], undefined);
  assert.equal(info.upstream, fork + '/review/topic');
  assert.equal(branchUpstreamLabel(info, 'local/pr.checkout', true), fork + '/review/topic');
  const actions = localBranchActions(info, info.branch, undefined, undefined, undefined);
  assert.equal(actions.push.enabled, true);
  assert.equal(actions.pull.enabled, true);
  assert.equal(actions.forcePush.enabled, false);
  assert.equal(actions.publish('origin').enabled, false);
  assert.equal(actions.publishAndCreatePullRequest('origin').enabled, false);
  const calls: unknown[] = [];
  const noop = () => {};
  const menu = commitReferenceMenus(base, { info, busy: false, branchStates: new Map(),
    execute: op => { calls.push(op); }, copy: noop, pullRequest: noop, editBranch: noop, deleteReference: noop,
    checkoutTag: noop, createBranch: noop, comparisonItems: () => [], integrationItems: () => [] })
    .find(item => item.label === 'Local branch: local/pr.checkout')!.children!.flat();
  assert.equal(menu.some(item => item.label.startsWith('Publish')), false);
  const push = menu.find(item => item.label === 'Push to ' + fork + '/review/topic')!;
  assert.equal(push.disabled, false);
  push.run();
  assert.deepEqual(calls, [{ kind: 'push', branch: 'local/pr.checkout' }]);

  write('file', 'PR update\n');
  git(root, 'commit', '-qam', 'PR update');
  const tip = git(root, 'rev-parse', 'HEAD');
  await operate(root, { kind: 'push' });
  assert.equal(git(bare, 'rev-parse', 'refs/heads/review/topic'), tip);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/untouched'), base);
  assert.equal(git(root, 'config', 'branch.local/pr.checkout.remote'), fork);
  assert.equal(git(root, 'config', 'branch.local/pr.checkout.merge'), 'refs/heads/review/topic');
  assert.equal(git(root, 'remote'), 'origin');
  // Pull fetches directly from the URL even though there is no tracking ref.
  git(root, 'reset', '--hard', base);
  await operate(root, { kind: 'pull' });
  assert.equal(git(root, 'rev-parse', 'HEAD'), tip);
  await assert.rejects(operate(root, { kind: 'push', remote: 'origin' }), /different upstream/);
  await assert.rejects(operate(root, { kind: 'push', force: true }), /Fetch the upstream/);
  // A normal rejected push must never rewrite the contributor's history.
  git(root, 'reset', '--hard', base);
  write('file', 'diverged\n');
  git(root, 'commit', '-qam', 'Diverged');
  await assert.rejects(operate(root, { kind: 'push' }));
  assert.equal(git(bare, 'rev-parse', 'refs/heads/review/topic'), tip);
  // Pushing a non-current local branch still uses that branch's own config.
  git(root, 'reset', '--hard', tip);
  git(root, 'switch', 'main');
  await operate(root, { kind: 'push', branch: 'local/pr.checkout' });
  const other = await repositoryInfo(root);
  assert.equal(localBranchActions(other, 'local/pr.checkout', undefined, undefined, undefined).pull.enabled, false);
  // The remote alone is sufficient; an explicit pushRemote takes precedence.
  git(root, 'config', '--unset', 'branch.local/pr.checkout.pushRemote');
  git(root, 'switch', 'local/pr.checkout');
  write('file', 'another update\n');
  git(root, 'commit', '-qam', 'Another update');
  await operate(root, { kind: 'push' });
  const nextTip = git(root, 'rev-parse', 'HEAD');
  assert.equal(git(bare, 'rev-parse', 'refs/heads/review/topic'), nextTip);
  const pushBare = join(dir, 'push.git');
  git(dir, 'init', '-q', '--bare', pushBare);
  git(root, 'config', 'branch.local/pr.checkout.pushRemote', 'file://' + pushBare);
  write('file', 'push remote update\n');
  git(root, 'commit', '-qam', 'Push remote update');
  await operate(root, { kind: 'push' });
  assert.equal(git(pushBare, 'rev-parse', 'refs/heads/review/topic'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(bare, 'rev-parse', 'refs/heads/review/topic'), nextTip);
  assert.equal(branchUpstreamLabel(await repositoryInfo(root), 'local/pr.checkout', true), 'file://' + pushBare + '/review/topic');
});

test('tracking references can be added, changed and removed without switching branches or changing commits', async t => {
  const { git, root, bare } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'Initial');
  const tip = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', 'HEAD:main', 'HEAD:feature/topic');
  git(root, 'branch', 'local/topic');
  const edit = (upstream: string | null, expectedTip = tip) => editLocalBranch(root, 'local/topic', expectedTip, { kind: 'tracking', upstream });
  await edit('refs/remotes/origin/feature/topic');
  assert.equal((await repositoryInfo(root)).localUpstreams['local/topic'], 'refs/remotes/origin/feature/topic');
  assert.equal(git(root, 'config', 'branch.local/topic.merge'), 'refs/heads/feature/topic');
  // Remote names and branch names may both contain slashes.
  git(root, 'remote', 'add', 'team/review', bare);
  git(root, 'fetch', '-q', 'team/review');
  await edit('refs/remotes/team/review/main');
  assert.equal(git(root, 'config', 'branch.local/topic.remote'), 'team/review');
  assert.equal((await repositoryInfo(root)).localUpstreams['local/topic'], 'refs/remotes/team/review/main');
  await assert.rejects(edit('refs/heads/local/topic'), /Choose an existing/);
  await assert.rejects(edit('refs/remotes/origin/missing'), /Choose an existing/);
  await assert.rejects(edit('HEAD'), /Choose an existing/);
  await edit('refs/heads/main');
  assert.equal(git(root, 'config', 'branch.local/topic.remote'), '.');
  assert.equal((await repositoryInfo(root)).localUpstreams['local/topic'], 'refs/heads/main');
  await edit(null);
  assert.equal((await repositoryInfo(root)).localUpstreams['local/topic'], undefined);
  // Replace a direct PR upstream, including its explicit push destination.
  const configureFork = () => {
    git(root, 'config', 'branch.local/topic.remote', 'file://' + bare);
    git(root, 'config', 'branch.local/topic.merge', 'refs/heads/feature/topic');
    git(root, 'config', 'branch.local/topic.pushRemote', 'file://' + bare);
  };
  configureFork();
  await edit('refs/remotes/origin/main');
  assert.equal((await repositoryInfo(root)).directUpstreams?.['local/topic'], undefined);
  assert.equal(git(root, 'config', 'branch.local/topic.remote'), 'origin');
  assert.throws(() => git(root, 'config', '--get', 'branch.local/topic.pushRemote'));
  configureFork();
  await edit(null);
  assert.equal((await repositoryInfo(root)).directUpstreams?.['local/topic'], undefined);
  assert.throws(() => git(root, 'config', '--get', 'branch.local/topic.remote'));
  assert.throws(() => git(root, 'config', '--get', 'branch.local/topic.pushRemote'));
  // Stale UI selections cannot change a branch after its tip has moved.
  git(root, 'commit', '--allow-empty', '-qm', 'Another commit');
  git(root, 'branch', '-f', 'local/topic', 'HEAD');
  await assert.rejects(edit('refs/remotes/origin/main'), /branch tip changed/);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(git(root, 'rev-parse', 'local/topic'), git(root, 'rev-parse', 'HEAD'));
});

test('force push rewrites only the selected upstream and rejects remote changes since fetch', async t => {
  const { dir, git, root, bare, identity, write } = setup(t);
  write('file', 'base\n');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'Base');
  git(root, 'push', '-qu', 'origin', 'HEAD:release');
  git(root, 'push', '-q', 'origin', 'HEAD:untouched');
  const base = git(root, 'rev-parse', 'HEAD');
  write('file', 'original\n');
  git(root, 'commit', '-qam', 'Original');
  await operate(root, { kind: 'push' });
  write('file', 'rewritten\n');
  git(root, 'commit', '--amend', '-qam', 'Rewritten');
  const rewritten = git(root, 'rev-parse', 'HEAD');
  await assert.rejects(operate(root, { kind: 'push' }));
  git(root, 'switch', '-qc', 'other', base);
  const previousRemote = git(bare, 'rev-parse', 'refs/heads/release');
  let prompts = 0;
  const decline = async (details: { branch: string; remote: string; destination: string; rejected: boolean }) => {
    prompts++;
    assert.deepEqual(details, { branch: 'main', remote: 'origin', destination: 'refs/heads/release', rejected: true });
    return false;
  };
  assert.equal(await operate(root, { kind: 'push', branch: 'main' }, false, decline), null);
  assert.equal(prompts, 1);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), previousRemote);
  assert.equal(await operate(root, { kind: 'push', branch: 'main', force: true }, false, async details => {
    assert.equal(details.rejected, false);
    return false;
  }), null);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), previousRemote);
  await assert.rejects(operate(root, { kind: 'push', branch: 'main', force: true }), /requires confirmation/);
  await assert.rejects(operate(root, { kind: 'push', branch: 'main', force: true }, false, async () => {
    git(root, 'branch', '-f', 'main', base);
    return true;
  }), /branch or its upstream changed/);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), previousRemote);
  git(root, 'branch', '-f', 'main', rewritten);
  // Force-push a branch without switching to it, respecting its differently named upstream.
  await operate(root, { kind: 'push', branch: 'main' }, false, async details => {
    assert.equal(details.rejected, true);
    return true;
  });
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), rewritten);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/untouched'), base);
  assert.equal(git(root, 'branch', '--show-current'), 'other');
  await operate(root, { kind: 'push', branch: 'main' }, false, async () => {
    assert.fail('A successful normal push must not prompt for force push.');
  });
  git(root, 'remote', 'set-url', 'origin', join(dir, 'missing.git'));
  await assert.rejects(operate(root, { kind: 'push', branch: 'main' }, false, async () => {
    assert.fail('An unrelated push failure must not offer a force push.');
  }), /does not appear to be a git repository/);
  git(root, 'remote', 'set-url', 'origin', bare);
  await assert.rejects(operate(root, { kind: 'push', branch: 'other', remote: 'origin', force: true }), /requires an upstream/);

  const peer = join(dir, 'peer');
  git(dir, 'clone', '-q', '--branch', 'release', bare, peer);
  identity(peer);
  writeFileSync(join(peer, 'file'), 'peer update\n');
  git(peer, 'commit', '-qam', 'Peer update');
  git(peer, 'push', '-q');
  const peerTip = git(peer, 'rev-parse', 'HEAD');
  await assert.rejects(operate(root, { kind: 'push', branch: 'main', force: true }, false, async () => true), /stale info|rejected/);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), peerTip);
  git(root, 'fetch', '-q', 'origin');
  await operate(root, { kind: 'push', branch: 'main', force: true }, false, async () => true);
  assert.equal(git(bare, 'rev-parse', 'refs/heads/release'), rewritten);
  git(root, 'update-ref', '-d', 'refs/remotes/origin/release');
  await assert.rejects(operate(root, { kind: 'push', branch: 'main', force: true }), /Fetch the upstream/);
});

test('selected branches fast-forward and push only eligible tips to their own upstreams', async t => {
  const { root, dir, bare, git, write } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', 'main', 'HEAD:to-push');
  git(root, 'branch', '--set-upstream-to=origin/main', 'main');
  git(root, 'commit', '--allow-empty', '-qm', 'next');
  const tip = git(root, 'rev-parse', 'HEAD');
  git(root, 'push', '-q', 'origin', 'main');
  for (const name of ['topic/behind', 'stale', 'occupied']) {
    git(root, 'branch', '--track', name, 'origin/main');
    git(root, 'branch', '-f', name, base);
  }
  git(root, 'worktree', 'add', '-q', join(dir, 'other'), 'occupied');
  git(root, 'branch', '--track', 'ahead', 'origin/to-push');
  git(root, 'branch', '-f', 'ahead', tip);
  git(root, 'branch', 'untracked');
  git(root, 'switch', '-qc', 'diverged', base);
  git(root, 'commit', '--allow-empty', '-qm', 'different');
  git(root, 'commit', '--allow-empty', '-qm', 'another local commit');
  git(root, 'branch', '--set-upstream-to=origin/main');
  git(root, 'switch', '-q', 'main');
  write('dirty', 'keep');
  const states = await localBranchStatus(root, tip);
  const selected = (name: string) => ({ name, ...states['refs/heads/' + name] });
  assert.deepEqual(selected('topic/behind').counts, { ahead: 0, behind: 1 });
  assert.deepEqual(selected('ahead').counts, { ahead: 1, behind: 0 });
  assert.deepEqual(selected('diverged').counts, { ahead: 2, behind: 1 });
  assert.deepEqual(selected('main').counts, { ahead: 0, behind: 0 });
  assert.equal(selected('untracked').counts, undefined);
  assert.equal(selected('topic/behind').sync, 'fastForward');
  assert.equal(selected('ahead').sync, 'push');
  for (const name of ['occupied', 'main', 'untracked', 'diverged']) assert.equal(selected(name).sync, undefined);
  git(root, 'branch', '-f', 'stale', tip);
  const sync = (action: 'fastForward' | 'push', names: string[]) =>
    applyBranchSelection(root, action, names.map(selected), async () => assert.fail(), () => true);
  const ff = await sync('fastForward', ['stale', 'topic/behind', 'occupied']);
  assert.deepEqual(ff?.completed, ['topic/behind']);
  assert.equal(ff?.errors.length, 2);
  assert.equal(git(root, 'rev-parse', 'topic/behind'), tip);
  assert.equal(git(root, 'rev-parse', 'occupied'), base);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(git(root, 'status', '--porcelain'), '?? dirty');
  assert.deepEqual(await sync('push', ['ahead']), { completed: ['ahead'], errors: [] });
  assert.equal(git(bare, 'rev-parse', 'refs/heads/to-push'), tip);
  assert.equal(git(bare, 'branch', '--list', 'ahead'), '');
});

test('bulk deletion confirms names and unmerged tips together and keeps branches that subsequently move', async t => {
  const { root, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  git(root, 'branch', 'merged');
  git(root, 'branch', 'moved');
  git(root, 'switch', '-qc', 'unique');
  git(root, 'commit', '--allow-empty', '-qm', 'unique tip');
  git(root, 'switch', '-q', 'main');
  const branches = ['merged', 'moved', 'unique'].map(name => ({ name, tip: git(root, 'rev-parse', name), upstream: '' }));
  const cancel = await applyBranchSelection(root, 'delete', branches, async (details, force) => {
    assert.equal(force, true);
    assert.deepEqual(details.slice(0, 2), ['merged', 'moved']);
    assert.match(details[2], /unique.*unmerged.*commits may be lost/);
    return false;
  }, () => true);
  assert.equal(cancel, null);
  for (const { name, tip } of branches) assert.equal(git(root, 'rev-parse', name), tip);
  const result = await applyBranchSelection(root, 'delete', branches, async () => {
    git(root, 'branch', '-f', 'moved', 'unique');
    return true;
  }, () => true);
  assert.deepEqual(result?.completed, ['merged', 'unique']);
  assert.match(result!.errors[0], /moved.*tip changed/);
  assert.equal(git(root, 'rev-parse', 'moved'), branches[2].tip);
  assert.deepEqual((await repositoryInfo(root)).localBranches, ['main', 'moved']);
});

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

test('new local branch uses the chosen tip without switching or overwriting existing branches', async t => {
  const { root, git } = setup(t);
  git(root, 'commit', '-qm', 'base', '--allow-empty');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'commit', '-qm', 'next', '--allow-empty');
  await createLocalBranch(root, 'topic/new', base);
  assert.equal(git(root, 'rev-parse', 'refs/heads/topic/new'), base);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  await assert.rejects(createLocalBranch(root, 'topic/new', git(root, 'rev-parse', 'HEAD')), /already exists/);
  await assert.rejects(createLocalBranch(root, '-option', base), /valid Git branch name/);
  assert.equal(git(root, 'rev-parse', 'refs/heads/topic/new'), base);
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

test('opt-in checkout auto-stash carries staged, unstaged, and untracked edits to a new tracking branch', async t => {
  const { root, git, write } = setup(t);
  const middle = '\nunchanged'.repeat(12) + '\n';
  write('file', 'base' + middle + 'old\n');
  git(root, 'add', 'file');
  git(root, 'commit', '-qm', 'base');
  git(root, 'switch', '-qc', 'source');
  write('file', 'upstream' + middle + 'old\n');
  git(root, 'commit', '-qam', 'remote edit');
  git(root, 'push', '-q', 'origin', 'HEAD:refs/heads/topic');
  git(root, 'switch', '-q', 'main');
  write('earlier', 'existing stash');
  git(root, 'stash', 'push', '-u', '-m', 'earlier stash');
  const older = git(root, 'rev-parse', 'refs/stash');
  write('file', 'base' + middle + 'staged\n');
  git(root, 'add', 'file');
  write('file', 'base' + middle + 'working\n');
  write('new file', 'untracked');
  const checkout = { kind: 'checkout', remote: 'origin', branch: 'topic' } as const;
  await assert.rejects(operate(root, checkout), /overwritten|local changes/i);
  await operate(root, checkout, true);
  assert.equal(git(root, 'branch', '--show-current'), 'topic');
  assert.equal(git(root, 'show', ':file'), 'upstream' + middle + 'staged');
  assert.equal(readFileSync(join(root, 'file'), 'utf8'), 'upstream' + middle + 'working\n');
  assert.equal(readFileSync(join(root, 'new file'), 'utf8'), 'untracked');
  assert.equal(git(root, 'stash', 'list', '--format=%H'), older);
});

test('a checkout conflict retains the exact auto-stash and identifies the completed switch', async t => {
  const { root, git, write } = setup(t);
  write('file', 'base\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'base');
  git(root, 'switch', '-qc', 'topic');
  write('file', 'topic\n'); git(root, 'commit', '-qam', 'topic');
  git(root, 'switch', '-q', 'main');
  write('file', 'my work\n');
  await assert.rejects(operate(root, { kind: 'checkout', branch: 'topic' }, true), error => {
    const oid = git(root, 'rev-parse', 'refs/stash');
    assert.match(String(error), /Switch branch completed/);
    assert.ok(String(error).includes(oid));
    assert.equal(git(root, 'show', oid + ':file'), 'my work');
    return true;
  });
  assert.equal(git(root, 'branch', '--show-current'), 'topic');
  assert.match(git(root, 'status', '--porcelain'), /UU file/);
});

test('manual stash inspection, rename, apply and pop preserve the index and untracked files', async t => {
  const { root, git, write } = setup(t);
  write('tracked', 'base');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'base');
  assert.deepEqual(await listStashes(root), []);
  await assert.rejects(createStash(root, ''), /No new stash/);
  write('tracked', 'index');
  git(root, 'add', 'tracked');
  write('tracked', 'working');
  write('new file', 'untracked');
  await createStash(root, 'earlier draft');
  assert.equal(git(root, 'status', '--porcelain'), '');
  const [older] = await listStashes(root);
  write('other', 'second'); await createStash(root, 'other draft');
  const [other, original] = await listStashes(root);
  await assert.rejects(editStash(root, 'delete', older), /stash list changed/);
  const changes = await files(root, original.oid, true);
  const thirdParent = git(root, 'rev-parse', original.oid + '^3');
  assert.deepEqual(changes.map(c => c.path), ['new file', 'tracked']);
  assert.match(await diff(root, changes[0], original.oid, thirdParent), /\+untracked/);
  assert.match(await diff(root, changes[1], original.oid, thirdParent), /\+working/);
  await editStash(root, 'rename', original, 'renamed draft');
  const [renamed, preserved] = await listStashes(root);
  assert.equal(renamed.message, 'renamed draft');
  assert.equal(preserved.oid, other.oid);
  assert.equal(git(root, 'show', '-s', '--format=%T %P', renamed.oid), git(root, 'show', '-s', '--format=%T %P', older.oid));
  assert.deepEqual(await files(root, renamed.oid, true), changes);
  await editStash(root, 'rename', renamed, 'top entry');
  const [top, remaining] = await listStashes(root);
  await editStash(root, 'apply', top);
  assert.equal(git(root, 'show', ':tracked'), 'index');
  assert.equal(readFileSync(join(root, 'tracked'), 'utf8'), 'working');
  assert.equal(readFileSync(join(root, 'new file'), 'utf8'), 'untracked');
  assert.equal((await listStashes(root)).length, 2);
  await editStash(root, 'pop', remaining);
  assert.equal(readFileSync(join(root, 'other'), 'utf8'), 'second');
  assert.deepEqual(await listStashes(root), [top]);
  await editStash(root, 'delete', top);
  assert.deepEqual(await listStashes(root), []);
});

test('history, targeted pages and search include older stashes and their saved file contents', async t => {
  const { root, git, write } = setup(t);
  mkdirSync(join(root, 'docs'));
  write('docs/tracked', 'base');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'base');
  write('docs/tracked', 'older tracked');
  write('docs/new [1]', 'older untracked');
  await createStash(root, 'older stash needle');
  write('docs/tracked', 'newer tracked');
  git(root, 'stash', 'push', '-m', 'newer stash');
  const [newer, older] = await listStashes(root);
  for (const order of ['date', 'topological'] as const) {
    const all = (await history(root, 100, undefined, 0, order)).commits;
    for (const entry of [older, newer]) {
      assert.equal(all.filter(c => c.hash === entry.oid).length, 1);
      const stash = all.find(c => c.hash === entry.oid)!;
      assert.equal(stash.historyKind, 'stash');
      for (const snapshot of stash.parents.slice(1)) {
        assert.equal(all.find(c => c.hash === snapshot)?.historyKind, 'stashSnapshot');
      }
      const window = await history(root, 1, entry.oid, 0, order);
      assert.equal(window.commits[0].hash, entry.oid);
      assert.equal(window.offset, all.findIndex(c => c.hash === entry.oid));
      assert.deepEqual((await history(root, 100, undefined, window.offset + 1, order)).commits, all.slice(window.offset + 1));
    }
  }
  const matches = [];
  for await (const match of searchCommits(root, 'older stash needle', new AbortController().signal)) matches.push(match.hash);
  assert.deepEqual(matches, [older.oid]);
  const parent = git(root, 'rev-parse', older.oid + '^3');
  const rootEntries = await snapshotEntries(root, older.oid, '', parent);
  assert.deepEqual(rootEntries.map(e => e.name), ['docs']);
  const listing = await snapshotEntries(root, older.oid, 'docs', parent);
  assert.deepEqual(listing.map(e => e.name), ['new [1]', 'tracked']);
  assert.deepEqual(await snapshotPreview(root, listing[0].sourceHash!, 'docs/new [1]'), { text: 'older untracked' });
  assert.deepEqual((await files(root, newer.oid, true)).map(c => c.path), ['docs/tracked']);
  await editStash(root, 'delete', older);
  assert.ok(!(await history(root, 100)).commits.some(c => c.hash === older.oid));
});

test('a conflicting pop keeps the selected stash', async t => {
  const { root, git, write } = setup(t);
  write('file', 'base'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'base');
  write('file', 'stashed'); await createStash(root, 'keep on conflict');
  write('file', 'different'); git(root, 'commit', '-qam', 'new base');
  const [entry] = await listStashes(root);
  await assert.rejects(editStash(root, 'pop', entry), /stash was kept/);
  assert.deepEqual(await listStashes(root), [entry]);
});

test('auto-stash reapplies its own edits when a linked worktree creates a newer stash', async t => {
  const { root, dir, git, write } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  const linked = join(dir, 'linked');
  git(root, 'worktree', 'add', '-qb', 'topic', linked);
  write('mine', 'mine');
  await assert.rejects(withAutoStash(root, 'Pull', async () => {
    assert.equal(existsSync(join(root, 'mine')), false);
    writeFileSync(join(linked, 'other'), 'theirs');
    return git(linked, 'stash', 'push', '-u', '-m', 'other worktree');
  }), /Local changes were reapplied/);
  assert.equal(readFileSync(join(root, 'mine'), 'utf8'), 'mine');
  assert.equal(existsSync(join(root, 'other')), false);
  assert.match(git(root, 'stash', 'list', '-1'), /other worktree/);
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
  const cached = await repositoryInfo(root);
  const snapshot = (await localBranchStatus(root, cached.head))['refs/heads/topic'];
  assert.deepEqual(snapshot.counts, { ahead: 0, behind: 0 });
  assert.equal(localBranchActions(cached, 'topic', snapshot, undefined, undefined).pull.enabled, true);
  await assert.rejects(operate(root, { kind: 'pull', branch: 'main' }), /checked-out branch changed/);
  write('notes', 'staged');
  git(root, 'add', 'notes');
  write('notes', 'working');
  await operate(root, { kind: 'pull', branch: 'topic' }, true);
  assert.equal(git(root, 'show', ':notes'), 'staged');
  assert.equal(readFileSync(join(root, 'notes'), 'utf8'), 'working');
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(peer, 'rev-parse', 'HEAD'));
  write('local', 'separate');
  await mutate(root, 'stage'); await operate(root, { kind: 'commit', message: 'local divergence' });
  const local = git(root, 'rev-parse', 'HEAD');
  writeFileSync(join(peer, 'topic'), 'again');
  git(peer, 'commit', '-qam', 'remote divergence'); git(peer, 'push', '-q');
  write('draft', 'keep after failed pull');
  await assert.rejects(operate(root, { kind: 'pull' }, true), /fast.forward/i);
  assert.equal(readFileSync(join(root, 'draft'), 'utf8'), 'keep after failed pull');
  assert.equal(git(root, 'stash', 'list'), '');
  assert.equal(git(root, 'rev-parse', 'HEAD'), local);
  await assert.rejects(operate(root, { kind: 'push' }));
  assert.equal(git(bare, 'rev-parse', 'refs/heads/topic'), git(peer, 'rev-parse', 'HEAD'));
});

test('check out and pull fast-forwards a branch before switching and leaves a diverged branch alone', async t => {
  const { root, bare, dir, git, identity, write } = setup(t);
  write('main', 'start');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'base'); git(root, 'push', '-qu', 'origin', 'main');
  git(root, 'switch', '-qc', 'topic'); git(root, 'push', '-qu', 'origin', 'topic'); git(root, 'switch', '-q', 'main');
  const peer = join(dir, 'peer');
  git(dir, 'clone', '-q', '--branch', 'topic', bare, peer); identity(peer);
  writeFileSync(join(peer, 'topic'), 'new'); git(peer, 'add', '.'); git(peer, 'commit', '-qm', 'remote'); git(peer, 'push', '-q');

  const noop = () => {};
  const menu = async (branch: string) => {
    const info = await repositoryInfo(root);
    return commitReferenceMenus(info.branchTips['refs/heads/' + branch], { info, busy: false, branchStates: new Map(),
      execute: noop, copy: noop, pullRequest: noop, editBranch: noop, deleteReference: noop,
      checkoutTag: noop, createBranch: noop, comparisonItems: () => [], integrationItems: () => [] })
      .find(item => item.label === 'Local branch: ' + branch)!.children!.flat().map(item => item.label);
  };
  // Not offered for the checked-out branch.
  assert.equal((await menu('main')).includes('Check out and pull from origin'), false);
  assert.ok((await menu('topic')).includes('Check out and pull from origin'));

  await operate(root, { kind: 'checkout', branch: 'topic', pull: true });
  assert.equal(git(root, 'branch', '--show-current'), 'topic');
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(peer, 'rev-parse', 'HEAD'));

  // A branch that is only ahead keeps its local commits.
  write('local', 'ahead'); git(root, 'add', '.'); git(root, 'commit', '-qm', 'ahead');
  const ahead = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', 'main');
  await operate(root, { kind: 'checkout', branch: 'topic', pull: true });
  assert.equal(git(root, 'rev-parse', 'HEAD'), ahead);

  // Diverged: nothing moves and the checkout stays put.
  git(root, 'switch', '-q', 'main');
  writeFileSync(join(peer, 'topic'), 'diverged'); git(peer, 'commit', '-qam', 'diverged'); git(peer, 'push', '-q');
  await assert.rejects(operate(root, { kind: 'checkout', branch: 'topic', pull: true }), /diverged/);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(git(root, 'rev-parse', 'topic'), ahead);

  // Direct URL upstreams have no tracking ref to read the fetched tip from.
  git(root, 'branch', '-q', 'pr', 'main');
  git(root, 'config', 'branch.pr.remote', 'file://' + bare);
  git(root, 'config', 'branch.pr.merge', 'refs/heads/topic');
  git(root, 'branch', '-qf', 'pr', git(peer, 'rev-parse', 'HEAD~1'));
  await operate(root, { kind: 'checkout', branch: 'pr', pull: true });
  assert.equal(git(root, 'branch', '--show-current'), 'pr');
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(peer, 'rev-parse', 'HEAD'));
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
  for (const order of ['date', 'topological'] as const) {
    const full = await history(root, 100, undefined, 0, order);
    let window = await history(root, 5, oldTip, 0, order);
    assert.ok(window.offset > 0);
    while (window.offset > 0) {
      const request = historyPageRequest(window, 'newer', 7, 100)!;
      const newer = await history(root, request.limit, undefined, request.offset, order);
      const merged = mergeHistoryPage(window, newer, 'newer');
      assert.ok(merged);
      window = merged;
    }
    assert.deepEqual(window.commits, full.commits);
    assert.equal(window.hasMore, false);
  }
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
  assert.deepEqual(graphTagLabels(await repositoryInfo(root)).get(base), ['v1']);
  assert.equal((await history(root, 1)).commits[0].refs, '');
  git(root, 'commit', '--allow-empty', '-qm', 'ahead');
  const ahead = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '--detach', base);
  labels = graphBranchLabels(await repositoryInfo(root));
  assert.deepEqual(labels.get(ahead), [{ ref: 'refs/heads/main', text: 'main' }]);
  assert.deepEqual(labels.get(base)?.map(label => label.text), ['HEAD', 'origin/extra', 'origin/release/base']);
});

test('tag refs resolve lightweight, annotated and nested tags to commits and skip non-commit tags', async t => {
  const { root, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'tagged commit');
  const hash = git(root, 'rev-parse', 'HEAD');
  git(root, 'tag', 'release/v1');
  git(root, 'tag', '-a', 'v2,preview', '-m', 'annotated');
  git(root, 'tag', '-a', 'nested', 'v2,preview', '-m', 'nested');
  git(root, 'tag', 'tree', 'HEAD^{tree}');
  git(root, 'tag', '-a', 'annotated-tree', 'HEAD^{tree}', '-m', 'tree');
  const info = await repositoryInfo(root);
  assert.deepEqual({ ...info.tags }, { nested: hash, 'release/v1': hash, 'v2,preview': hash });
  assert.deepEqual(graphTagLabels(info).get(hash), ['nested', 'release/v1', 'v2,preview']);
  assert.ok(!Object.keys(info.branchTips).some(ref => ref.startsWith('refs/tags/')));
  git(root, 'tag', '-d', 'release/v1');
  assert.equal((await repositoryInfo(root)).tags['release/v1'], undefined);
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
  assert.deepEqual(alphabetical.leading.map(n => n.label), ['zulu', 'alpha', 'main']);
  assert.deepEqual(reverse.leading.map(n => n.label), ['zulu', 'main', 'alpha']);
  assert.deepEqual(reverse.locals.map(n => n.label), ['feat']);
  assert.deepEqual(reverse.locals[0].children?.map(n => n.label), ['two', 'one']);
  assert.deepEqual(reverse.remotes.map(n => n.label), ['second', 'origin']);
  const used = await branchActivity(root, 'recent');
  assert.ok(used['refs/heads/zulu'] > used['refs/heads/feat/two']);
  const recent = buildBranchTree(info, pins, 'recent', used);
  assert.equal(recent.leading[0].name, 'zulu');
  assert.deepEqual(recent.locals[0].children?.map(n => n.label), ['two', 'one']);
  assert.deepEqual(recent.remotes.map(n => n.label), ['second', 'origin']);
  const dates = await branchActivity(root, 'commit');
  assert.equal(dates['refs/heads/feat/two'], Number(git(root, 'show', '-s', '--format=%ct', 'feat/two')));
  dates['refs/heads/feat/one']++;
  const newest = buildBranchTree(info, pins, 'commit', dates);
  assert.equal(newest.leading[0].name, 'zulu');
  assert.deepEqual(newest.locals.map(n => n.label), ['feat']);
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
    assert.equal(labels.get('refs/heads/' + name)?.snapshot?.counts, undefined);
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

test('select merged branches skips live upstreams, default branches and worktrees', async t => {
  const { root, bare, dir, git } = setup(t);
  git(root, 'commit', '--allow-empty', '-qm', 'base');
  git(root, 'config', 'init.defaultBranch', 'trunk');
  git(root, 'switch', '-qc', 'current');
  git(root, 'remote', 'add', 'team/fork', bare);
  for (const name of ['release/stable', 'trunk', 'master', 'merged', 'occupied']) git(root, 'branch', name);
  git(root, 'worktree', 'add', '-q', join(dir, 'other'), 'occupied');
  git(root, 'update-ref', 'refs/remotes/team/fork/release/stable', 'HEAD');
  git(root, 'symbolic-ref', 'refs/remotes/team/fork/HEAD', 'refs/remotes/team/fork/release/stable');
  git(root, 'branch', '--track', 'published', 'team/fork/release/stable');
  git(root, 'branch', '--track', 'local-upstream', 'merged');
  git(root, 'update-ref', 'refs/remotes/origin/old', 'HEAD');
  git(root, 'branch', '--track', 'pruned', 'origin/old');
  git(root, 'update-ref', '-d', 'refs/remotes/origin/old');

  const info = await repositoryInfo(root);
  const states = describeBranches(info, await localBranchStatus(root, info.head));
  assert.deepEqual(info.localBranches.filter(name => canSelectMergedBranch(states.get('refs/heads/' + name))),
    ['merged', 'pruned']);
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
  // Populate the remotes from their side so no local tracking refs are updated.
  // Pushing by path can update tracking refs when the path matches a remote URL.
  git(bare, 'fetch', '-q', root, 'HEAD:refs/heads/one');
  git(second, 'fetch', '-q', root, 'HEAD:refs/heads/two');
  assert.deepEqual((await repositoryInfo(root)).remoteBranches, []);
  await operate(root, { kind: 'fetchAll' });
  assert.equal(git(root, 'rev-parse', 'refs/remotes/origin/one'), head);
  assert.equal(git(root, 'rev-parse', 'refs/remotes/second/two'), head);
});
