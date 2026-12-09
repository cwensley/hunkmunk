import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { cleanRepository, prepareClean, type CleanMode } from '../src/clean';
import { git, status } from '../src/git';

function fixture(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'hunkmunk-clean-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test',
    '-c', 'user.email=test@example.test', '-c', 'commit.gpgSign=false', '-c', 'protocol.file.allow=always', ...args],
  { cwd, stdio: 'pipe' });
  function repository(name: string) {
    const root = join(base, name);
    mkdirSync(root);
    run(root, 'init', '-q', '-b', 'main');
    writeFileSync(join(root, 'tracked'), 'original');
    writeFileSync(join(root, '.gitignore'), 'ignored\n');
    run(root, 'add', '.');
    run(root, 'commit', '-qm', 'Initial');
    return root;
  }
  function dirty(root: string) {
    writeFileSync(join(root, 'tracked'), 'staged');
    run(root, 'add', 'tracked');
    writeFileSync(join(root, 'tracked'), 'unstaged');
    writeFileSync(join(root, 'untracked'), 'untracked');
    writeFileSync(join(root, 'ignored'), 'ignored');
  }
  async function clean(root: string, mode: CleanMode) {
    await cleanRepository(root, mode, await prepareClean(root, mode));
  }
  return { run, repository, dirty, clean };
}

test('full clean restores HEAD and removes ignored files, directories and untracked repositories', async t => {
  const { repository, run, dirty, clean } = fixture(t);
  const root = repository('parent');
  run(root, 'branch', 'keep');
  dirty(root);
  run(root, 'stash', 'push', '-u', '-m', 'keep stash');
  const stash = await git(root, ['rev-parse', 'refs/stash']);
  dirty(root);
  mkdirSync(join(root, 'build'));
  writeFileSync(join(root, 'build', 'artifact'), 'output');
  run(root, 'clone', '-q', repository('unrelated'), 'nested repo');
  await clean(root, 'repository');
  assert.deepEqual(await status(root), []);
  assert.equal(readFileSync(join(root, 'tracked'), 'utf8'), 'original');
  for (const name of ['ignored', 'untracked', 'build', 'nested repo']) assert.equal(existsSync(join(root, name)), false);
  assert.equal(await git(root, ['branch', '--show-current']), 'main\n');
  assert.equal(await git(root, ['rev-parse', 'refs/stash']), stash);
  assert.equal((await git(root, ['branch', '--list', 'keep'])).trim(), 'keep');
});

test('repository-only cleanup preserves registered submodule contents and checkout', async t => {
  const { repository, run, dirty, clean } = fixture(t);
  const root = repository('parent'), source = repository('source');
  run(root, 'submodule', 'add', source, 'child with spaces');
  run(root, 'commit', '-qam', 'Add module');
  const child = join(root, 'child with spaces');
  dirty(child);
  const before = await status(child);
  dirty(root);
  await clean(root, 'repository');
  assert.deepEqual(await status(child), before);
  assert.equal(existsSync(join(child, 'ignored')), true);
  assert.equal(existsSync(join(root, 'ignored')), false);
});

test('recursive cleanup resets nested modules to recorded commits and leaves uninitialized modules alone', async t => {
  const { repository, run, dirty, clean } = fixture(t);
  const root = repository('parent'), source = repository('source'), nested = repository('nested');
  run(source, 'submodule', 'add', nested, 'nested module');
  run(source, 'commit', '-qam', 'Add nested');
  run(root, 'submodule', 'add', source, 'child');
  run(root, 'submodule', 'add', nested, 'uninitialized');
  run(root, 'commit', '-qam', 'Add modules');
  run(root, 'submodule', 'update', '--init', '--recursive');
  run(root, 'submodule', 'deinit', '-f', 'uninitialized');
  const child = join(root, 'child'), deep = join(child, 'nested module');
  const target = await git(child, ['rev-parse', 'HEAD']);
  run(child, 'switch', '-qc', 'local');
  run(child, 'commit', '--allow-empty', '-qm', 'Local commit');
  dirty(root); dirty(child); dirty(deep);
  await clean(root, 'submodules');
  for (const dir of [root, child, deep]) {
    assert.deepEqual(await status(dir), []);
    assert.equal(existsSync(join(dir, 'ignored')), false);
  }
  assert.equal(await git(child, ['rev-parse', 'HEAD']), target);
  assert.equal(await git(child, ['branch', '--show-current']), '');
  assert.equal(existsSync(join(root, 'uninitialized', '.git')), false);
});

test('initialize mode reconnects deinitialized submodules recursively using saved metadata', async t => {
  const { repository, run, clean } = fixture(t);
  const root = repository('parent'), source = repository('source'), nested = repository('nested');
  run(source, 'submodule', 'add', nested, 'nested');
  run(source, 'commit', '-qam', 'Add nested');
  run(root, 'submodule', 'add', source, 'child');
  run(root, 'commit', '-qam', 'Add module');
  run(root, 'submodule', 'update', '--init', '--recursive');
  run(root, 'submodule', 'deinit', '-f', 'child');
  await clean(root, 'initialize');
  assert.equal(readFileSync(join(root, 'child', 'nested', 'tracked'), 'utf8'), 'original');
  assert.deepEqual(await status(root), []);
});

test('clean rejects changed checkouts and in-progress operations before deleting files', async t => {
  const { repository, run, dirty } = fixture(t);
  const root = repository('parent');
  dirty(root);
  const plan = await prepareClean(root, 'repository');
  run(root, 'switch', '-qc', 'other');
  await assert.rejects(cleanRepository(root, 'repository', plan), /checkout or submodules changed/);
  assert.equal(existsSync(join(root, 'ignored')), true);
  writeFileSync(join(root, '.git', 'MERGE_HEAD'), plan.head + '\n');
  await assert.rejects(prepareClean(root, 'repository'), /Finish or abort/);
  assert.equal(readFileSync(join(root, 'tracked'), 'utf8'), 'unstaged');
});

test('staged submodule removals are validated before cleaning and restored from HEAD', async t => {
  const { repository, run, dirty, clean } = fixture(t);
  const root = repository('parent'), source = repository('source');
  run(root, 'submodule', 'add', source, 'child');
  run(root, 'commit', '-qam', 'Add module');
  const child = join(root, 'child');
  dirty(root); dirty(child);
  run(root, 'rm', '--cached', 'child');
  const metadata = join(root, '.git', 'modules', 'child', 'MERGE_HEAD');
  writeFileSync(metadata, (await git(child, ['rev-parse', 'HEAD'])).trim() + '\n');
  await assert.rejects(prepareClean(root, 'submodules'), /Finish or abort/);
  assert.equal(existsSync(join(root, 'ignored')), true);
  rmSync(metadata);
  await clean(root, 'submodules');
  assert.deepEqual(await status(root), []);
  assert.deepEqual(await status(child), []);
  assert.equal(existsSync(join(child, 'ignored')), false);
});
