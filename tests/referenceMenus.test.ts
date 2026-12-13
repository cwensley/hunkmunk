import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commitReferenceMenus } from '../webview/referenceMenus';
import type { RepositoryInfo } from '../src/types';

const info: RepositoryInfo = { head: 'tip', branch: 'main', upstream: 'origin/main',
  localBranches: ['main', 'feature', 'occupied'], remoteBranches: [{ remote: 'origin', branch: 'main' }, { remote: 'team/origin', branch: 'feature/topic' }],
  remotes: ['origin', 'team/origin'], tags: { v1: 'tip', old: 'other' }, localUpstreams: { main: 'refs/remotes/origin/main' },
  branchTips: { 'refs/heads/main': 'tip', 'refs/heads/feature': 'tip', 'refs/heads/occupied': 'tip',
    'refs/remotes/origin/main': 'tip', 'refs/remotes/team/origin/feature/topic': 'tip' } };
function context(busy = false) {
  const calls: unknown[] = [];
  const record = (...args: unknown[]) => { calls.push(args); };
  return { calls, info, busy, branchStates: new Map([['refs/heads/occupied', { kind: 'occupied' } as any]]),
    execute: record, copy: record, pullRequest: record, editBranch: record, deleteReference: record,
    checkoutTag: record, createBranch: record, comparisonItems: () => [], integrationItems: () => [] };
}

test('each ref at the commit has an independent submenu including paired upstreams and hidden tags', () => {
  const ctx = context();
  const menus = commitReferenceMenus('tip', ctx);
  assert.deepEqual(menus.map(item => item.label), ['Local branch: main', 'Local branch: feature', 'Local branch: occupied',
    'Remote branch: origin/main', 'Remote branch: team/origin/feature/topic', 'Tag: v1']);
  const action = (label: string, action: string) => menus.find(item => item.label === label)!.children!.flat().find(item => item.label === action)!;
  assert.equal(action('Local branch: main', 'Check out').disabled, true);
  assert.equal(action('Local branch: main', 'Delete branch…').disabled, true);
  assert.equal(action('Local branch: occupied', 'Check out').disabled, true);
  assert.equal(action('Local branch: occupied', 'Delete branch…').disabled, true);
  action('Local branch: feature', 'Check out').run();
  action('Local branch: feature', 'Rename branch…').run();
  action('Local branch: feature', 'Set tracking reference…').run();
  action('Local branch: main', 'Change tracking reference…').run();
  action('Remote branch: team/origin/feature/topic', 'Delete remote branch…').run();
  action('Remote branch: team/origin/feature/topic', 'Copy branch name').run();
  action('Tag: v1', 'Check out tag (detached HEAD)').run();
  assert.deepEqual(ctx.calls, [[{ kind: 'checkout', branch: 'feature' }], ['rename', 'feature', 'tip'],
    ['tracking', 'feature', 'tip'], ['tracking', 'main', 'tip'],
    ['refs/remotes/team/origin/feature/topic', 'tip'], ['team/origin/feature/topic'], ['refs/tags/v1', 'tip']]);
});

test('busy state blocks mutations while retaining copy and comparison actions', () => {
  const menus = commitReferenceMenus('tip', context(true));
  for (const item of menus.flatMap(menu => menu.children!.flat())) {
    if (item.label.startsWith('Copy')) assert.ok(!item.disabled);
    else assert.equal(item.disabled, true, item.label);
  }
  assert.deepEqual(commitReferenceMenus('other-commit', context()), []);
});
