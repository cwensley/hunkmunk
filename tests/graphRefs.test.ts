import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GraphRefs } from '../webview/graphRefs';

test('graph tags render separately and can be hidden while branch labels remain visible', () => {
  const props = { branches: [{ ref: 'refs/heads/main', text: 'main' }],
    decorations: '', branchStates: new Map() };
  const visible = renderToStaticMarkup(createElement(GraphRefs, { ...props, tags: ['release/v1', 'v2,preview'] }));
  assert.ok(visible.includes('Tag: release/v1'));
  assert.ok(visible.includes('Tag: v2,preview'));
  assert.equal(visible.match(/class="ref-label tag-label"/g)?.length, 2);
  const hidden = renderToStaticMarkup(createElement(GraphRefs, props));
  assert.ok(hidden.includes('main'));
  assert.ok(!hidden.includes('release/v1'));
  assert.ok(!hidden.includes('tag-label'));
  assert.equal(renderToStaticMarkup(createElement(GraphRefs, { decorations: '', branchStates: new Map() })), '');
});
