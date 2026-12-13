import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { amendStaged, history, recentHistory, status, files, diff, mutate } from '../src/git';
import { resetBranch, type ResetMode } from '../src/branchTarget';
import { discard } from '../src/discard';
import { searchCommitPage, searchCommits } from '../src/commitSearch';
import { commitDetails, snapshotEntries, snapshotPaths, snapshotPreview } from '../src/commitInspector';

function repository(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-test-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgSign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test Author');
  git('config', 'user.email', 'author@example.test');
  git('config', 'core.autocrlf', 'false');
  const write = (name: string, contents: string) => writeFileSync(join(root, name), contents);
  return { root, git, write };
}

test('diff context and whitespace options apply to working, staged, and committed changes', async t => {
  const { root, git, write } = repository(t);
  const original = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join('');
  write('context.txt', original);
  git('add', '.');
  git('commit', '-qm', 'Original');
  write('context.txt', original.replace('line 15', 'changed 15'));
  const options = { contextLines: 0, wholeFile: false, ignoreWhitespace: false };
  const working = { path: 'context.txt', status: 'M', group: 'unstaged' as const };
  const check = async (change: typeof working | { path: string; status: string; group: 'staged' | 'commit' }, hash?: string) => {
    const compact = await diff(root, change, hash, undefined, undefined, options);
    assert.match(compact, /@@ -15 \+15 @@/);
    assert.doesNotMatch(compact, /\n line 14\n/);
    const expanded = await diff(root, change, hash, undefined, undefined, { ...options, contextLines: 6 });
    assert.match(expanded, /\n line 9\n/);
    const whole = await diff(root, change, hash, undefined, undefined, { ...options, wholeFile: true });
    assert.match(whole, /\n line 1\n/);
    assert.match(whole, /\n line 30\n/);
  };
  await check(working);
  git('add', '.');
  await check({ ...working, group: 'staged' });
  git('commit', '-qm', 'Changed');
  await check({ ...working, group: 'commit' }, git('rev-parse', 'HEAD'));
  write('context.txt', original.replace('line 15', 'changed   15\t'));
  assert.match(await diff(root, working), /changed/);
  assert.equal(await diff(root, working, undefined, undefined, undefined, { ...options, ignoreWhitespace: true }), '');
  await assert.rejects(diff(root, working, undefined, undefined, undefined, { ...options, contextLines: -1 }), /Invalid diff context/);
});

test('commit inspector reads metadata and lazily browses the selected revision, including unchanged files', async t => {
  const { root, git, write } = repository(t);
  mkdirSync(join(root, 'docs'));
  const file = 'docs/notes [v1].txt';
  write(file, 'committed text\n');
  writeFileSync(join(root, 'binary'), Buffer.from([1, 0, 2]));
  writeFileSync(join(root, 'large'), Buffer.alloc(512 * 1024 + 1, 'x'));
  git('add', '.');
  git('commit', '-qm', 'First');
  const first = git('rev-parse', 'HEAD');
  git('update-index', '--add', '--cacheinfo', '160000', first, 'library');
  git('commit', '-qm', 'Add library', '-m', 'First paragraph.\n\nSecond paragraph.', '--author=Contributor <contributor@example.test>');
  const hash = git('rev-parse', 'HEAD');
  write(file, 'working text');
  const metadata = await commitDetails(root, hash);
  assert.equal(metadata.author, 'Contributor <contributor@example.test>');
  assert.equal(metadata.committer, 'Test Author <author@example.test>');
  assert.equal(metadata.message, 'Add library\n\nFirst paragraph.\n\nSecond paragraph.\n');
  assert.ok(Number.isFinite(Date.parse(metadata.authored)) && Number.isFinite(Date.parse(metadata.committed)));
  const entries = await snapshotEntries(root, hash, '');
  assert.deepEqual(entries.map(e => [e.name, e.kind]), [['binary', 'file'], ['docs', 'folder'], ['large', 'file'], ['library', 'submodule']]);
  assert.equal(entries.at(-1)?.oid, first);
  assert.deepEqual(await snapshotPaths(root, hash), ['binary', file, 'large', 'library']);
  assert.deepEqual((await snapshotEntries(root, hash, 'docs')).map(e => e.name), ['notes [v1].txt']);
  assert.deepEqual(await snapshotPreview(root, hash, file), { text: 'committed text\n' });
  assert.deepEqual(await snapshotPreview(root, hash, 'binary'), { notice: 'Binary file.' });
  assert.match((await snapshotPreview(root, hash, 'large') as { notice: string }).notice, /preview limit/);
  assert.ok(!(await snapshotEntries(root, first, '')).some(e => e.name === 'library'));
});

