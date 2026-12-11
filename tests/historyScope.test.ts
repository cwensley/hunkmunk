import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { history, historyContains } from '../src/git';
import { historyPageRequest, mergeHistoryPage } from '../webview/historyPages';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-history-scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgSign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  git('init', '-qb', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.test');
  const commit = (subject: string) => { writeFileSync(join(root, 'file'), subject + '\n'); git('add', '.'); git('commit', '-qm', subject); return git('rev-parse', 'HEAD'); };
  const base = commit('base');
  git('switch', '-c', 'feature');
  const feature = Array.from({ length: 8 }, (_, i) => commit('feature ' + i)).at(-1)!;
  git('update-ref', 'refs/remotes/origin/feature', feature);
  git('switch', 'main'); const main = commit('main only');
  writeFileSync(join(root, 'file'), 'stash only\n'); git('stash', 'push', '-m', 'saved work');
  const stash = git('rev-parse', 'refs/stash');
  return { root, git, commit, base, main, feature, stash };
}

test('branch scopes include only reachable commits and leave unrelated branches and stashes in All history', async t => {
  const f = fixture(t);
  const all = await history(f.root, 100);
  for (const hash of [f.main, f.feature, f.stash]) assert.ok(all.commits.some(commit => commit.hash === hash));
  const current = await history(f.root, 100, undefined, 0, 'date', ['refs/heads/main']);
  assert.deepEqual(current.commits.map(commit => commit.hash), [f.main, f.base]);
  const selected = await history(f.root, 100, undefined, 0, 'date', ['refs/heads/feature', 'refs/remotes/origin/feature']);
  assert.equal(selected.commits.length, 9);
  assert.ok(!selected.commits.some(commit => commit.hash === f.main || commit.hash === f.stash));
  const union = await history(f.root, 100, undefined, 0, 'date', ['refs/heads/main', 'refs/heads/feature']);
  assert.equal(union.commits.length, 10);
  assert.equal(union.commits.filter(commit => commit.hash === f.base).length, 1);
});

test('scoped target windows and both paging directions stay in the same scope and order', async t => {
  const f = fixture(t), scope = ['refs/heads/feature'];
  for (const order of ['date', 'topological'] as const) {
    const expected = (await history(f.root, 100, undefined, 0, order, scope)).commits;
    let page = await history(f.root, 3, f.base, 0, order, scope);
    assert.ok(page.commits.some(commit => commit.hash === f.base));
    while (page.offset) {
      const request = historyPageRequest(page, 'newer', 3, 100)!;
      page = mergeHistoryPage(page, await history(f.root, request.limit, undefined, request.offset, order, scope), 'newer')!;
      assert.ok(page);
    }
    while (page.hasMore) {
      const request = historyPageRequest(page, 'older', 3, 100)!;
      page = mergeHistoryPage(page, await history(f.root, request.limit, undefined, request.offset, order, scope), 'older')!;
      assert.ok(page);
    }
    assert.deepEqual(page.commits, expected);
  }
  await assert.rejects(history(f.root, 10, f.main, 0, 'date', scope), /outside the selected history scope/);
});

test('scope membership follows ancestry and refs while empty, invalid and deleted scopes never fall back to All history', async t => {
  const f = fixture(t);
  assert.equal(await historyContains(f.root, f.base, ['refs/heads/feature']), true);
  assert.equal(await historyContains(f.root, f.main, ['refs/heads/feature']), false);
  assert.equal(await historyContains(f.root, f.main, ['refs/heads/feature', 'refs/heads/main']), true);
  assert.deepEqual((await history(f.root, 100, undefined, 0, 'date', [])).commits, []);
  await assert.rejects(history(f.root, 100, undefined, 0, 'date', ['--all']), /unavailable/);
  f.git('branch', '-D', 'feature');
  await assert.rejects(history(f.root, 100, undefined, 0, 'date', ['refs/heads/feature']), /unavailable/);
  f.git('checkout', '--detach', f.feature);
  const detached = await history(f.root, 100, undefined, 0, 'date', ['HEAD']);
  assert.equal(detached.commits[0].hash, f.feature); assert.equal(detached.commits.length, 9);
});
