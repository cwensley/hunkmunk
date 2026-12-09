import assert from 'node:assert/strict';
import test from 'node:test';
import type { Commit, HistoryPage } from '../src/types';
import { historyPageRequest, historyScrollTop, mergeHistoryPage } from '../webview/historyPages';

const commits: Commit[] = Array.from({ length: 40 }, (_, i) => ({
  hash: String(i), parents: [], refs: '', author: '', date: '', subject: String(i),
}));
const page = (offset: number, count: number): HistoryPage => ({
  offset, commits: commits.slice(offset, offset + count), hasMore: offset + count < commits.length,
});

test('an old history window loads newer and older pages without gaps or duplicates', () => {
  let window = page(18, 5);
  for (const direction of ['newer', 'older', 'newer', 'newer', 'older', 'older'] as const) {
    const request = historyPageRequest(window, direction, 7, 100);
    assert.ok(request);
    window = mergeHistoryPage(window, page(request.offset, request.limit), direction)!;
    assert.ok(window);
    assert.deepEqual(window.commits, commits.slice(window.offset, window.offset + window.commits.length));
  }
  assert.deepEqual(window, page(0, 40));
  assert.equal(historyPageRequest(window, 'newer', 7, 100), undefined);
  assert.equal(historyPageRequest(window, 'older', 7, 100), undefined);
});

test('newer paging stops exactly at latest and respects the shared history capacity', () => {
  const window = page(3, 10);
  assert.deepEqual(historyPageRequest(window, 'newer', 7, 100), { offset: 0, limit: 4 });
  assert.deepEqual(historyPageRequest(window, 'newer', 7, 12), { offset: 1, limit: 3 });
  assert.equal(historyPageRequest(window, 'newer', 7, 10), undefined);
  assert.equal(historyPageRequest(window, 'older', 7, 10), undefined);
  const atEnd = page(30, 10);
  const merged = mergeHistoryPage(atEnd, page(23, 8), 'newer')!;
  assert.equal(merged.hasMore, false);
  assert.equal(merged.offset, 23);
});

test('a moved boundary requires a refresh in either direction', () => {
  const window = page(18, 5);
  assert.equal(mergeHistoryPage(window, page(10, 8), 'newer'), undefined);
  assert.equal(mergeHistoryPage(window, page(23, 8), 'older'), undefined);
  const changed = page(11, 8);
  changed.commits[7] = commits[19];
  assert.equal(mergeHistoryPage(window, changed, 'newer'), undefined);
});

test('prepending keeps the visible commit and partial row position stable', () => {
  assert.equal(historyScrollTop(commits.slice(18, 25), commits.slice(11, 25), 47), 257);
  assert.equal(historyScrollTop(commits.slice(18, 25), commits.slice(18, 32), 47), 47);
  assert.equal(historyScrollTop(commits.slice(18, 25), [], 47), 47);
  // Use visible rows rather than raw Git offsets (stash snapshots can be hidden).
  assert.equal(historyScrollTop(commits.slice(18, 25), [commits[10], ...commits.slice(18, 25)], 47), 77);
});
