import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { LocalBranchStatus, RemoteBranchActions, RemoteWebsite, RepositoryInfo } from '../src/types';
import { localBranchActions, remotePullRequestAction } from '../webview/branchActions';
import { localBranchStatus, remoteBranchActions, repositoryInfo } from '../src/operations';

function fixture(ahead: number, behind: number) {
  const info: RepositoryInfo = { head: 'local', branch: 'feature', remotes: ['origin'], upstream: 'origin/feature',
    localBranches: ['feature', 'main'], remoteBranches: [{ remote: 'origin', branch: 'feature' }], tags: {},
    localUpstreams: { feature: 'refs/remotes/origin/feature' },
    branchTips: { 'refs/heads/feature': 'local', 'refs/heads/main': 'base', 'refs/remotes/origin/feature': ahead || behind ? 'published' : 'local',
      'refs/remotes/origin/main': 'base' } };
  const state: LocalBranchStatus = { tip: 'local', upstream: 'refs/remotes/origin/feature', upstreamTip: info.branchTips['refs/remotes/origin/feature'],
    counts: { ahead, behind }, upstreamState: ahead ? 'unmerged' : 'contains', checkedOut: true, isDefaultBranch: false, mergedIntoHead: true };
  const remotes: Record<string, RemoteBranchActions> = { origin: { defaultRef: 'refs/remotes/origin/main', defaultTip: 'base', mergedTips: ['base'] } };
  const websites: Record<string, RemoteWebsite> = { origin: { url: 'https://github.com/example/project', provider: 'GitHub' } };
  const actions = () => localBranchActions(info, 'feature', state, remotes, websites);
  return { info, state, remotes, websites, actions };
}

test('sync actions distinguish ahead, behind, diverged, and up-to-date branches', () => {
  const ahead = fixture(2, 0).actions();
  assert.equal(ahead.push.enabled, true); assert.equal(ahead.pull.enabled, true); assert.equal(ahead.forcePush.enabled, false);
  const behind = fixture(0, 2).actions();
  assert.equal(behind.push.enabled, false); assert.match(behind.push.reason!, /behind/);
  assert.equal(behind.pull.enabled, true); assert.equal(behind.forcePush.enabled, true); assert.equal(behind.pushAndCreatePullRequest.enabled, false);
  const diverged = fixture(2, 2).actions();
  assert.equal(diverged.push.enabled, false); assert.equal(diverged.pull.enabled, true); assert.equal(diverged.forcePush.enabled, true);
  const current = fixture(0, 0).actions();
  assert.equal(current.push.enabled, false); assert.equal(current.pull.enabled, true); assert.equal(current.forcePush.enabled, false);
  assert.equal(current.createPullRequest.enabled, true);
});

test('pull remains available with pending, stale or missing tracking refs and only requires a committed checkout with an upstream', () => {
  const f = fixture(0, 0);
  assert.equal(localBranchActions(f.info, 'feature', undefined, undefined, undefined).pull.enabled, true);
  f.info.branchTips[f.state.upstream] = 'changed-since-snapshot';
  assert.equal(f.actions().pull.enabled, true);
  delete f.info.branchTips[f.state.upstream];
  f.state.upstreamState = 'missing'; delete f.state.counts; delete f.state.upstreamTip;
  assert.equal(f.actions().pull.enabled, true);
  delete f.info.localUpstreams.feature;
  assert.equal(f.actions().pull.enabled, false);
  f.info.localUpstreams.feature = f.state.upstream;
  f.info.branch = 'main';
  assert.equal(f.actions().pull.enabled, false);
  f.info.branch = 'feature'; delete f.info.branchTips['refs/heads/feature'];
  assert.equal(f.actions().pull.enabled, false);
});

test('a behind local branch can open a valid published PR, while push-and-create requires a valid push', () => {
  const f = fixture(0, 3);
  f.remotes.origin.mergedTips.push('local'); // Only the old local tip is already on the default branch.
  assert.equal(f.actions().createPullRequest.enabled, true);
  assert.equal(f.actions().pushAndCreatePullRequest.enabled, false);
  const ahead = fixture(2, 0);
  ahead.remotes.origin.mergedTips.push('published'); // Publish the new local commits before making a PR.
  assert.equal(ahead.actions().createPullRequest.enabled, false);
  assert.equal(ahead.actions().pushAndCreatePullRequest.enabled, true);
});

