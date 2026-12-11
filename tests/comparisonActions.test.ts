import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comparisonActions } from '../webview/comparisonActions';
import type { RepositoryInfo } from '../src/types';

const info: RepositoryInfo = { head: 'main-tip', branch: 'main', upstream: null, localBranches: ['main', 'feature'],
  remoteBranches: [], remotes: ['origin'], tags: {}, localUpstreams: { feature: 'refs/remotes/origin/feature' },
  branchTips: { 'refs/heads/main': 'main-tip', 'refs/heads/feature': 'feature-tip', 'refs/remotes/origin/feature': 'upstream-tip' } };

test('comparison commands preserve base-to-target direction and full ref identities', () => {
  const comparisons: string[][] = [], pickers: string[] = [];
  const actions = comparisonActions(info, 'feature-tip', 'refs/heads/feature', (base, target) => comparisons.push([base, target]), target => pickers.push(target));
  actions.forEach(action => action.run());
  assert.deepEqual(comparisons, [['refs/heads/main', 'refs/heads/feature'], ['refs/remotes/origin/feature', 'refs/heads/feature']]);
  assert.deepEqual(pickers, ['refs/heads/feature']);
  assert.ok(actions.every(action => !action.disabled));
});

test('same-current and unavailable-upstream comparisons are disabled, and detached HEAD is a valid base', () => {
  assert.equal(comparisonActions(info, info.head!, 'refs/heads/main', () => {}, () => {})[0].disabled, true);
  assert.equal(comparisonActions(info, info.head!, undefined, () => {}, () => {})[0].disabled, true);
  const missing = comparisonActions({ ...info, branchTips: {} }, 'feature-tip', 'refs/heads/feature', () => {}, () => {});
  assert.equal(missing.find(action => action.label === 'Compare with upstream')?.disabled, true);
  let compared: string[] | undefined;
  comparisonActions({ ...info, branch: null }, 'other', undefined, (base, target) => { compared = [base, target]; }, () => {})[0].run();
  assert.deepEqual(compared, ['main-tip', 'other']);
  assert.equal(comparisonActions(undefined, 'other', undefined, () => {}, () => {})[0].disabled, true);
});
