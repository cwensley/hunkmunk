import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RepositoryInfo } from '../src/types';
import { buildBranchTree } from '../webview/branchTree';
import { filterSidebar, indexStashes, indexSubmodules, indexWorktrees, stashTreeLabel } from '../webview/sidebarFilter';

const info: RepositoryInfo = { head: null, branch: null, upstream: null, localUpstreams: {}, branchTips: {}, tags: {},
  localBranches: ['Release/Pinned', 'Release/One', 'Release/Two', 'main'], remotes: ['Origin', 'Empty'],
  remoteBranches: [{ remote: 'Origin', branch: 'Release/One' }, { remote: 'Origin', branch: 'main' }] };
const tree = buildBranchTree(info, new Set(['Release/Pinned']), 'reverse');
const wt = indexWorktrees([{ name: 'review', path: '/repos/review', revision: 'Release/One', current: false,
  locked: true, main: false, prunable: false }]);
const stashes = indexStashes([{ index: 0, oid: 'abc123', message: 'On main: Review draft' }]);
const mods = indexSubmodules([{ path: 'third_party/Release/Tools', initialized: true }]);

test('stash tree labels show the message or default commit subject', () => {
  assert.equal(stashTreeLabel('On feature/sidebar: Review: draft'), 'Review: draft');
  assert.equal(stashTreeLabel('WIP on main: a12bc34 Fix sidebar'), 'Fix sidebar');
  assert.equal(stashTreeLabel('WIP on (no branch): a12bc34 Fix sidebar'), 'Fix sidebar');
  assert.equal(stashTreeLabel('On main: deadbeef is the test input'), 'deadbeef is the test input');
  assert.equal(stashTreeLabel('Renamed: second pass'), 'Renamed: second pass');
  assert.equal(stashTreeLabel(''), 'Unnamed stash');
});

test('the sidebar matches full paths across sections, keeping sort order, pins and matching ancestors', () => {
  const result = filterSidebar(tree, wt, mods, stashes, 'release/');
  assert.deepEqual(result.leading.map(n => n.name), ['Release/Pinned']);
  assert.deepEqual(result.locals.map(n => n.label), ['Release']);
  assert.deepEqual(result.locals[0].children?.map(n => n.label), ['Two', 'One']);
  assert.equal(result.remotes[0].children[0].children?.[0].name, 'Release/One');
  assert.equal(result.worktrees[0].name, 'review');
  for (const term of ['review', 'stashes', 'stash@{0}', 'abc123']) {
    assert.equal(filterSidebar(tree, wt, mods, stashes, term).stashes[0].message, 'On main: Review draft');
  }
  assert.equal(result.submodules[0].path, 'third_party/Release/Tools');
  assert.equal(filterSidebar(tree, wt, mods, stashes, 'origin/release/one').remotes.length, 1);
  assert.equal(filterSidebar(tree, wt, mods, stashes, 'empty').remotes[0].children.length, 0);
  assert.equal(filterSidebar(tree, wt, mods, stashes, '/repos/rev').worktrees.length, 1);
  assert.equal(filterSidebar(tree, wt, mods, stashes, 'missing').locals.length, 0);
  assert.equal(tree.locals.length, 2);
});

test('broad queries page each section independently and can reach all results', () => {
  const first = filterSidebar(tree, wt, mods, stashes, 'release', 1);
  assert.equal(first.leading.length, 1);
  assert.equal(first.locals.length, 0);
  assert.equal(first.remotes.length, 1);
  assert.equal(first.worktrees.length, 1);
  assert.equal(first.submodules.length, 1);
  assert.equal(first.more, true);
  const rest = filterSidebar(tree, wt, mods, stashes, 'release', 3);
  assert.equal(rest.locals[0].children?.length, 2);
  assert.equal(rest.more, false);
});

test('tag filtering matches full names, preserves folders, and pages independently of branches', () => {
  const tagged = buildBranchTree({ ...info, tags: { 'Release/v1': 'a', 'Release/v2': 'b', other: 'c' } }, new Set(), 'alphabetical');
  const first = filterSidebar(tagged, wt, mods, stashes, 'release/', 1);
  assert.equal(first.tags[0].label, 'Release');
  assert.deepEqual(first.tags[0].children?.map(node => node.name), ['Release/v1']);
  assert.equal(first.more, true);
  const all = filterSidebar(tagged, wt, mods, stashes, 'tags');
  assert.deepEqual(all.tags.map(node => node.label), ['other', 'Release']);
  assert.equal(all.locals.length, 0);
  assert.equal(all.more, false);
  assert.equal(filterSidebar(tagged, wt, mods, stashes, 'release/v2').tags[0].children?.[0].name, 'Release/v2');
  assert.equal(filterSidebar(tagged, wt, mods, stashes, 'missing').tags.length, 0);
});

test('a nested checkout appears once, before pins and folders, and follows the filter and checkout', () => {
  const pins = new Set(['Release/Pinned', 'Release/One']);
  const build = (branch: string | null) => buildBranchTree({ ...info, branch }, pins, 'reverse');
  const checkedOut = build('Release/Two');
  assert.deepEqual(checkedOut.leading.map(n => n.label), ['Release/Two', 'Release/Pinned', 'Release/One']);
  assert.deepEqual(checkedOut.locals.map(n => n.label), ['main']);
  const first = filterSidebar(checkedOut, wt, mods, stashes, 'release/', 1);
  assert.deepEqual(first.leading.map(n => n.name), ['Release/Two']);
  assert.equal(first.more, true);
  assert.deepEqual(filterSidebar(checkedOut, wt, mods, stashes, 'pinned').leading.map(n => n.name), ['Release/Pinned']);
  const switched = build('Release/One');
  assert.deepEqual(switched.leading.map(n => n.label), ['Release/One', 'Release/Pinned']);
  assert.deepEqual(switched.locals.find(n => n.label === 'Release')?.children?.map(n => n.label), ['Two']);
  assert.deepEqual(build(null).leading.map(n => n.name), ['Release/Pinned', 'Release/One']);
});
