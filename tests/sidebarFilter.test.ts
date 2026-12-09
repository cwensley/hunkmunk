import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RepositoryInfo } from '../src/types';
import { buildBranchTree } from '../webview/branchTree';
import { filterSidebar, indexSubmodules, indexWorktrees } from '../webview/sidebarFilter';

const info: RepositoryInfo = { head: null, branch: null, upstream: null, localUpstreams: {}, branchTips: {},
  localBranches: ['Release/Pinned', 'Release/One', 'Release/Two', 'main'], remotes: ['Origin', 'Empty'],
  remoteBranches: [{ remote: 'Origin', branch: 'Release/One' }, { remote: 'Origin', branch: 'main' }] };
const tree = buildBranchTree(info, new Set(['Release/Pinned']), 'reverse');
const wt = indexWorktrees([{ name: 'review', path: '/repos/review', revision: 'Release/One', current: false,
  locked: true, main: false, prunable: false }]);
const mods = indexSubmodules([{ path: 'third_party/Release/Tools', initialized: true }]);

test('the sidebar matches full paths across sections, keeping sort order, pins and matching ancestors', () => {
  const result = filterSidebar(tree, wt, mods, 'release/');
  assert.deepEqual(result.leading.map(n => n.name), ['Release/Pinned']);
  assert.deepEqual(result.locals.map(n => n.label), ['Release']);
  assert.deepEqual(result.locals[0].children?.map(n => n.label), ['Two', 'One']);
  assert.equal(result.remotes[0].children[0].children?.[0].name, 'Release/One');
  assert.equal(result.worktrees[0].name, 'review');
  assert.equal(result.submodules[0].path, 'third_party/Release/Tools');
  assert.equal(filterSidebar(tree, wt, mods, 'origin/release/one').remotes.length, 1);
  assert.equal(filterSidebar(tree, wt, mods, 'empty').remotes[0].children.length, 0);
  assert.equal(filterSidebar(tree, wt, mods, '/repos/rev').worktrees.length, 1);
  assert.equal(filterSidebar(tree, wt, mods, 'missing').locals.length, 0);
  assert.equal(tree.locals.length, 2);
});

test('broad queries page each section independently and can reach all results', () => {
  const first = filterSidebar(tree, wt, mods, 'release', 1);
  assert.equal(first.leading.length, 1);
  assert.equal(first.locals.length, 0);
  assert.equal(first.remotes.length, 1);
  assert.equal(first.worktrees.length, 1);
  assert.equal(first.submodules.length, 1);
  assert.equal(first.more, true);
  const rest = filterSidebar(tree, wt, mods, 'release', 3);
  assert.equal(rest.locals[0].children?.length, 2);
  assert.equal(rest.more, false);
});
