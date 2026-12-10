import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compareSubmodule, comparisonWorktree, fetchSubmoduleComparison, submoduleFileDiff, submoduleRange, submoduleSelection } from '../src/submoduleComparison';
import { diffPreview, files, status } from '../src/git';
import { conflictVersions, startMerge } from '../src/rebase';
import type { Change, SubmoduleRange } from '../src/types';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hunkmunk-submodule-comparison-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'commit.gpgSign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  const root = join(dir, 'parent'), seed = join(dir, 'seed');
  for (const repo of [root, seed]) {
    mkdirSync(repo); git(repo, 'init', '-qb', 'main'); git(repo, 'config', 'user.name', 'Test'); git(repo, 'config', 'user.email', 'test@example.test');
    git(repo, 'config', 'commit.gpgSign', 'false');
  }
  const commit = (repo: string, subject: string) => { git(repo, 'add', '-A'); git(repo, 'commit', '-qm', subject); return git(repo, 'rev-parse', 'HEAD'); };
  writeFileSync(join(seed, 'file.txt'), 'base\n'); const base = commit(seed, 'Child base');
  git(seed, 'switch', '-c', 'feature'); writeFileSync(join(seed, 'left.txt'), 'left\n'); const left = commit(seed, 'Child left');
  git(seed, 'switch', 'main'); writeFileSync(join(seed, 'file.txt'), 'incoming\n'); const right = commit(seed, 'Child right');
  git(seed, 'switch', '--orphan', 'unrelated'); writeFileSync(join(seed, 'other.txt'), 'unrelated\n'); const unrelated = commit(seed, 'Unrelated history');
  git(seed, 'switch', 'main');
  const name = 'modules/child with spaces', child = join(root, name);
  git(root, 'submodule', 'add', '--name', 'custom-child-name', seed, name);
  git(child, 'config', 'user.name', 'Test'); git(child, 'config', 'user.email', 'test@example.test'); git(child, 'config', 'commit.gpgSign', 'false');
  git(child, 'checkout', '--detach', base); const first = commit(root, 'Parent base');
  git(child, 'checkout', '--detach', right); const last = commit(root, 'Parent updated');
  const range: SubmoduleRange = { path: name, before: base, after: right, beforeRevision: first, afterRevision: last };
  return { root, seed, child, name, base, left, right, unrelated, first, last, range, git, commit };
}

test('history comparisons use recorded gitlinks, show subjects/authors/refs, and drill into file diffs', async t => {
  const f = fixture(t);
  f.git(f.child, 'checkout', '--detach', f.left); // The checkout is deliberately unrelated to the displayed endpoints.
  const preview = await diffPreview(f.root, { path: f.name, status: 'M', group: 'commit' }, f.last);
  assert.equal(preview.kind, 'submodule');
  if (preview.kind !== 'submodule') return;
  assert.equal(preview.range.before, f.base); assert.equal(preview.range.after, f.right);
  const data = await compareSubmodule(f.root, preview.range);
  assert.equal(data.relationship, 'ahead'); assert.equal(data.added, 1); assert.equal(data.removed, 0);
  assert.equal(data.before?.subject, 'Child base'); assert.equal(data.after?.subject, 'Child right');
  assert.equal(data.after?.author, 'Test'); assert.match(data.after!.refs, /main/);
  assert.deepEqual(data.commits.map(commit => [commit.hash, commit.side]), [[f.right, 'added']]);
  assert.deepEqual(data.files, [{ path: 'file.txt', status: 'M', group: 'commit' }]);
  const file = await submoduleFileDiff(f.root, preview.range, data.files[0]);
  assert.equal(file.kind, 'text'); if (file.kind === 'text') { assert.match(file.patch, /-base\n\+incoming/); assert.doesNotMatch(file.patch, /left/); }
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.left);
});

