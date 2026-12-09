import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryActivity } from '../webview/queryActivity';

test('loading waits for every query, includes discovery, and ignores other repositories', () => {
  const activity = new QueryActivity();
  const states: number[] = [];
  const unsubscribe = activity.subscribe(() => states.push(activity.count('/repo')));
  const discover = activity.begin();
  const history = activity.begin('/repo');
  const diff = activity.begin('/repo');
  const other = activity.begin('/other');
  assert.equal(activity.count('/repo'), 3);
  assert.equal(activity.count('/other'), 2);
  discover();
  diff();
  assert.equal(activity.count('/repo'), 1);
  history();
  assert.equal(activity.count('/repo'), 0);
  assert.equal(activity.count('/other'), 1);
  history(); // Releasing a cancelled or completed query twice cannot clear another query.
  assert.equal(activity.count('/other'), 1);
  assert.deepEqual(states, [1, 2, 3, 3, 2, 1, 0]);
  unsubscribe();
  other();
  assert.equal(activity.count('/other'), 0);
  assert.equal(states.length, 7);
});
