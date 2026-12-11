import assert from 'node:assert/strict';
import { test } from 'node:test';
import { revisionSelection, treeKeyAction, treeTypeAhead, type TreeNode } from '../webview/revisionSelection';
import { graphKeyIndex, graphScrollForRow } from '../webview/historyPages';

test('revision selection supports forward/backward ranges, shrinking ranges, additive toggles and hidden selections', () => {
  const visible = ['a', 'b', 'c', 'd'];
  let selection = revisionSelection([], visible, undefined, 'b', false, false);
  selection = revisionSelection(selection.keys, visible, selection.anchor, 'd', true, false);
  assert.deepEqual(selection, { keys: ['b', 'c', 'd'], anchor: 'b' });
  selection = revisionSelection(selection.keys, visible, selection.anchor, 'a', true, false);
  assert.deepEqual(selection, { keys: ['a', 'b'], anchor: 'b' });
  assert.deepEqual(revisionSelection(['hidden'], visible, 'b', 'd', true, true).keys, ['hidden', 'b', 'c', 'd']);
  assert.deepEqual(revisionSelection(['hidden', 'b'], visible, 'b', 'd', false, true).keys, ['hidden', 'b', 'd']);
  assert.deepEqual(revisionSelection(['hidden', 'b'], visible, 'b', 'b', false, true).keys, ['hidden']);
  assert.deepEqual(revisionSelection(['hidden'], visible, 'hidden', 'c', true, false), { keys: ['c'], anchor: 'c' });
});

const rows: TreeNode[] = [
  { key: 'locals', label: 'Local branches', expanded: true },
  { key: 'a', label: 'Alpha', parent: 'locals' },
  { key: 'folder', label: 'Feature', parent: 'locals', expanded: false },
  { key: 'b', label: 'Beta', parent: 'locals' },
  { key: 'c', label: 'Another branch', parent: 'locals' },
];
test('tree navigation follows visible rows and expands, enters, collapses and leaves folders', () => {
  assert.deepEqual(treeKeyAction(rows, 1, 'ArrowDown'), { focus: 'folder' });
  assert.deepEqual(treeKeyAction(rows, 2, 'ArrowRight'), { toggle: 'folder' });
  assert.deepEqual(treeKeyAction(rows, 0, 'ArrowRight'), { focus: 'a' });
  assert.deepEqual(treeKeyAction(rows, 0, 'ArrowLeft'), { toggle: 'locals' });
  assert.deepEqual(treeKeyAction(rows, 2, 'ArrowLeft'), { focus: 'locals' });
  assert.deepEqual(treeKeyAction(rows, 4, 'Home'), { focus: 'locals' });
  assert.deepEqual(treeKeyAction(rows, 1, 'End'), { focus: 'c' });
  assert.deepEqual(treeKeyAction(rows, 0, 'ArrowUp'), { focus: 'locals' });
  assert.equal(treeKeyAction([], 0, 'ArrowDown'), undefined);
});

test('type-to-find is case insensitive, wraps, and searches only the supplied visible tree rows', () => {
  assert.equal(treeTypeAhead(rows, 0, 'ALP'), 'a');
  assert.equal(treeTypeAhead(rows, 1, 'a'), 'c');
  assert.equal(treeTypeAhead(rows, 4, 'a'), 'a');
  assert.equal(treeTypeAhead(rows, 0, 'hidden child'), undefined);
  assert.equal(treeTypeAhead([], 0, 'a'), undefined);
});

test('graph keyboard navigation scrolls offscreen rows into the next virtual window', () => {
  const index = graphKeyIndex(10000, 17, 'ArrowDown', 300)!;
  assert.equal(index, 18);
  const top = graphScrollForRow(index, 0, 300);
  assert.equal(top, 270);
  const first = Math.max(0, Math.floor(top / 30) - 8), last = Math.ceil((top + 300) / 30) + 8;
  assert.ok(index >= first && index < last);
  assert.equal(graphScrollForRow(0, top, 300), 0);
  assert.equal(graphKeyIndex(10000, 10, 'PageDown', 300), 19);
  assert.equal(graphKeyIndex(10000, 10, 'End', 300), 9999);
  assert.equal(graphKeyIndex(10000, 0, 'ArrowUp', 300), 0);
  assert.equal(graphKeyIndex(0, 0, 'Home', 300), undefined);
  assert.equal(graphKeyIndex(10, 0, 'Enter', 300), undefined);
});