test('staged and unstaged comparisons keep index pointers, working HEAD and uncommitted child files separate', async t => {
  const f = fixture(t);
  f.git(f.child, 'checkout', '--detach', f.left); f.git(f.root, 'add', f.name);
  const staged = await submoduleRange(f.root, { path: f.name, status: 'M', group: 'staged' });
  assert.equal(staged?.before, f.right); assert.equal(staged?.after, f.left);
  const amended = await submoduleRange(f.root, { path: f.name, status: 'M', group: 'staged' }, f.last);
  assert.equal(amended?.before, f.base); assert.equal(amended?.after, f.left);
  f.git(f.child, 'checkout', '--detach', f.right);
  writeFileSync(join(f.child, 'untracked.txt'), 'draft\n'); writeFileSync(join(f.child, 'file.txt'), 'local edits\n');
  const working = await submoduleRange(f.root, { path: f.name, status: 'M', group: 'unstaged' });
  assert.equal(working?.before, f.left); assert.equal(working?.after, f.right);
  const data = await compareSubmodule(f.root, working!);
  assert.equal(data.relationship, 'diverged'); assert.equal(data.added, 1); assert.equal(data.removed, 1);
  assert.equal(data.ancestor?.hash, f.base);
  assert.deepEqual(new Set(data.workingChanges.map(change => change.path)), new Set(['file.txt', 'untracked.txt']));
  const draft = await submoduleFileDiff(f.root, working!, data.workingChanges.find(change => change.path === 'untracked.txt')!);
  assert.equal(draft.kind, 'text'); if (draft.kind === 'text') assert.match(draft.patch, /\+draft/);
  assert.equal((await status(f.root)).find(change => change.group === 'staged')?.path, f.name);
});

test('added, removed, renamed and deinitialized submodules remain inspectable through retained metadata', async t => {
  const f = fixture(t);
  const added = await compareSubmodule(f.root, { ...f.range, before: undefined });
  assert.equal(added.relationship, 'added'); assert.equal(added.added, 2); assert.equal(added.removed, 0);
  const addedPatch = await submoduleFileDiff(f.root, added.range, added.files[0]);
  assert.equal(addedPatch.kind, 'text'); if (addedPatch.kind === 'text') assert.match(addedPatch.patch, /\+incoming/);
  f.git(f.root, 'submodule', 'deinit', '-f', '--', f.name);
  const archived = await compareSubmodule(f.root, f.range);
  assert.equal(archived.initialized, false); assert.equal(archived.after?.hash, f.right); assert.equal(archived.notice, undefined);
  const patch = await submoduleFileDiff(f.root, f.range, archived.files[0]);
  assert.equal(patch.kind, 'text'); if (patch.kind === 'text') assert.match(patch.patch, /-base\n\+incoming/);
  f.git(f.root, 'rm', '-f', f.name); const removedCommit = f.commit(f.root, 'Remove child');
  const removed = await diffPreview(f.root, { path: f.name, status: 'D', group: 'commit' }, removedCommit);
  assert.equal(removed.kind, 'submodule'); if (removed.kind !== 'submodule') return;
  const data = await compareSubmodule(f.root, removed.range);
  assert.equal(data.relationship, 'removed'); assert.equal(data.before?.hash, f.right); assert.equal(data.files[0].status, 'D');
  const renamed = await compareSubmodule(f.root, { ...f.range, path: 'renamed-child', oldPath: f.name });
  assert.equal(renamed.after?.hash, f.right);
});

test('submodule conflicts show ancestry and recognize the resulting child merge without changing the checkout', async t => {
  const f = fixture(t);
  f.git(f.root, 'switch', '-c', 'topic', f.first); f.git(f.child, 'checkout', '--detach', f.left); const parentLeft = f.commit(f.root, 'Parent left');
  await startMerge(f.root, 'topic', parentLeft, f.last, 'refs/heads/main', false);
  const versions = await conflictVersions(f.root, f.name);
  assert.ok(versions.comparison);
  let data = await compareSubmodule(f.root, versions.comparison!);
  assert.equal(data.relationship, 'diverged'); assert.equal(data.ancestor?.hash, f.base); assert.equal(data.resolution, undefined);
  f.git(f.child, 'merge', '--no-edit', f.right); const merged = f.git(f.child, 'rev-parse', 'HEAD');
  data = await compareSubmodule(f.root, versions.comparison!);
  assert.equal(data.resolution?.hash, merged);
  assert.ok(f.git(f.root, 'ls-files', '-u', '--', f.name));
  const unrelated = await compareSubmodule(f.root, { ...f.range, after: f.unrelated });
  assert.equal(unrelated.relationship, 'unrelated'); assert.equal(unrelated.ancestor, undefined);
  const backwards = await compareSubmodule(f.root, { ...f.range, before: f.right, after: f.base });
  assert.equal(backwards.relationship, 'behind');
});

