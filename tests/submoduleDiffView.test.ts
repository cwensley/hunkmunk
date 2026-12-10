import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';
import type { SubmoduleCommit, SubmoduleComparison } from '../src/types';

const bundled = buildSync({ entryPoints: [join(import.meta.dirname, '../webview/submoduleDiff.tsx')], bundle: true, write: false,
  format: 'cjs', platform: 'node', loader: { '.css': 'empty' }, external: ['react'] });
const loaded: { exports: Record<string, any> } = { exports: {} };
runInNewContext(bundled.outputFiles[0].text, {
  exports: loaded.exports, module: loaded, require: createRequire(join(import.meta.dirname, '../package.json')),
  acquireVsCodeApi: () => ({ getState: () => ({}), setState: () => {}, postMessage: () => {} }),
  document: { body: { dataset: {} } }, window: { addEventListener: () => {}, clearTimeout: () => {}, setTimeout: () => 0 },
});
const Summary = loaded.exports.SubmoduleSummary as React.ComponentType<any>;
const info = (hash: string, subject: string): SubmoduleCommit => ({ hash: hash.repeat(40), subject, author: 'Author', date: '2026-12-09T10:00:00Z', refs: 'origin/feature' });
const before = info('a', 'Current feature'), after = info('b', 'Incoming fix'), ancestor = info('c', 'Common base');
const data: SubmoduleComparison = { range: { path: 'modules/child', before: before.hash, after: after.hash, conflict: true }, initialized: true,
  before, after, ancestor, resolution: info('d', 'Merge the fixes'), relationship: 'diverged', added: 1, removed: 1,
  commits: [{ ...before, side: 'removed' }, { ...after, side: 'added' }], hasMore: false, files: [], workingChanges: [] };
const render = (comparison: SubmoduleComparison) => renderToStaticMarkup(React.createElement(Summary, { data: comparison, openCommit: () => {} }));

test('submodule conflict summaries show subjects, branch labels, ancestry and the resulting resolution', () => {
  const html = render(data);
  for (const text of ['Histories diverged', 'Current feature', 'Incoming fix', 'origin/feature', 'Author', 'Common ancestor', 'Common base', 'Resolved in submodule', 'Merge the fixes', 'Commits (2)']) assert.ok(html.includes(text), text);
  assert.match(html, /Reachable only from before\/current/); assert.match(html, /Reachable only from after\/incoming/);
  assert.match(html, /<code[^>]*>aaaaaaaaaa<\/code>/);
});

test('unavailable commits and deinitialized submodules show their recorded hashes without active open controls', () => {
  const html = render({ ...data, initialized: false, before: undefined, resolution: undefined, hasMore: true });
  assert.match(html, /Commit unavailable locally/);
  assert.match(html, /disabled=""/);
  assert.match(html, /Showing the first 100 commits/);
});
