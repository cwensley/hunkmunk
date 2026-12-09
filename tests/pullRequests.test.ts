import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBranchPullRequest, prepareBranchPullRequest, pullRequestUrl } from '../src/pullRequests';
import { remoteRepository, remoteWebsite, remoteWebsites } from '../src/remoteWebsites';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-pr-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Author');
  git('config', 'user.email', 'author@example.test');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'protocol.https.allow', 'never');
  git('commit', '--allow-empty', '-qm', 'base');
  git('branch', 'feature/local');
  git('remote', 'add', 'origin', 'git@github.com:team/project.git');
  git('remote', 'set-url', '--push', 'origin', 'https://github.com/fork/project.git');
  return { root, git };
}

test('PR links translate SSH and HTTPS remotes and encode source branches', () => {
  const source = 'feature/a&b#é';
  const encoded = encodeURIComponent(source);
  assert.equal(pullRequestUrl('git@github.com:team/project.git', source), `https://github.com/team/project/compare/${encoded}?expand=1`);
  assert.equal(pullRequestUrl('ssh://git@ssh.github.com:443/team/project.git', source), `https://github.com/team/project/compare/${encoded}?expand=1`);
  assert.equal(pullRequestUrl('https://token@github.com/team/project.git?secret=value', source), `https://github.com/team/project/compare/${encoded}?expand=1`);
  assert.equal(pullRequestUrl('ssh://git@gitlab.example.com:2222/team/sub/project.git', source), `https://gitlab.example.com/team/sub/project/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encoded}`);
  assert.equal(pullRequestUrl('git@bitbucket.org:team/project.git', source), `https://bitbucket.org/team/project/pull-requests/new?source=${encoded}`);
  assert.equal(pullRequestUrl('git@ssh.dev.azure.com:v3/org/project/repo', source), `https://dev.azure.com/org/project/_git/repo/pullrequestcreate?sourceRef=${encoded}`);
  assert.equal(pullRequestUrl('https://org@dev.azure.com/org/project/_git/repo', source), `https://dev.azure.com/org/project/_git/repo/pullrequestcreate?sourceRef=${encoded}`);
  for (const remote of ['/local/repository', 'file:///tmp/repo', 'https://unknown.example/team/repo.git', 'javascript:alert(1)']) {
    assert.throws(() => pullRequestUrl(remote, source), /support/);
  }
});

test('publishing plans use the selected branch and push URL, then honor differently named upstreams', async t => {
  const { root, git } = setup(t);
  let plan = await prepareBranchPullRequest(root, { branch: 'feature/local', remote: 'origin', push: true });
  assert.equal(plan.url, 'https://github.com/fork/project/compare/feature%2Flocal?expand=1');
  await assert.rejects(prepareBranchPullRequest(root, { branch: 'feature/local' }), /Publish this branch/);
  git('config', 'branch.feature/local.remote', 'origin');
  git('config', 'branch.feature/local.merge', 'refs/heads/review/remote');
  plan = await prepareBranchPullRequest(root, { branch: 'feature/local' });
  assert.equal(plan.url, 'https://github.com/fork/project/compare/review%2Fremote?expand=1');
  let opened = '';
  await openBranchPullRequest(root, { branch: 'feature/local' }, async url => { opened = url; return true; });
  assert.equal(opened, plan.url);
  assert.equal(git('branch', '--show-current'), 'main');
  await assert.rejects(prepareBranchPullRequest(root, { branch: 'feature/local', remote: 'other', push: true }), /different upstream/);
  git('update-ref', 'refs/remotes/origin/review/remote', 'HEAD');
  assert.equal((await prepareBranchPullRequest(root, { branch: 'review/remote', remote: 'origin', remoteBranch: true })).url, plan.url);
});

test('failed pushes and unsupported destinations never open the browser', async t => {
  const { root, git } = setup(t);
  let opened = false;
  const open = async () => { opened = true; return true; };
  await assert.rejects(openBranchPullRequest(root, { branch: 'feature/local', remote: 'origin', push: true }, open), /not allowed/);
  assert.equal(opened, false);
  assert.throws(() => git('config', '--get', 'branch.feature/local.remote'));
  git('remote', 'set-url', '--push', 'origin', 'https://unsupported.example/team/repo.git');
  await assert.rejects(openBranchPullRequest(root, { branch: 'feature/local', remote: 'origin', push: true }, open), /support/);
  assert.equal(opened, false);
  git('remote', 'set-url', '--push', 'origin', 'https://github.com/team/repo.git');
  git('remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/team/other.git');
  await assert.rejects(prepareBranchPullRequest(root, { branch: 'feature/local', remote: 'origin', push: true }), /multiple push URLs/);
});

test('remote website links open each fetch repository independently from push destinations', async t => {
  const { root, git } = setup(t);
  git('remote', 'add', 'upstream', 'https://user:password@github.com/parent/project.git?token=secret');
  git('remote', 'add', 'gitlab', 'git@gitlab.com:team/sub/project.git');
  git('remote', 'add', 'local', '/tmp/local-repo');
  const websites = await remoteWebsites(root);
  assert.deepEqual(websites.origin, { url: 'https://github.com/team/project', provider: 'GitHub' });
  assert.deepEqual(websites.upstream, { url: 'https://github.com/parent/project', provider: 'GitHub' });
  assert.deepEqual(websites.gitlab, { url: 'https://gitlab.com/team/sub/project', provider: 'GitLab' });
  assert.equal(websites.local, undefined);
  assert.deepEqual(await remoteWebsite(root, 'upstream'), websites.upstream);
  git('remote', 'set-url', 'origin', 'ssh://git@ssh.github.com:443/new-owner/new-repo.git');
  assert.equal((await remoteWebsite(root, 'origin')).url, 'https://github.com/new-owner/new-repo');
  git('remote', 'remove', 'upstream');
  await assert.rejects(remoteWebsite(root, 'upstream'), /configured remote/);
  assert.deepEqual(remoteRepository('ssh://git@github.example.com:2222/team/project.git'),
    { url: 'https://github.example.com/team/project', provider: 'GitHub' });
});
