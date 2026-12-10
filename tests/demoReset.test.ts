import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const script = join(import.meta.dirname, '../scripts/demo.mjs');
const generate = (directory: string, reset = false) => execFileSync(process.execPath, [script, '--directory', directory, ...(reset ? ['--reset'] : [])],
  { encoding: 'utf8', stdio: 'pipe' });

test('ordinary demo reuse preserves edits and explicit reset recreates its original staged/unstaged exercise', t => {
  const base = mkdtempSync(join(tmpdir(), 'hunkmunk-demo-reset-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'sample');
  generate(root);
  writeFileSync(join(root, 'my-experiment'), 'keep until reset');
  generate(root);
  assert.equal(readFileSync(join(root, 'my-experiment'), 'utf8'), 'keep until reset');
  generate(root, true);
  assert.equal(existsSync(join(root, 'my-experiment')), false);
  assert.match(readFileSync(join(root, 'guide.md'), 'utf8'), /local weather/);
  const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  assert.match(status, /MM guide.md/);
  assert.equal(readFileSync(join(root, '.git', 'hunkmunk-sample-v1'), 'utf8'), 'hunkmunk-sample-v1');
});

test('ordinary demo reset refuses to replace an unrelated folder', t => {
  const base = mkdtempSync(join(tmpdir(), 'hunkmunk-demo-reset-safety-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'unrelated'); mkdirSync(root); writeFileSync(join(root, 'keep'), 'saved');
  assert.throws(() => generate(root, true), /Move the existing/);
  assert.equal(readFileSync(join(root, 'keep'), 'utf8'), 'saved');
});