test('commit search finds literal text, author identity and SHA across branches and reveals the result', async t => {
  const { root, git } = repository(t);
  git('commit', '--allow-empty', '-qm', 'Initial commit');
  git('switch', '-qc', 'review');
  git('commit', '--allow-empty', '--author=Élodie Dupont <reviewer@example.test>',
    '-qm', 'Update tests', '-m', 'Follow up on [review].* after testing.');
  const target = git('rev-parse', 'HEAD');
  git('switch', '-q', 'main');
  for (const query of [target, target.slice(0, 8).toUpperCase(), 'ÉLODIE', 'Reviewer@', 'update tests', '[review].*']) {
    const hits = [];
    for await (const match of searchCommits(root, query, new AbortController().signal)) hits.push(match);
    assert.deepEqual(hits.map(hit => hit.hash), [target]);
    assert.equal(hits[0].subject, 'Update tests');
  }
  const before = await history(root, 1, target);
  assert.equal(before.commits[0].hash, target);
  const controller = new AbortController();
  const iterator = searchCommits(root, 'test', controller.signal);
  assert.equal((await iterator.next()).done, false);
  controller.abort();
  assert.equal((await iterator.next()).done, true);
});

test('inline search pages through all matching commits in graph order and respects history scopes', async t => {
  const { root, git } = repository(t);
  git('commit', '--allow-empty', '-qm', 'Initial');
  const base = git('rev-parse', 'HEAD');
  for (let i = 0; i < 205; i++) git('commit', '--allow-empty', '-qm', 'Search needle ' + i);
  git('switch', '-qc', 'other', base);
  git('commit', '--allow-empty', '-qm', 'Search needle on another branch');
  git('switch', '-q', 'main');
  const signal = new AbortController().signal;
  for (const order of ['date', 'topological'] as const) {
    for (const scope of [undefined, ['refs/heads/main']]) {
      const expected = (await history(root, 1000, undefined, 0, order, scope)).commits
        .filter(commit => commit.subject.includes('needle')).map(commit => commit.hash);
      const first = await searchCommitPage(root, 'NEEDLE', signal, { order, scope });
      assert.equal(first.hashes.length, 200);
      assert.equal(first.hasMore, true);
      const next = await searchCommitPage(root, 'NEEDLE', signal, { order, scope, offset: 200 });
      assert.equal(next.hasMore, false);
      assert.deepEqual([...first.hashes, ...next.hashes], expected);
    }
  }
  assert.deepEqual(await searchCommitPage(root, 'needle', signal, { scope: [] }), { hashes: [], hasMore: false });
  await assert.rejects(searchCommitPage(root, 'needle', signal, { scope: ['refs/heads/deleted'] }), /unavailable/);
  await assert.rejects(searchCommitPage(root, 'needle', signal, { offset: -1 }), /Invalid commit search offset/);
  const aborted = new AbortController(); aborted.abort();
  assert.deepEqual(await searchCommitPage(root, 'needle', aborted.signal), { hashes: [], hasMore: false });
});

