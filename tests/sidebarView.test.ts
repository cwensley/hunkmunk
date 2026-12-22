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
const Toolbar = loaded.exports.Toolbar;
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

test('Open in includes a view-PR action only for the current checkout and opens the existing PR', () => {
  let viewed = 0;
  const noop = () => {};
  const currentPR = { branch: 'main', number: 42, url: 'https://github.com/base/project/pull/42' };
  const items = (pr: typeof currentPR | undefined, current: RepositoryInfo = info) => {
    let groups: MenuItem[][] = [];
    const toolbar = Toolbar({ info: current, root: '/repo', busy: false, branchStates: new Map(),
      currentPR: pr, openCurrentPR: () => { viewed++; },
      menus: { bindings: () => ({}), show: (_target: unknown, title: string, menu: MenuItem[][]) => {
        assert.equal(title, 'Open in'); groups = menu;
      } },
      execute: noop, pullRequest: noop, openRemote: noop, copy: noop, refresh: noop, clean: noop,
      openTerminal: noop, revealRepository: noop, fileManagerLabel: 'Finder' });
    const buttons = React.Children.toArray(toolbar.props.children) as React.ReactElement<any>[];
    const open = buttons.find(button => button.type === 'button' && React.Children.toArray(button.props.children)[0] === 'Open in')!;
    open.props.onClick({ currentTarget: {} });
    return groups.flat();
  };
  const action = items(currentPR).find(item => item.label === 'View PR #42 on GitHub')!;
  assert.ok(action);
  action.run();
  assert.equal(viewed, 1);
  assert.equal(items(undefined).some(item => item.label.startsWith('View PR')), false);
  assert.equal(items({ ...currentPR, branch: 'other' }).some(item => item.label.startsWith('View PR')), false);
  assert.equal(items(currentPR, { ...info, branch: null }).some(item => item.label.startsWith('View PR')), false);
});

test('branch, remote branch, and tag menus create a branch at their tip, optionally checking it out', () => {
  const calls: unknown[][] = [];
  const populated = { ...info, tags: { v1: 'tag-tip' }, remotes: ['origin'], remoteBranches: [{ remote: 'origin', branch: 'topic' }],
    branchTips: { ...info.branchTips, 'refs/remotes/origin/topic': 'remote-tip' } };
  const overrides = { info: populated, createBranch: (tip: string, checkout?: boolean) => calls.push([tip, checkout]) };
  const expanded = ['locals', 'locals/feature', 'tags', 'remotes', 'remotes/origin'];
  const { context } = render([], expanded, overrides);
  const item = (menus: typeof context, title: string, label: string) => {
    const groups = menus.get(title)!;
    return (typeof groups === 'function' ? groups() : groups).flat().find(entry => entry.label === label)!;
  };
  for (const title of ['Local branches', 'feature/a', 'origin/topic', 'refs/tags/v1']) {
    item(context, title, 'New branch…').run();
    item(context, title, 'New branch and check out…').run();
    assert.equal(item(render([], expanded, { ...overrides, busy: true }).context, title, 'New branch and check out…').disabled, true);
  }
  assert.deepEqual(calls, [['same-tip', undefined], ['same-tip', true], ['same-tip', undefined], ['same-tip', true],
    ['remote-tip', undefined], ['remote-tip', true], ['tag-tip', undefined], ['tag-tip', true]]);
});

test('section headings that can add something carry a + button, disabled while busy', () => {
  const populated = { ...info, tags: { v1: 'same-tip' }, remotes: ['origin'] };
  const overrides = { info: populated, stashes: { value: [] } };
  const labels = ['Create Worktree', 'New branch and check out', 'Add remote', 'New tag', 'New stash'];
  const buttons = (html: string) => [...html.matchAll(/<button[^>]*class="section-add"[^>]*>/g)].map(match => match[0]);
  const idle = buttons(render([], [], overrides).html);
  assert.deepEqual(idle.map(button => /aria-label="([^"]*)"/.exec(button)![1]), labels);
  assert.ok(idle.slice(0, 4).every(button => !/ disabled=""/.test(button)));
  // The stash button follows newStash, which the repository view disables.
  assert.ok(buttons(render([], [], { ...overrides, busy: true }).html).slice(0, 4).every(button => / disabled=""/.test(button)));
});
