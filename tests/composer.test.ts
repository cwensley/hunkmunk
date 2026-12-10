import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';
import type { CommitMessageRequest } from '../src/types';

// Bundle away CSS and provide the VS Code bridge; React itself is shared with
// the server renderer so the actual composer can be checked without a browser.
const bundled = buildSync({ entryPoints: [join(import.meta.dirname, '../webview/composer.tsx')], bundle: true, write: false,
  format: 'cjs', platform: 'node', loader: { '.css': 'empty' }, external: ['react'] });
let state: Record<string, any> = { drafts: { '/repo': { summary: 'My normal draft', body: 'Normal description' } } };
const loaded: { exports: Record<string, any> } = { exports: {} };
runInNewContext(bundled.outputFiles[0].text, {
  exports: loaded.exports, module: loaded, require: createRequire(join(import.meta.dirname, '../package.json')),
  acquireVsCodeApi: () => ({ getState: () => state, setState: (value: typeof state) => { state = value; }, postMessage: () => {} }),
  document: { body: { dataset: {} } }, window: { addEventListener: () => {}, clearTimeout: () => {}, setTimeout: () => 0 },
});
const Composer = loaded.exports.CommitComposer as React.ComponentType<any>;
const review: CommitMessageRequest = { id: 'review', generatedMessage: 'Update submodules for PR #1', paths: ['modules/widget'], submitted: false };
const render = (request?: CommitMessageRequest) => renderToStaticMarkup(React.createElement(Composer, {
  root: '/repo', head: 'head', stagedCount: 1, hasStagedEdits: true, conflicts: false, amend: null,
  busy: !!request, onAmendChange: () => {}, onCommit: async () => {},
  review: request && { ...request, submit: async () => {}, cancel: async () => {} },
}));

test('the bottom composer remains editable while reviewing a pending operation and keeps normal drafts separate', () => {
  const html = render(review);
  assert.match(html, /Review submodule update commit/);
  assert.match(html, /value="Update submodules for PR #1"/);
  assert.match(html, /<textarea[^>]*aria-label="Commit description"/);
  assert.match(html, /Commit submodules and continue/);
  assert.doesNotMatch(html, /readOnly|Amend last commit|My normal draft/);
  assert.match(render(), /value="My normal draft"/);
  assert.equal(state.drafts['/repo'].body, 'Normal description');
});

test('review drafts support multiline descriptions, and submitted reviews lock until completion', () => {
  state.reviewDrafts = { '/repo': { generatedMessage: review.generatedMessage, summary: 'My submodule update', body: 'First paragraph.\n\nSecond paragraph.' } };
  const html = render(review);
  assert.match(html, /value="My submodule update"/);
  assert.match(html, /First paragraph\.\n\nSecond paragraph\./);
  const submitted = render({ ...review, submitted: true });
  assert.match(submitted, /readOnly/);
  assert.match(submitted, /Continuing…/);
  assert.match(submitted, /type="submit" disabled/);
});
