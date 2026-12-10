import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';

const bundled = buildSync({ entryPoints: [join(import.meta.dirname, '../webview/mergeEditor.tsx')], bundle: true, write: false,
  format: 'cjs', platform: 'node', loader: { '.css': 'empty' }, external: ['react'] });
const loaded: { exports: Record<string, any> } = { exports: {} };
runInNewContext(bundled.outputFiles[0].text, {
  exports: loaded.exports, module: loaded, require: createRequire(join(import.meta.dirname, '../package.json')),
});
const Editor = loaded.exports.MergeEditor as React.ComponentType<any>;
const render = (text: string, busy = false) => renderToStaticMarkup(React.createElement(Editor, {
  id: 'test', working: { text, token: 'working' }, token: 'stages', busy, save: async () => {},
}));

test('the merge editor exposes three aligned panes, both per-conflict choices, navigation and editable result', () => {
  const html = render('context\n<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> incoming\nbetween\n<<<<<<< HEAD\nleft 2\n=======\nright 2\n>>>>>>> incoming\n');
  assert.match(html, /aria-label="Current \(left\)"/);
  assert.match(html, /aria-label="Merged result"/);
  assert.match(html, /aria-label="Incoming \(right\)"/);
  assert.match(html, /Conflict 1 of 2 · 2 unresolved/);
  assert.match(html, /aria-label="Use left for conflict 1"/);
  assert.match(html, /aria-label="Use right for conflict 2"/);
  assert.match(html, /aria-label="Previous conflict" disabled/);
  assert.match(html, /aria-label="Next conflict"/);
  assert.match(html, /<textarea[^>]*aria-label="Merged conflict 1"/);
  assert.doesNotMatch(html, /readOnly/);
  assert.match(html, /disabled="">Save and stage resolution/);
});

test('externally resolved text can be saved, while busy and malformed conflicts cannot be submitted', () => {
  assert.match(render('resolved\n'), /merge-save">Save and stage resolution/);
  assert.match(render('resolved\n', true), /readOnly/);
  assert.match(render('resolved\n', true), /disabled="">Save and stage resolution/);
  const malformed = render('<<<<<<< HEAD\nincomplete');
  assert.match(malformed, /incomplete or nested/);
  assert.doesNotMatch(malformed, />Save and stage resolution</);
});
