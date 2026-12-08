import assert from 'node:assert/strict';
import test from 'node:test';
import type { Commit } from '../src/types';
import { layout } from '../webview/graph';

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
