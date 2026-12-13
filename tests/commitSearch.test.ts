import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommitSearchSession } from '../webview/commitSearchSession';
import type { CommitSearchPage } from '../src/commitSearch';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('next and previous search matches select commits across result pages without losing earlier matches', async () => {
  const offsets: number[] = [];
  const session = new CommitSearchSession(async offset => {
    offsets.push(offset);
    return offset === 0 ? { hashes: ['new', 'middle'], hasMore: true } : { hashes: ['old'], hasMore: false };
  }, () => {});
  await session.load();
  const selected = () => session.state.hashes[session.state.index];
  assert.equal(selected(), 'new');
  await session.move(-1);
  assert.equal(selected(), 'new');
  await session.move(1);
  assert.equal(selected(), 'middle');
  await session.move(1);
  assert.equal(selected(), 'old');
  await session.move(1);
  assert.equal(selected(), 'old');
  await session.move(-1);
  assert.equal(selected(), 'middle');
  await session.move(-1);
  assert.equal(selected(), 'new');
  assert.deepEqual(offsets, [0, 2]);
});

test('replacing a search ignores stale replies and repeated navigation cannot start duplicate page requests', async () => {
  let resolve!: (page: CommitSearchPage) => void;
  let calls = 0, changes = 0;
  const session = new CommitSearchSession(() => {
    calls++;
    return new Promise(done => { resolve = done; });
  }, () => { changes++; });
  const pending = session.load();
  await session.load();
  await session.move(1);
  assert.equal(calls, 1);
  session.dispose();
  resolve({ hashes: ['stale'], hasMore: true });
  await pending;
  assert.equal(changes, 1);
  assert.deepEqual(session.state.hashes, []);
  await session.load();
  assert.equal(calls, 1);
  const next = new CommitSearchSession(async () => ({ hashes: ['current'], hasMore: false }), () => {});
  await next.load();
  assert.deepEqual(next.state.hashes, ['current']);
});

test('a failed next page preserves the current match and can be retried; no results never select a commit', async () => {
  let calls = 0;
  const session = new CommitSearchSession(async () => {
    if (++calls === 2) throw new Error('Search failed');
    return { hashes: [calls === 1 ? 'first' : 'second'], hasMore: calls === 1 };
  }, () => {});
  await session.load();
  await session.move(1);
  assert.equal(session.state.hashes[session.state.index], 'first');
  assert.equal(session.state.error, 'Search failed');
  await session.move(1);
  assert.equal(session.state.hashes[session.state.index], 'second');
  assert.equal(session.state.error, undefined);
  const empty = new CommitSearchSession(async () => ({ hashes: [], hasMore: false }), () => {});
  await empty.load();
  await empty.move(1); await empty.move(-1);
  assert.equal(empty.state.index, -1);
});

test('the inline search bar exposes match position, next/previous controls, keyboard navigation and close', () => {
  const bundled = buildSync({ entryPoints: [join(import.meta.dirname, '../webview/commitSearch.tsx')], bundle: true,
    write: false, format: 'cjs', platform: 'node', external: ['react'] });
  const loaded: { exports: Record<string, any> } = { exports: {} };
  runInNewContext(bundled.outputFiles[0].text, {
    exports: loaded.exports, module: loaded, require: createRequire(join(import.meta.dirname, '../package.json')),
    acquireVsCodeApi: () => ({ getState: () => ({}), setState: () => {}, postMessage: () => {} }),
    document: { body: { dataset: {} } }, window: { addEventListener: () => {}, clearTimeout: () => {}, setTimeout: () => 0 },
  });
  const directions: number[] = [];
  let closed = 0;
  const props = { term: 'needle', setTerm: () => {}, close: () => { closed++; }, inputRef: { current: null },
    search: { query: 'needle', hashes: ['first', 'second'], index: 0, hasMore: true, loading: false,
      move: (direction: number) => { directions.push(direction); } } };
  const Bar = loaded.exports.CommitSearchBar;
  const render = () => renderToStaticMarkup(React.createElement(Bar, props));
  assert.match(render(), /role="search"/);
  assert.match(render(), /1 of 2\+/);
  assert.match(render(), /aria-label="Previous matching commit"[^>]*disabled/);
  assert.doesNotMatch(render(), /aria-label="Next matching commit"[^>]*disabled/);
  const children = React.Children.toArray(Bar(props).props.children) as React.ReactElement<any>[];
  const input = children.find(child => child.type === 'input')!;
  let prevented = 0;
  for (const [key, shiftKey] of [['Enter', false], ['Enter', true], ['Escape', false]] as const) {
    input.props.onKeyDown({ key, shiftKey, preventDefault: () => { prevented++; }, stopPropagation: () => {} });
  }
  assert.deepEqual(directions, [1, -1]);
  assert.equal(closed, 1);
  assert.equal(prevented, 3);
  props.search.index = 1; props.search.hasMore = false;
  assert.match(render(), /2 of 2</);
  assert.match(render(), /aria-label="Next matching commit"[^>]*disabled/);
  props.search.hashes = []; props.search.index = -1;
  assert.match(render(), /No matches/);
});
