import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { git } from '../src/git';
import { moduleParent, openableSubmodule, submodules } from '../src/submodules';

function fixture(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hunkmunk-submodules-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', '-c', 'protocol.file.allow=always', ...args],
  { cwd, stdio: 'pipe' });
  function repository(name: string) {
    const root = join(base, name);
    mkdirSync(root);
    run(root, 'init', '-q', '-b', 'main');
    run(root, 'commit', '-qm', name, '--allow-empty');
    return root;
  }
  return { repository, run };
}

test('submodule navigation follows registered children and isolates deinitialized worktrees', async t => {
  const { repository, run } = fixture(t);
  const parent = repository('parent'), source = repository('source'), nested = repository('nested');
  assert.deepEqual(await submodules(parent), []);
  run(source, 'submodule', 'add', nested, 'nested-module');
  run(source, 'commit', '-qam', 'Add nested module');
  const name = 'modules/child with spaces';
  const child = join(parent, name);
  run(parent, 'submodule', 'add', '--name', 'custom-name', source, name);
  run(parent, 'submodule', 'update', '--init', '--recursive');
  assert.deepEqual(await submodules(parent), [{ path: name, initialized: true }]);
  assert.equal(await moduleParent(parent), undefined);
  assert.equal(await openableSubmodule(parent, name), child);
  assert.equal(await openableSubmodule(child, 'nested-module'), join(child, 'nested-module'));
  await assert.rejects(openableSubmodule(parent, name + '/nested-module'));
  run(parent, 'submodule', 'deinit', '-f', '--', name);
  assert.deepEqual(await submodules(parent), [{ path: name, initialized: false }]);
  await assert.rejects(openableSubmodule(parent, name), /Initialize/);
  await assert.rejects(git(child, ['rev-parse', '--show-toplevel']));
  writeFileSync(join(parent, '.gitmodules'), '[submodule "outside"]\npath = ../source\n');
  assert.deepEqual(await submodules(parent), []);
});
