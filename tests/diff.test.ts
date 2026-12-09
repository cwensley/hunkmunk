import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Diff } from '../webview/diff';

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