test('missing commits, unavailable modules and invalid or escaping paths have explicit outcomes', async t => {
  const f = fixture(t);
  const missing = await compareSubmodule(f.root, { ...f.range, after: 'f'.repeat(40) });
  assert.deepEqual(missing.missing, ['f'.repeat(40)]); assert.equal(missing.initialized, true);
  const missingModule = await compareSubmodule(f.root, { path: 'never-initialized', after: f.right });
  assert.match(missingModule.notice!, /Initialize/);
  await assert.rejects(compareSubmodule(f.root, { ...f.range, path: '../outside' }), /Invalid repository path/);
  await assert.rejects(compareSubmodule(f.root, { ...f.range, after: '--all' }), /Invalid submodule commit/);
  f.git(f.root, 'submodule', 'deinit', '-f', '--', f.name);
  const metadata = f.git(f.root, 'rev-parse', '--git-path', 'modules/custom-child-name');
  rmSync(join(f.root, metadata), { recursive: true }); symlinkSync(f.seed, join(f.root, metadata));
  const escaped = await compareSubmodule(f.root, f.range);
  assert.match(escaped.notice!, /Initialize/);
});

test('opening added/removed comparisons preserves the full tree range and working-only changes open Local Changes', async t => {
  const f = fixture(t);
  for (const range of [{ ...f.range, before: undefined }, { ...f.range, after: undefined }, f.range]) {
    const selection = submoduleSelection(range), inline = await compareSubmodule(f.root, range);
    assert.deepEqual(await files(f.child, selection.revisions[1], false, selection.revisions[0]), inline.files);
    assert.equal(selection.focus, range.after ?? range.before);
  }
  assert.deepEqual(submoduleSelection({ ...f.range, before: f.right, working: true }), { revisions: [], local: true });
});

test('nested gitlink comparisons stay within the same parent authorization and support deinitialized nested modules', async t => {
  const f = fixture(t);
  const source = join(f.seed, 'nested-source'); mkdirSync(source);
  f.git(source, 'init', '-qb', 'main'); f.git(source, 'config', 'user.name', 'Test'); f.git(source, 'config', 'user.email', 'test@example.test');
  writeFileSync(join(source, 'nested.txt'), 'one\n'); f.commit(source, 'Nested base');
  f.git(f.child, 'submodule', 'add', source, 'deps/nested'); const before = f.commit(f.child, 'Add nested child');
  writeFileSync(join(source, 'nested.txt'), 'two\n'); const afterNested = f.commit(source, 'Update nested child');
  const nested = join(f.child, 'deps/nested'); f.git(nested, 'fetch'); f.git(nested, 'checkout', '--detach', afterNested);
  const after = f.commit(f.child, 'Update nested reference');
  const parentRange = { ...f.range, before, after };
  const data = await compareSubmodule(f.root, parentRange);
  const preview = await submoduleFileDiff(f.root, parentRange, data.files.find(change => change.path === 'deps/nested')!);
  assert.equal(preview.kind, 'submodule'); if (preview.kind !== 'submodule') return;
  assert.deepEqual(preview.range.parent, parentRange);
  const comparison = await compareSubmodule(f.root, preview.range);
  assert.equal(comparison.after?.subject, 'Update nested child');
  assert.equal(await comparisonWorktree(f.root, preview.range), realpathSync(nested));
  const patch = await submoduleFileDiff(f.root, preview.range, comparison.files[0]);
  assert.equal(patch.kind, 'text'); if (patch.kind === 'text') assert.match(patch.patch, /-one\n\+two/);
  f.git(f.child, 'submodule', 'deinit', '-f', '--', 'deps/nested');
  const saved = await compareSubmodule(f.root, preview.range);
  assert.equal(saved.initialized, false); assert.equal(saved.after?.hash, afterNested);
  f.git(f.root, 'submodule', 'deinit', '-f', '--', f.name);
  const fullyArchived = await compareSubmodule(f.root, preview.range);
  assert.equal(fullyArchived.initialized, false); assert.equal(fullyArchived.after?.hash, afterNested);
});

test('an explicit fetch loads missing commits without checking out or modifying either repository', async t => {
  const f = fixture(t);
  writeFileSync(join(f.seed, 'file.txt'), 'new remote contents\n'); const remote = f.commit(f.seed, 'New remote commit');
  const range = { ...f.range, after: remote };
  assert.deepEqual((await compareSubmodule(f.root, range)).missing, [remote]);
  await fetchSubmoduleComparison(f.root, range);
  assert.equal((await compareSubmodule(f.root, range)).after?.subject, 'New remote commit');
  assert.equal(f.git(f.child, 'rev-parse', 'HEAD'), f.right);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.last);
  assert.deepEqual(await status(f.root), []);
});