test('discard restores selected literal paths from the index and removes only selected new files', async t => {
  const { root, git, write } = repository(t);
  mkdirSync(join(root, 'lib'));
  write('lib/[draft]', 'original');
  write('gone', 'restore me');
  git('add', '.');
  git('commit', '-qm', 'base');
  write('lib/[draft]', 'staged');
  git('add', '--', 'lib/[draft]');
  write('lib/[draft]', 'working');
  rmSync(join(root, 'gone'));
  write('lib/new', 'new');
  write('lib/keep', 'keep');
  const index = git('write-tree');
  const selected = (await status(root)).filter(file => file.group === 'unstaged' && file.path !== 'lib/keep');
  await discard(root, selected);
  assert.equal(readFileSync(join(root, 'lib/[draft]'), 'utf8'), 'staged');
  assert.equal(readFileSync(join(root, 'gone'), 'utf8'), 'restore me');
  assert.equal(existsSync(join(root, 'lib/new')), false);
  assert.equal(readFileSync(join(root, 'lib/keep'), 'utf8'), 'keep');
  assert.equal(git('write-tree'), index);
});

test('discard rejects a stale batch and protects files inside a replacement directory', async t => {
  const { root, git, write } = repository(t);
  write('file', 'original');
  git('add', '.');
  git('commit', '-qm', 'base');
  write('file', 'edited');
  write('new', 'keep');
  const selection = await status(root);
  git('add', 'new');
  await assert.rejects(discard(root, selection), /selection changed/);
  assert.equal(readFileSync(join(root, 'file'), 'utf8'), 'edited');
  rmSync(join(root, 'file'));
  mkdirSync(join(root, 'file'));
  write('file/nested', 'keep');
  const deleted = (await status(root)).filter(file => file.path === 'file');
  await assert.rejects(discard(root, deleted), /directory/);
  assert.equal(readFileSync(join(root, 'file/nested'), 'utf8'), 'keep');
});

test('discard reverses an unstaged intent-to-add rename', async t => {
  const { root, git, write } = repository(t);
  write('old', 'original');
  git('add', '.');
  git('commit', '-qm', 'base');
  renameSync(join(root, 'old'), join(root, 'new'));
  git('add', '-N', 'new');
  await discard(root, await status(root));
  assert.deepEqual(await status(root), []);
  assert.equal(readFileSync(join(root, 'old'), 'utf8'), 'original');
  assert.equal(existsSync(join(root, 'new')), false);
});

test('history order applies consistently to dates, pages, and branch-tip windows', async t => {
  const { root, git } = repository(t);
  const tree = git('write-tree');
  function datedCommit(day: number, subject: string, ...parents: string[]) {
    const date = `2025-01-0${day}T12:00:00Z`;
    return execFileSync('git', ['commit-tree', tree, '-m', subject, ...parents.flatMap(hash => ['-p', hash])], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: date },
    }).trim();
  }
  const base = datedCommit(1, 'base');
  const a = datedCommit(2, 'a', base);
  const b = datedCommit(3, 'b', base);
  const a2 = datedCommit(4, 'a2', a);
  const b2 = datedCommit(5, 'b2', b);
  const merge = datedCommit(6, 'merge', a2, b2);
  git('update-ref', 'refs/heads/main', merge);
  const byDate = await history(root, 10);
  assert.deepEqual(byDate.commits.map(c => c.hash), [merge, b2, a2, b, a, base]);
  assert.equal(byDate.commits[0].date.slice(0, 10), '2025-01-06');
  for (const order of ['date', 'topological'] as const) {
    const expected = git('rev-list', '--all', order === 'date' ? '--date-order' : '--topo-order').split('\n');
    if (order === 'topological') assert.notDeepEqual(expected, byDate.commits.map(c => c.hash));
    const next = await history(root, 2, undefined, 2, order);
    assert.deepEqual(next.commits.map(c => c.hash), expected.slice(2, 4));
    const target = await history(root, 1, a2, 0, order);
    assert.equal(target.offset, expected.indexOf(a2));
    assert.equal(target.commits[0].hash, a2);
  }
});

