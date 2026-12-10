import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CommitMessageRequests } from '../src/commitMessageRequests';

const details = { generatedMessage: 'Update submodules for PR #1', paths: ['modules/widget'] };

test('inline commit reviews can be restored, submitted once, and kept busy until the workflow finishes', async () => {
  const reviews = new CommitMessageRequests();
  const { request, result } = reviews.create('/parent', details);
  assert.deepEqual(reviews.current('/parent'), { ...details, id: request.id, submitted: false });
  assert.equal(reviews.current('/other'), null);
  assert.throws(() => reviews.respond('/other', request.id, { message: 'wrong repository' }), /no longer available/);
  assert.throws(() => reviews.create('/parent', details), /Finish reviewing/);
  reviews.respond('/parent', request.id, { message: 'Reviewed update', description: 'First paragraph.\n\nSecond paragraph.' });
  assert.deepEqual(await result, { message: 'Reviewed update', description: 'First paragraph.\n\nSecond paragraph.' });
  assert.equal(reviews.current('/parent')?.submitted, true);
  assert.throws(() => reviews.respond('/parent', request.id, {}), /no longer available/);
  reviews.finish('/other', request.id);
  assert.equal(reviews.current('/parent')?.submitted, true);
  reviews.finish('/parent', request.id);
  assert.equal(reviews.current('/parent'), null);
});

test('cancelling or closing a review releases the waiting workflow without a commit message', async () => {
  const reviews = new CommitMessageRequests();
  const cancelled = reviews.create('/parent', details);
  reviews.respond('/parent', cancelled.request.id, undefined);
  assert.equal(await cancelled.result, undefined);
  reviews.finish('/parent', cancelled.request.id);
  const closed = reviews.create('/parent', details);
  const another = reviews.create('/other', details);
  reviews.dispose();
  assert.equal(await closed.result, undefined);
  assert.equal(await another.result, undefined);
  assert.equal(reviews.current('/parent'), null);
  assert.equal(reviews.current('/other'), null);
});