test('default branches, merged tips, and unsupported remotes do not offer pointless PR actions', () => {
  const f = fixture(2, 0);
  assert.equal(remotePullRequestAction(f.info, 'origin', 'main', f.remotes, f.websites).enabled, false);
  f.remotes.origin.mergedTips.push('published', 'local');
  assert.equal(f.actions().createPullRequest.enabled, false);
  assert.equal(f.actions().pushAndCreatePullRequest.enabled, false);
  assert.equal(f.actions().push.enabled, true); // Ordinary pushes to a default/merged branch are still valid.
  assert.equal(remotePullRequestAction(f.info, 'origin', 'feature', f.remotes, {}).enabled, false);
  f.remotes.origin.mergedTips = ['base'];
  f.remotes.origin.supportsPullRequests = true; // A separate supported push URL can differ from the fetch URL.
  assert.equal(remotePullRequestAction(f.info, 'origin', 'feature', f.remotes, {}).enabled, true);
  f.remotes.origin.supportsPullRequests = false;
  assert.equal(f.actions().createPullRequest.enabled, false);
});

test('publishing and republishing handle no upstream, missing upstream, and unborn branches', () => {
  const f = fixture(1, 0);
  delete f.info.localUpstreams.feature;
  assert.equal(f.actions().publish('origin').enabled, true);
  assert.equal(f.actions().publishAndCreatePullRequest('origin').enabled, true);
  f.remotes.origin.mergedTips.push('local');
  assert.equal(f.actions().publishAndCreatePullRequest('origin').enabled, false);
  f.info.localUpstreams.feature = f.state.upstream;
  delete f.info.branchTips[f.state.upstream];
  f.state.upstreamState = 'missing'; delete f.state.counts; delete f.state.upstreamTip;
  assert.equal(f.actions().push.enabled, true); assert.equal(f.actions().forcePush.enabled, false);
  assert.equal(f.actions().createPullRequest.enabled, false);
  delete f.info.branchTips['refs/heads/feature'];
  assert.equal(f.actions().publish('origin').enabled, false);
});

test('pending, stale, and locally tracked upstream states never enable invalid network actions', () => {
  const f = fixture(1, 0);
  assert.equal(localBranchActions(f.info, 'feature', undefined, f.remotes, f.websites).push.enabled, false);
  f.info.branchTips[f.state.upstream] = 'new-remote-tip';
  assert.equal(f.actions().push.enabled, false);
  assert.equal(f.actions().forcePush.enabled, false);
  f.info.localUpstreams.feature = f.state.upstream = 'refs/heads/main';
  f.state.upstreamTip = 'base'; f.state.counts = { ahead: 0, behind: 1 };
  assert.equal(f.actions().push.enabled, false); assert.equal(f.actions().pull.enabled, true); assert.equal(f.actions().createPullRequest.enabled, false);
  f.info.branch = 'main';
  assert.equal(f.actions().pull.enabled, false);
});

test('Git-derived PR defaults and sync snapshots remain accurate across remotes and ref changes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-action-state-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', ...args],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q', '-b', 'main'); git('commit', '--allow-empty', '-qm', 'Base');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-c', 'feature'); git('commit', '--allow-empty', '-qm', 'Feature');
  const tip = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', 'https://github.com/example/project.git');
  git('remote', 'add', 'team/review', 'https://github.com/another/project.git');
  for (const [ref, hash] of [['origin/main', base], ['origin/feature', tip], ['team/review/main', tip]]) git('update-ref', 'refs/remotes/' + ref, hash);
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('symbolic-ref', 'refs/remotes/team/review/HEAD', 'refs/remotes/team/review/main');
  git('branch', '--set-upstream-to', 'origin/feature', 'feature');
  const remotes = await remoteBranchActions(root);
  assert.equal(remotes.origin.defaultRef, 'refs/remotes/origin/main');
  assert.equal(remotes.origin.supportsPullRequests, true);
  assert.equal(remotes.origin.mergedTips.includes(tip), false);
  assert.equal(remotes['team/review'].mergedTips.includes(tip), true);
  git('remote', 'set-url', '--push', 'origin', 'https://unsupported.example/project.git');
  assert.equal((await remoteBranchActions(root)).origin.supportsPullRequests, false);
  git('remote', 'set-url', '--push', 'origin', 'https://github.com/example/project.git');
  const snapshot = (await localBranchStatus(root, tip))['refs/heads/feature'];
  assert.equal(snapshot.upstreamTip, tip);
  git('switch', 'main'); writeFileSync(join(root, 'remote-change'), 'remote'); git('add', '.'); git('commit', '-qm', 'Other change');
  git('update-ref', 'refs/remotes/origin/feature', git('rev-parse', 'HEAD'));
  const info = await repositoryInfo(root);
  const websites = fixture(0, 0).websites;
  assert.equal(localBranchActions(info, 'feature', snapshot, remotes, websites).push.enabled, false);
  const fresh = (await localBranchStatus(root, info.head))['refs/heads/feature'];
  assert.deepEqual(fresh.counts, { ahead: 1, behind: 1 });
  assert.equal(localBranchActions(info, 'feature', fresh, remotes, websites).push.enabled, false);
});