test('whole-file staging distinguishes the index, working tree, and unborn HEAD', async t => {
  const { root, git, write } = repository(t);
  assert.deepEqual(await history(root, 20), { offset: 0, commits: [], hasMore: false });
  const name = process.platform === 'win32' ? 'file [1].txt' : 'file [1]\nü.txt';
  write(name, 'first\n');
  let [entry] = await status(root);
  assert.match(await diff(root, entry), /\+first/);
  await mutate(root, 'stage', entry);
  write(name, 'second\n');
  const entries = await status(root);
  const staged = entries.find(c => c.group === 'staged')!;
  const unstaged = entries.find(c => c.group === 'unstaged')!;
  assert.match(await diff(root, staged), /\+first/);
  assert.match(await diff(root, unstaged), /-first\n\+second/);
  await mutate(root, 'unstage', staged);
  assert.equal(readFileSync(join(root, name), 'utf8'), 'second\n');
  assert.equal((await status(root))[0].status, '??');
  await mutate(root, 'stage');
  git('commit', '-qm', 'root');
  const [commit] = (await history(root, 10)).commits;
  assert.deepEqual(commit.parents, []);
  [entry] = await files(root, commit.hash);
  assert.equal(entry.path, name);
  assert.match(await diff(root, entry, commit.hash), /\+second/);
  rmSync(join(root, name));
  await mutate(root, 'stage', (await status(root))[0]);
  assert.equal((await status(root))[0].group, 'staged');
  await mutate(root, 'unstage');
  assert.equal((await status(root))[0].status, 'D');
});

test('history and diffs compare a merge against its first parent and preserve rename paths', async t => {
  const { root, git, write } = repository(t);
  write('old', 'same content\n');
  git('add', '.'); git('commit', '-qm', 'start');
  git('switch', '-qc', 'topic'); git('mv', 'old', 'new');
  git('commit', '-qm', 'rename'); git('switch', '-q', 'main');
  write('other', 'main content\n');
  git('add', '.'); git('commit', '-qm', 'main work');
  git('merge', '-q', '--no-ff', 'topic', '-m', 'join');
  const [merge] = (await history(root, 1)).commits;
  const [preview] = await recentHistory(root);
  assert.deepEqual(preview, { ...merge, refs: '' });
  assert.equal(merge.parents.length, 2);
  const changed = await files(root, merge.hash);
  assert.deepEqual(changed, [{ path: 'new', oldPath: 'old', status: 'R', group: 'commit' }]);
  assert.match(await diff(root, changed[0], merge.hash), /rename from old/);
  const [amending] = await amendStaged(root, merge.hash);
  assert.deepEqual(amending, { ...changed[0], group: 'staged' });
  assert.match(await diff(root, amending, merge.hash), /rename from old/);
  git('mv', 'new', 'renamed');
  const [renamed] = await status(root);
  await mutate(root, 'unstage', renamed);
  assert.equal(git('ls-files', '--', 'new'), 'new');
  assert.equal(readFileSync(join(root, 'renamed'), 'utf8'), 'same content\n');
});

