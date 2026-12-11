import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildSync } from 'esbuild';
import type { RepositoryInfo } from '../src/types';
import type { MenuItem } from '../webview/menu';

const bundled = buildSync({ entryPoints: [join(import.meta.dirname, '../webview/sidebar.tsx')], bundle: true, write: false,
  format: 'cjs', platform: 'node', loader: { '.css': 'empty' }, external: ['react'] });
const loaded: { exports: Record<string, any> } = { exports: {} };
runInNewContext(bundled.outputFiles[0].text, {
  exports: loaded.exports, module: loaded, require: createRequire(join(import.meta.dirname, '../package.json')),
  acquireVsCodeApi: () => ({ getState: () => ({}), setState: () => {}, postMessage: () => {} }),
  document: { body: { dataset: {} } }, window: { addEventListener: () => {}, clearTimeout: () => {}, setTimeout: () => 0 },
});
const Sidebar = loaded.exports.Sidebar as React.ComponentType<any>;
const info: RepositoryInfo = { head: 'same-tip', branch: 'main', upstream: null, localBranches: ['main', 'feature/a', 'feature/b'],
  branchTips: { 'refs/heads/main': 'same-tip', 'refs/heads/feature/a': 'same-tip', 'refs/heads/feature/b': 'same-tip' },
  localUpstreams: {}, remoteBranches: [], remotes: [], tags: {} };
function render(keys: string[], expanded = ['locals', 'locals/feature'], overrides: Record<string, unknown> = {}) {
  const context = new Map<string, MenuItem[][] | (() => MenuItem[][])>();
  const noop = () => {};
  const html = renderToStaticMarkup(React.createElement(Sidebar, {
    root: '/repo', revision: 0, info, busy: false, branchStates: new Map(), selectedCommit: 'same-tip', selectedRevisions: new Set(keys),
    initialLayout: { expanded, pinnedBranches: [], branchOrder: 'alphabetical', width: 18, unstagedHeight: 50 },
    menus: { bindings: (title: string, groups: MenuItem[][] | (() => MenuItem[][])) => { context.set(title, groups); return {}; } },
    newStash: { label: 'New stash', run: noop }, comparisonItems: () => [], integrationItems: () => [],
    chooseRevision: noop, chooseRevisions: noop, saveLayout: noop, copy: noop, local: false, setLocal: noop, changeCount: 0, ...overrides,
  }));
  return { html, context };
}

test('only explicit branch selections get selected semantics when several branches share an inspected commit', () => {
  const { html } = render(['refs/heads/feature/a']);
  assert.match(html, /role="tree"[^>]*aria-multiselectable="true"/);
  assert.match(html, /data-revision-key="refs\/heads\/feature\/a"[^>]*class="branch-row selected marked-branch"[^>]*aria-selected="true"/);
  assert.match(html, /data-revision-key="refs\/heads\/feature\/b"[^>]*class="branch-row related-branch"[^>]*aria-selected="false"/);
  assert.doesNotMatch(html, />Local branches<small> · 1 selected/);
  assert.doesNotMatch(html, />feature<small> · 1 selected/);
});

test('collapsed selections are counted explicitly and heading menus retain sorting and creation during multiselect', () => {
  const { html, context } = render(['refs/heads/feature/a', 'refs/heads/feature/b'], ['locals']);
  assert.match(html, /2 selected · 2 hidden/);
  assert.match(html, />Local branches<small> · 2 selected/);
  assert.match(html, />feature<small> · 2 selected/);
  const groups = context.get('2 selected branches');
  assert.equal(typeof groups, 'function');
  const items = (groups as () => MenuItem[][])().flat();
  assert.ok(items.some(item => item.label === 'New branch…'));
  assert.ok(items.some(item => item.heading === 'Sort branches'));
  assert.ok(items.some(item => item.label === 'Clear selection'));
});

test('tag and remote menus expose creation and removal and disable changes while busy', () => {
  const calls: unknown[][] = [];
  const populated = { ...info, tags: { v1: 'same-tip' }, remotes: ['origin'] };
  const overrides = { info: populated, createTag: (tip: string) => calls.push(['tag', tip]),
    deleteTag: (ref: string, tip: string) => calls.push(['delete', ref, tip]),
    addRemote: () => calls.push(['add']), removeRemote: (remote: string) => calls.push(['remove', remote]) };
  const expanded = ['tags', 'remotes'];
  const { context } = render([], expanded, overrides);
  const item = (menus: typeof context, title: string, label: string) => {
    const groups = menus.get(title)!;
    return (typeof groups === 'function' ? groups() : groups).flat().find(entry => entry.label === label)!;
  };
  for (const [title, label] of [['Tags', 'New tag…'], ['refs/tags/v1', 'Delete local tag…'],
    ['Remotes', 'Add remote…'], ['origin', 'Remove remote…']]) {
    const action = item(context, title, label);
    assert.equal(action.disabled, false);
    action.run();
    const locked = render([], expanded, { ...overrides, busy: true }).context;
    assert.equal(item(locked, title, label).disabled, true);
  }
  assert.deepEqual(calls, [['tag', 'same-tip'], ['delete', 'refs/tags/v1', 'same-tip'], ['add'], ['remove', 'origin']]);
  const empty = render([], [], { info: { ...info, head: null } }).context;
  assert.equal(item(empty, 'Tags', 'New tag…').disabled, true);
  assert.equal(item(empty, 'Remotes', 'Add remote…').disabled, false);
});
