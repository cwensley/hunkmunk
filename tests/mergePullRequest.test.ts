import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupMergePullRequest, parseMergePullRequest, submoduleMergeInstructions } from '../src/mergePullRequest';

const instructions = 'First, in each submodule, merge `release-old` into `release-new`:\n\n```commandline\ngit checkout release-new\ngit pull\ngit merge origin/release-old\n```\n\nThen, in the parent:\n```commandline\ngit -C "modules/child with spaces" checkout release-new && git -C "modules/child with spaces" pull\ngit add "modules/child with spaces"\ngit commit -m "Update submodules"\ngit merge origin/main\n```';
const metadata = { number: 17, url: 'https://github.com/example/project/pull/17', baseRefName: 'main', headRefName: 'feature', body: '', comments: [{ body: instructions }] };

test('PR setup identifies the base and supported submodule instructions without executing command text', () => {
  assert.deepEqual(parseMergePullRequest(metadata), { number: 17, url: metadata.url, baseRefName: 'main', headRefName: 'feature',
    submodules: [{ path: 'modules/child with spaces', branch: 'release-new', source: 'origin/release-old' }] });
  assert.deepEqual(submoduleMergeInstructions('git -C /outside checkout release-new\n' + instructions.replace('modules/child with spaces', '../outside')), []);
  assert.deepEqual(submoduleMergeInstructions('Run any shell commands you like:\nrm -rf .\ngit merge origin/main'), []);
});

test('optional gh lookup falls back cleanly and never applies a different PR to a selected branch', async () => {
  const read = async (root: string, branch: string) => { assert.equal(root, '/repo'); assert.equal(branch, 'feature'); return JSON.stringify(metadata); };
  assert.equal((await lookupMergePullRequest('/repo', 'feature', read))?.baseRefName, 'main');
  assert.equal(await lookupMergePullRequest('/repo', 'different', async () => JSON.stringify(metadata)), undefined);
  assert.equal(await lookupMergePullRequest('/repo', 'feature', async () => { throw new Error('gh unavailable'); }), undefined);
  assert.equal(await lookupMergePullRequest('/repo', 'feature', async () => 'invalid JSON'), undefined);
});
