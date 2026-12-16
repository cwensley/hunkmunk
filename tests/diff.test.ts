import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Diff, linesOf } from '../webview/diff';

function render(showInvisibles: boolean) {
  return renderToStaticMarkup(React.createElement(Diff, {
    change: { path: 'notes.txt', group: 'unstaged', status: 'M' },
    preview: { kind: 'text', patch: '@@ -1 +1,2 @@\n-old\n+new \ttext\r\n+last\n\\ No newline at end of file\n' },
    options: { contextLines: 3, wholeFile: false, ignoreWhitespace: false }, setOptions: () => {},
    showInvisibles, setShowInvisibles: () => {},
  }));
}

test('invisibles mark only content whitespace and preserve tabs and missing final newlines', () => {
  const visible = render(true);
  assert.match(visible, /invisible-character[^>]*>·</);
  assert.match(visible, /invisible-tab[^>]*>\t</);
  assert.match(visible, /invisible-character[^>]*>␍</);
  assert.equal((visible.match(/>↵<\/span>/g) ?? []).length, 2);
  assert.match(visible, /patch-text">\+last<\/span>/);
  const hidden = render(false);
  assert.doesNotMatch(hidden, /class="invisible-character/);
  assert.match(hidden, /\+new \ttext\r/);
});

test('Open file appears only when the diff has a working-tree file to open', () => {
  const props = {
    change: { path: 'notes.txt', group: 'commit' as const, status: 'M' },
    preview: { kind: 'text' as const, patch: '@@ -1 +1 @@\n-old\n+new\n' },
    options: { contextLines: 3, wholeFile: false, ignoreWhitespace: false }, setOptions: () => {},
    showInvisibles: false, setShowInvisibles: () => {},
  };
  assert.match(renderToStaticMarkup(React.createElement(Diff, { ...props, open: () => {} })), />Open file<\/button>/);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(Diff, props)), /Open file/);
});

test('every diff row maps to the new-side line it belongs to', () => {
  const lines = linesOf('@@ -3,4 +3,3 @@\n context\n-gone\n-also gone\n+added\n context\n@@ -0,0 +1 @@\n+first\n');
  assert.deepEqual(lines.map(line => [line.kind, line.at]), [
    ['hunk', 3], ['context', 3], ['del', 4], ['del', 4], ['add', 4], ['context', 5], ['hunk', 1], ['add', 1]]);
});
