import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../src/git';
import { OperationLog } from '../src/operationLog';

test('operation output follows the initiating request and includes real Git output and outcomes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hunkmunk-log-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await git(root, ['init', '-q']);
  const lines: string[] = [];
  const states: string[] = [];
  const log = new OperationLog(line => lines.push(line), key => states.push(log.current(key)));
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const commit = log.run(root, 'Committing…', async () => {
    await gate;
    await git(root, ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign',
      '--allow-empty', '-m', 'Initial commit\n\nPrivate body']);
  });
  await log.run(root, 'Discarding…', async () => null);
  await git(root, ['branch', '--list', 'outside-operation']);
  resume();
  await commit;
  assert.deepEqual(states, ['Committing…', 'Committing… · Discarding…', 'Committing…', '']);
  assert.match(lines.join('\n'), /#1\] \$ git commit/);
  assert.ok(lines.some(line => line.includes('#1]') && line.includes('root-commit')));
  assert.ok(lines.some(line => line.includes('#2] Cancelled')));
  assert.ok(lines.some(line => line.includes('#1] Completed')));
  assert.ok(!lines.some(line => line.includes('Private body') || line.includes('outside-operation')));

  await log.run(root, 'Pushing branches…', async () => ({ error: 'One branch failed' }));
  await assert.rejects(log.run(root, 'Fetching…', async () => { throw Error('Failed at https://user:secret@host/repo'); }));
  assert.equal(log.current(root), '');
  assert.ok(lines.some(line => line.includes('Completed with errors')));
  assert.ok(lines.some(line => line.includes('#4] Failed ·')));
  assert.ok(lines.every(line => !line.includes('secret')));
});