test('amend shows the combined index against the parent and leaves working edits separate', async t => {
  const { root, git, write } = repository(t);
  write('overlap', 'parent\n');
  write('removed', 'gone\n');
  git('add', '.'); git('commit', '-qm', 'parent');
  git('rm', '-q', 'removed');
  write('overlap', 'committed\n');
  write('added', 'original addition\n');
  git('add', '.'); git('commit', '-qm', 'amend target');
  const head = git('rev-parse', 'HEAD');
  write('overlap', 'indexed\n');
  write('extra', 'new addition\n');
  git('add', '.');
  write('overlap', 'working\n');
  const staged = await amendStaged(root, head);
  assert.deepEqual(staged.map(c => [c.path, c.status]), [['added', 'A'], ['extra', 'A'], ['overlap', 'M'], ['removed', 'D']]);
  assert.match(await diff(root, staged[2], head), /-parent\n\+indexed/);
  const working = (await status(root)).find(c => c.group === 'unstaged')!;
  assert.match(await diff(root, working), /-indexed\n\+working/);
  write('overlap', 'parent\n');
  git('add', 'overlap');
  assert.ok(!(await amendStaged(root, head)).some(c => c.path === 'overlap'));
  await mutate(root, 'unstage', staged[0], head);
  assert.equal(readFileSync(join(root, 'added'), 'utf8'), 'original addition\n');
  assert.ok(!(await amendStaged(root, head)).some(c => c.path === 'added'));
  await mutate(root, 'stage', (await status(root)).find(c => c.path === 'added' && c.group === 'unstaged')!, head);
  assert.ok((await amendStaged(root, head)).some(c => c.path === 'added'));
});

test('root amend can unstage and restage the whole snapshot', async t => {
  const { root, git, write } = repository(t);
  write('first', 'root contents\n');
  git('add', '.'); git('commit', '-qm', 'first');
  const head = git('rev-parse', 'HEAD');
  const [first] = await amendStaged(root, head);
  assert.equal(first.status, 'A');
  assert.match(await diff(root, first, head), /\+root contents/);
  await mutate(root, 'unstage', undefined, head);
  assert.deepEqual(await amendStaged(root, head), []);
  assert.equal(readFileSync(join(root, 'first'), 'utf8'), 'root contents\n');
  await mutate(root, 'stage', undefined, head);
  assert.deepEqual(await status(root), []);
  git('commit', '--allow-empty', '-qm', 'new head');
  await assert.rejects(mutate(root, 'unstage', undefined, head), /HEAD changed/);
});

test('binary and oversized files have bounded previews and failed mutations report Git errors', async t => {
  const { root, write } = repository(t);
  write('binary', 'a\0b');
  write('large', 'x'.repeat(600_000));
  const changes = await status(root);
  assert.match(await diff(root, changes.find(c => c.path === 'binary')!), /binary/i);
  assert.match(await diff(root, changes.find(c => c.path === 'large')!), /limit/);
  write('.git/index.lock', '');
  await assert.rejects(mutate(root, 'stage'), /index.lock/);
  assert.ok((await status(root)).every(c => c.group === 'unstaged'));
});

test('unresolved conflicts are shown and batch staging preserves the conflict', async t => {
  const { root, git, write } = repository(t);
  write('note', 'original\n');
  git('add', '.'); git('commit', '-qm', 'start');
  git('switch', '-qc', 'topic');
  write('note', 'topic\n'); git('commit', '-qam', 'topic');
  git('switch', '-q', 'main');
  write('note', 'main\n'); git('commit', '-qam', 'main');
  assert.throws(() => git('merge', 'topic'));
  const [entry] = await status(root);
  assert.equal(entry.group, 'conflict');
  assert.match(await diff(root, entry), /conflict/);
  await assert.rejects(mutate(root, 'stage'), /conflicts/);
  assert.equal((await status(root))[0].group, 'conflict');
});

test('file selections stage and unstage the exact paths together and reject stale selections', async t => {
  const { root, git, write } = repository(t);
  const names = ['a [1]', 'a1', 'two\nlines'];
  names.forEach(name => write(name, 'base'));
  git('add', '.'); git('commit', '-qm', 'base');
  names.forEach(name => write(name, 'modified'));
  const selected = (await status(root)).filter(file => file.path !== 'a1');
  await mutate(root, 'stage', selected);
  const staged = (await status(root)).filter(file => file.group === 'staged');
  assert.deepEqual(staged.map(file => file.path), selected.map(file => file.path));
  await mutate(root, 'unstage', staged);
  git('restore', '--', 'two\nlines');
  await assert.rejects(mutate(root, 'stage', selected), /selected file changed/);
  assert.equal(git('diff', '--cached', '--name-only'), '');
});

