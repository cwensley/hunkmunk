import assert from 'node:assert/strict';
import test from 'node:test';
import type { Commit } from '../src/types';
import { layout, visibleHistory } from '../webview/graph';

function commit(hash: string, ...parents: string[]): Commit {
  return { hash, parents, subject: '', date: '', refs: '', author: '' };
}

test('both sides of a merge reconnect at their shared parent across a history page boundary', () => {
  const commits = [commit('merge', 'main', 'feature'), commit('feature', 'base'), commit('main', 'base'), commit('base')];
  const { rows } = layout(commits);
  assert.deepEqual(layout(commits.slice(0, 2)).rows, rows.slice(0, 2));
  assert.equal(rows[0].below.length, 2);
  assert.equal(rows[0].below[1].to, rows[1].lane);
  assert.deepEqual(new Set(rows[2].below.map(edge => edge.to)), new Set([rows[3].lane]));
  assert.equal(rows[2].below.length, 2);
  assert.equal(rows[3].below.length, 0);
});

test('row width follows incoming and outgoing lanes through a wide merge', () => {
  const { rows, width } = layout([
    commit('tip', 'merge'), commit('merge', 'a', 'b', 'c', 'd'),
    commit('d', 'base'), commit('c', 'base'), commit('b', 'base'), commit('a', 'base'),
    commit('base', 'root'), commit('root'),
  ]);
  assert.equal(width, 4);
  assert.deepEqual(rows.map(row => row.laneCount), [1, 4, 4, 4, 3, 2, 1, 1]);
});

test('stashes stay beside the branch and reconnect to their base across pages', () => {
  const stash = (hash: string): Commit => ({ ...commit(hash, 'base', 'index', 'untracked'), historyKind: 'stash' });
  const commits = [stash('s1'), commit('tip', 'middle'), stash('s2'), commit('middle', 'base'), commit('base')];
  const { rows } = layout(commits);
  assert.deepEqual(rows.map(row => row.lane), [1, 0, 3, 0, 0]);
  assert.deepEqual(layout(commits.slice(0, 3)).rows, rows.slice(0, 3));
  assert.deepEqual(rows[0].below.map(e => e.to), [1]);
  assert.ok(rows[2].below.some(e => e.from === 3 && e.to === 2));
  assert.ok(rows[4].above.some(e => e.from === 2 && e.to === 0));
  const { rows: isolated } = layout([commit('other', 'older'), stash('s1'), commit('base')]);
  assert.ok(isolated[2].above.some(e => e.from === isolated[1].lane && e.to < e.from));
});

test('stash snapshot rows stay accessible when referenced outside the stash', () => {
  const snapshot = (hash: string): Commit => ({ ...commit(hash), historyKind: 'stashSnapshot' });
  const commits: Commit[] = [
    { ...commit('stash', 'base', 'index', 'untracked'), historyKind: 'stash' },
    snapshot('index'), snapshot('untracked'), commit('base'),
  ];
  assert.deepEqual(visibleHistory(commits, new Map()).map(c => c.hash), ['stash', 'base']);
  assert.deepEqual(visibleHistory(commits.slice(1), new Map(), 'untracked').map(c => c.hash), ['untracked', 'base']);
  assert.equal(visibleHistory(commits, new Map([['index', true]]))[1].hash, 'index');
  assert.ok(visibleHistory([commit('child', 'untracked'), ...commits], new Map()).some(c => c.hash === 'untracked'));
});
