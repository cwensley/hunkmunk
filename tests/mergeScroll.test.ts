import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMergeScrollSync } from '../webview/mergeScroll';

test('scrolling any merge pane updates the others, including a return to the top', () => {
  const sync = createMergeScrollSync();
  const panes = Array.from({ length: 3 }, () => ({ scrollTop: 0, scrollLeft: 0 }));
  for (let i = 0; i < panes.length; i++) {
    panes[i].scrollTop = (i + 1) * 150; panes[i].scrollLeft = (i + 1) * 20;
    sync(panes[i], panes);
    assert.ok(panes.every(pane => pane.scrollTop === panes[i].scrollTop && pane.scrollLeft === panes[i].scrollLeft));
  }
  panes[0].scrollTop = 0; panes[0].scrollLeft = 0; sync(panes[0], panes);
  assert.deepEqual(panes.map(pane => pane.scrollTop), [0, 0, 0]);
});

test('a shorter pane cannot feed its clamped scroll position back into the other panes', () => {
  const sync = createMergeScrollSync();
  let top = 0;
  const short = { get scrollTop() { return top; }, set scrollTop(value: number) { top = Math.min(value, 100); }, scrollLeft: 0 };
  const left = { scrollTop: 300, scrollLeft: 0 }, right = { scrollTop: 0, scrollLeft: 0 };
  const panes = [left, short, right, null];
  sync(left, panes);
  assert.equal(short.scrollTop, 100);
  sync(short, panes); // Browser's resulting scroll event must not cause a jump.
  assert.equal(left.scrollTop, 300); assert.equal(right.scrollTop, 300);
  short.scrollTop = 50; sync(short, panes); // A new user scroll still takes effect.
  assert.equal(left.scrollTop, 50); assert.equal(right.scrollTop, 50);
});