for (const mode of ['soft', 'mixed', 'hard'] satisfies ResetMode[]) {
  test(`branch reset in ${mode} mode applies the selected target to the correct Git trees`, async t => {
    const { root, git, write } = repository(t);
    write('tracked', 'target'); git('add', '.'); git('commit', '-qm', 'target');
    const target = git('rev-parse', 'HEAD');
    git('branch', 'target-branch');
    git('update-ref', 'refs/remotes/origin/topic', target);
    write('tracked', 'tip'); git('commit', '-qam', 'tip');
    const head = git('rev-parse', 'HEAD');
    write('tracked', 'staged'); git('add', 'tracked'); write('tracked', 'working');
    write('untracked', 'keep');
    const ref = { soft: undefined, mixed: 'refs/heads/target-branch', hard: 'refs/remotes/origin/topic' }[mode];
    await resetBranch(root, 'main', head, target, ref, mode);
    assert.equal(git('branch', '--show-current'), 'main');
    assert.equal(git('rev-parse', 'HEAD'), target);
    assert.equal(git('rev-parse', 'ORIG_HEAD'), head);
    assert.equal(git('show', ':tracked'), mode === 'soft' ? 'staged' : 'target');
    assert.equal(readFileSync(join(root, 'tracked'), 'utf8'), mode === 'hard' ? 'target' : 'working');
    assert.equal(readFileSync(join(root, 'untracked'), 'utf8'), 'keep');
  });
}

test('reset validates the checkout and target before changing files, and accepts the current tip', async t => {
  const { root, git, write } = repository(t);
  write('file', 'base'); git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  git('commit', '-q', '--allow-empty', '-m', 'tip');
  const tip = git('rev-parse', 'HEAD');
  git('branch', 'target', tip); git('branch', 'other', tip);
  write('file', 'keep'); git('add', 'file');
  await assert.rejects(resetBranch(root, 'other', tip, base, undefined, 'hard'), /checked-out branch changed/);
  await assert.rejects(resetBranch(root, 'main', base, tip, undefined, 'hard'), /checked-out branch changed/);
  await assert.rejects(resetBranch(root, 'main', tip, base, 'refs/heads/target', 'hard'), /target branch moved/);
  assert.equal(git('show', ':file'), 'keep');
  assert.equal(git('rev-parse', 'HEAD'), tip);
  await resetBranch(root, 'main', tip, tip, undefined, 'mixed');
  assert.equal(git('show', ':file'), 'base');
  assert.equal(readFileSync(join(root, 'file'), 'utf8'), 'keep');
});

test('comparison tree and patches use both selected snapshots in click order', async t => {
  const { root, git, write } = repository(t);
  write('common', 'original\n');
  git('add', '.'); git('commit', '-qm', 'base');
  git('switch', '-qc', 'left');
  write('left only', 'left\n'); write('common', 'left version\n');
  git('add', '.'); git('commit', '-qm', 'left');
  const left = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'right', 'main');
  write('right only', 'right\n'); write('common', 'right version\n');
  git('add', '.'); git('commit', '-qm', 'right');
  const right = git('rev-parse', 'HEAD');
  write('common', 'working tree edit\n');
  const forward = await files(root, right, false, left);
  assert.deepEqual(forward.map(c => [c.path, c.status]), [['common', 'M'], ['left only', 'D'], ['right only', 'A']]);
  assert.match(await diff(root, forward[0], right, undefined, left), /-left version\n\+right version/);
  const reverse = await files(root, left, false, right);
  assert.deepEqual(reverse.map(c => c.status), ['M', 'A', 'D']);
  assert.match(await diff(root, reverse[0], left, undefined, right), /-right version\n\+left version/);
  assert.deepEqual(await files(root, right, false, right), []);
});
