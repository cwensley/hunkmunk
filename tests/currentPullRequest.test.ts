import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPullRequestUrl, lookupCurrentPullRequest, openCurrentPullRequest } from '../src/currentPullRequest';

const metadata = { number: 42, url: 'https://github.com/base/project/pull/42', headRefName: 'feature/topic',
  headRepository: { name: 'project' }, headRepositoryOwner: { login: 'contributor' } };
const branch = 'review/local';
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-current-pr-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgSign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
  git('commit', '--allow-empty', '-qm', 'Initial');
  git('switch', '-qc', branch);
  git('remote', 'add', 'origin', 'git@github.com:contributor/project.git');
  git('config', `branch.${branch}.remote`, 'https://github.com/contributor/project.git');
  git('config', `branch.${branch}.merge`, 'refs/heads/feature/topic');
  return { root, git, lookup: (value: unknown = metadata) => lookupCurrentPullRequest(root, branch, async () => JSON.stringify(value)) };
}

test('current PR lookup uses direct fork tracking and opens the base repository PR, even with a renamed local branch', async t => {
  const { root, lookup, git } = fixture(t);
  const pr = await lookup();
  assert.deepEqual(pr, { branch, number: 42, url: metadata.url });
  git('config', `branch.${branch}.remote`, 'origin');
  assert.deepEqual(await lookup(), pr);
  let opened = '';
  await openCurrentPullRequest(root, pr!, async url => { opened = url; return true; });
  assert.equal(opened, metadata.url);
});

test('a PR on another branch, fork, or GitHub host is not offered for this checkout', async t => {
  const { lookup } = fixture(t);
  assert.equal(await lookup({ ...metadata, headRefName: 'unrelated' }), undefined);
  assert.equal(await lookup({ ...metadata, headRepositoryOwner: { login: 'other-contributor' } }), undefined);
  assert.equal(await lookup({ ...metadata, url: 'https://github.example.com/base/project/pull/42' }), undefined);
  assert.equal(await lookup({ ...metadata, headRepository: null }), undefined);
});

test('missing gh, unavailable metadata, unsupported remotes and detached HEAD omit the link without interrupting Git work', async t => {
  const { root, git, lookup } = fixture(t);
  assert.equal(await lookupCurrentPullRequest(root, branch, async () => { throw new Error('gh unavailable'); }), undefined);
  assert.equal(await lookupCurrentPullRequest(root, branch, async () => 'invalid JSON'), undefined);
  assert.equal(await lookup(null), undefined);
  git('config', `branch.${branch}.remote`, 'https://gitlab.com/contributor/project.git');
  assert.equal(await lookupCurrentPullRequest(root, branch, async () => assert.fail('Non-GitHub branches must not query gh.')), undefined);
  git('switch', '--detach', '-q');
  assert.equal(await lookup(), undefined);
});

test('switching branches during lookup or before opening cannot open a stale checkout PR', async t => {
  const { root, git, lookup } = fixture(t);
  const pr = (await lookup())!;
  assert.equal(await lookupCurrentPullRequest(root, branch, async () => {
    git('switch', '-q', 'main');
    return JSON.stringify(metadata);
  }), undefined);
  await assert.rejects(openCurrentPullRequest(root, pr, async () => assert.fail('A stale PR must not open.')), /checked-out branch changed/);
  git('switch', '-q', branch);
  await assert.rejects(openCurrentPullRequest(root, pr, async () => false), /Could not open/);
});

test('PR links require a matching number and a valid HTTPS GitHub PR URL', () => {
  assert.equal(isPullRequestUrl(metadata.url, 42), true);
  for (const url of ['javascript:alert(1)', 'http://github.com/base/project/pull/42', 'https://evil.example/base/project/pull/42',
    metadata.url + '?other=1', metadata.url + '#fragment', metadata.url + '\n', metadata.url.replace('github.com', 'token@github.com')]) {
    assert.equal(isPullRequestUrl(url, 42), false, url);
  }
  assert.equal(isPullRequestUrl(metadata.url, 43), false);
});
