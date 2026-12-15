import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { operate } from '../src/operations';
import { git, status } from '../src/git';
import { discard, formerSubmodulePaths, prepareDiscard } from '../src/discard';
import { moduleParent, openableSubmodule, submodules } from '../src/submodules';
import { openableWorktree, worktrees } from '../src/worktrees';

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

test('absorbed submodule worktrees resolve to the checkout rather than Git metadata', async t => {
  const { repository, run } = fixture(t);
  const parent = repository('parent'), source = repository('source');
  const child = join(parent, 'modules/child');
  run(parent, 'submodule', 'add', source, 'modules/child');
  const entries = await worktrees(child);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, child);
  assert.equal(entries[0].current, true);
  assert.equal(await openableWorktree(child, child), child);
  const linked = join(parent, 'linked-child');
  run(child, 'worktree', 'add', '-qb', 'linked', linked);
  assert.equal((await worktrees(linked)).find(entry => entry.main)?.path, child);
  assert.equal(await openableWorktree(linked, child), child);
});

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

test('discard restores the staged gitlink and only the selected submodule contents', async t => {
  const { repository, run } = fixture(t);
  const root = repository('parent'), source = repository('source');
  writeFileSync(join(source, 'tracked'), 'base');
  writeFileSync(join(source, '.gitignore'), 'ignored\n');
  run(source, 'add', '.');
  run(source, 'commit', '-qm', 'Tracked files');
  const name = 'modules/child with spaces', child = join(root, name);
  run(root, 'submodule', 'add', source, name);
  run(root, 'commit', '-qam', 'Register submodule');
  run(child, 'switch', '-qc', 'topic');
  run(child, 'commit', '--allow-empty', '-qm', 'Staged pointer');
  const target = (await git(child, ['rev-parse', 'HEAD'])).trim();
  run(root, 'add', '--', name);
  run(child, 'commit', '--allow-empty', '-qm', 'Local commit');
  const tip = (await git(child, ['rev-parse', 'HEAD'])).trim();
  writeFileSync(join(root, 'outside'), 'keep');
  writeFileSync(join(child, 'tracked'), 'edited');
  writeFileSync(join(child, 'new'), 'delete');
  writeFileSync(join(child, 'ignored'), 'keep');
  const changes = (await status(root)).filter(c => c.path === name && c.group === 'unstaged');
  const plan = await prepareDiscard(root, changes);
  assert.equal(plan.modules[0].target, target);
  writeFileSync(join(child, 'later'), 'appeared during confirmation');
  await assert.rejects(discard(root, changes, plan), /selection changed/i);
  assert.equal(readFileSync(join(child, 'new'), 'utf8'), 'delete');
  run(child, 'add', 'tracked');
  await assert.rejects(discard(root, changes), /staged changes/);
  run(child, 'restore', '--staged', 'tracked');
  await discard(root, changes);
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), target);
  assert.equal((await git(child, ['branch', '--show-current'])).trim(), '');
  assert.equal((await git(child, ['rev-parse', 'topic'])).trim(), tip);
  assert.equal(readFileSync(join(child, 'tracked'), 'utf8'), 'base');
  assert.equal(existsSync(join(child, 'new')), false);
  assert.equal(readFileSync(join(child, 'ignored'), 'utf8'), 'keep');
  assert.equal(readFileSync(join(root, 'outside'), 'utf8'), 'keep');
  assert.deepEqual((await status(root)).filter(c => c.path === name), [{ path: name, status: 'M', group: 'staged' }]);
  rmSync(child, { recursive: true });
  await discard(root, (await status(root)).filter(c => c.path === name && c.group === 'unstaged'));
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), target);
  writeFileSync(join(child, 'tracked'), 'saved staged edit');
  run(child, 'add', 'tracked');
  rmSync(child, { recursive: true });
  await assert.rejects(discard(root, (await status(root)).filter(c => c.group === 'unstaged' && c.path === name)), /saved index/);
  assert.equal(existsSync(child), false);
});

test('discard preserves staged edits in a nested submodule at its recorded commit', async t => {
  const { repository, run } = fixture(t);
  const root = repository('parent'), source = repository('source'), nested = repository('nested');
  writeFileSync(join(nested, 'file'), 'original');
  run(nested, 'add', 'file');
  run(nested, 'commit', '-qm', 'Add file');
  run(source, 'submodule', 'add', nested, 'nested');
  run(source, 'commit', '-qam', 'Add nested submodule');
  run(root, 'submodule', 'add', source, 'child');
  run(root, 'commit', '-qam', 'Add child');
  run(root, 'submodule', 'update', '--init', '--recursive');
  const worktree = join(root, 'child', 'nested');
  writeFileSync(join(worktree, 'file'), 'staged');
  run(worktree, 'add', 'file');
  writeFileSync(join(worktree, 'file'), 'working');
  writeFileSync(join(worktree, 'new'), 'delete');
  await discard(root, await status(root));
  assert.equal(readFileSync(join(worktree, 'file'), 'utf8'), 'staged');
  assert.equal(existsSync(join(worktree, 'new')), false);
  assert.deepEqual(await status(worktree), [{ path: 'file', status: 'M', group: 'staged' }]);
});

test('discard trashes only a verified former submodule checkout after switching branches', async t => {
  const { repository, run } = fixture(t);
  const root = repository('parent'), source = repository('source');
  writeFileSync(join(source, '.gitignore'), 'ignored\n');
  run(source, 'add', '.gitignore');
  run(source, 'commit', '-qm', 'Ignore build output');
  const name = 'libs/child with spaces', child = join(root, name);
  run(root, 'switch', '-qc', 'with-module');
  run(root, 'submodule', 'add', '--name', 'different-name', source, name);
  run(root, 'commit', '-qam', 'Add submodule');
  writeFileSync(join(child, 'work'), 'local edit');
  writeFileSync(join(child, 'ignored'), 'build output');
  run(child, 'add', 'work');
  run(root, 'switch', '-q', 'main');
  const separate = join(root, 'standalone');
  run(root, 'clone', '-q', source, separate);
  const changes = await status(root);
  const selected = changes.filter(c => c.path === name);
  assert.deepEqual(selected, [{ path: name, untrackedDirectory: true, status: '??', group: 'unstaged' }]);
  await assert.rejects(prepareDiscard(root, changes), /not a former submodule/);
  const plan = await prepareDiscard(root, selected);
  assert.deepEqual(formerSubmodulePaths(plan), [child]);
  const trash = join(root, '..', 'trash');
  const moveToTrash = async (dir: string) => { assert.equal(dir, child); renameSync(dir, trash); };
  run(root, 'switch', '-q', 'with-module');
  await assert.rejects(discard(root, selected, plan, moveToTrash), /selection changed/i);
  assert.equal(existsSync(child), true);
  run(root, 'switch', '-q', 'main');
  await discard(root, selected, plan, moveToTrash);
  assert.equal(existsSync(child), false);
  assert.equal(readFileSync(join(trash, 'work'), 'utf8'), 'local edit');
  assert.equal(readFileSync(join(trash, 'ignored'), 'utf8'), 'build output');
  assert.equal(existsSync(join(root, '.git', 'modules', 'different-name', 'index')), true);
  assert.equal(existsSync(join(separate, '.git')), true);
  assert.deepEqual(await status(root), changes.filter(c => c.path !== name));
});

function checkoutFixture(t: TestContext) {
  const { repository, run } = fixture(t);
  const root = repository('parent'), source = repository('source'), nestedSource = repository('nested');
  writeFileSync(join(nestedSource, 'file'), 'nested base\n');
  run(nestedSource, 'add', '.');
  run(nestedSource, 'commit', '-qm', 'Nested base');
  run(source, 'submodule', 'add', nestedSource, 'nested');
  writeFileSync(join(source, 'file'), 'base\n');
  run(source, 'add', '.');
  run(source, 'commit', '-qm', 'Base');
  const before = run(source, 'rev-parse', 'HEAD').toString().trim();
  run(root, 'submodule', 'add', source, 'child with spaces');
  run(root, 'submodule', 'add', source, 'clean sibling');
  run(root, 'submodule', 'update', '--init', '--recursive');
  writeFileSync(join(root, 'parent-file'), 'parent base\n');
  run(root, 'add', '.');
  run(root, 'commit', '-qm', 'Old modules');
  run(root, 'switch', '-qc', 'next');
  const child = join(root, 'child with spaces'), nested = join(child, 'nested');
  writeFileSync(join(nested, 'file'), 'nested next\n');
  run(nested, 'commit', '-qam', 'Nested next');
  const nestedNext = run(nested, 'rev-parse', 'HEAD').toString().trim();
  run(nested, 'branch', 'next', nestedNext);
  writeFileSync(join(child, 'file'), 'next\n');
  run(child, 'add', '.');
  run(child, 'commit', '-qm', 'Next');
  const after = run(child, 'rev-parse', 'HEAD').toString().trim();
  // Share the new objects with the sibling without fetching from the network.
  run(join(root, 'clean sibling'), 'fetch', '--no-recurse-submodules', child, 'HEAD');
  run(join(root, 'clean sibling', 'nested'), 'fetch', nested, 'HEAD');
  run(join(root, 'clean sibling'), 'branch', 'next', after);
  run(join(root, 'clean sibling', 'nested'), 'branch', 'next', nestedNext);
  run(join(root, 'clean sibling'), 'checkout', '--detach', after);
  run(root, 'add', '.');
  run(root, 'commit', '-qm', 'New modules');
  run(root, 'switch', '--no-recurse-submodules', 'main');
  run(child, 'checkout', '--detach', before);
  run(child, 'submodule', 'update', '--checkout', '--recursive');
  run(join(root, 'clean sibling'), 'checkout', '--detach', before);
  run(root, 'config', 'submodule.recurse', 'true');
  // Keep test identity available to the production Git commands used by stash.
  run(root, 'config', 'user.name', 'Test');
  run(root, 'config', 'user.email', 'test@example.test');
  return { root, child, nested, before, after, nestedNext, run };
}

test('branch switches update clean submodules recursively, including new tracking branches', async t => {
  const { root, child, nested, after, nestedNext, run } = checkoutFixture(t);
  run(root, 'remote', 'add', 'origin', root);
  run(root, 'update-ref', 'refs/remotes/origin/topic', 'next');
  run(root, 'submodule', 'deinit', '--', 'clean sibling');
  await operate(root, { kind: 'checkout', branch: 'topic', remote: 'origin' });
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), after);
  assert.equal((await git(nested, ['rev-parse', 'HEAD'])).trim(), nestedNext);
  assert.equal((await git(join(root, 'clean sibling'), ['rev-parse', 'HEAD'])).trim(), after);
});

function configurePull(root: string, run: ReturnType<typeof checkoutFixture>['run']) {
  run(root, 'config', 'branch.main.remote', '.');
  run(root, 'config', 'branch.main.merge', 'refs/heads/next');
}

test('pull initializes submodules and updates their recorded commits recursively', async t => {
  const { root, child, nested, after, nestedNext, run } = checkoutFixture(t);
  configurePull(root, run);
  run(root, 'submodule', 'deinit', '--', 'clean sibling');
  await operate(root, { kind: 'pull' });
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), after);
  assert.equal((await git(nested, ['rev-parse', 'HEAD'])).trim(), nestedNext);
  assert.equal((await git(join(root, 'clean sibling'), ['rev-parse', 'HEAD'])).trim(), after);
  assert.equal((await git(join(root, 'clean sibling', 'nested'), ['rev-parse', 'HEAD'])).trim(), nestedNext);
});

for (const autoStash of [false, true]) {
  for (const action of ['checkout', 'pull'] as const) {
    for (const modification of ['staged', 'unstaged', 'untracked', 'commit', 'staged gitlink', 'nested'] as const) {
      test(`${action} with auto-stash ${autoStash} preserves a submodule with ${modification} changes while updating clean siblings`, async t => {
        const { root, child, nested, after, run } = checkoutFixture(t);
        run(child, 'switch', '-qc', 'local-work');
        if (modification === 'nested') {
          writeFileSync(join(nested, 'file'), 'nested staged\n');
          run(nested, 'add', 'file');
          writeFileSync(join(nested, 'file'), 'nested working\n');
        } else if (modification === 'commit' || modification === 'staged gitlink') {
          run(child, 'commit', '--allow-empty', '-qm', 'Local commit');
          if (modification === 'staged gitlink') run(root, 'add', 'child with spaces');
        } else {
          writeFileSync(join(child, modification === 'untracked' ? 'new' : 'file'), 'local edits\n');
          if (modification === 'staged') run(child, 'add', 'file');
        }
        run(root, 'config', 'submodule.child with spaces.ignore', 'all');
        const head = await git(child, ['rev-parse', 'HEAD']);
        const state = await git(child, ['status', '--porcelain=v1', '-z', '--ignore-submodules=none']);
        const nestedState = await git(nested, ['status', '--porcelain=v1', '-z']);
        // Also exercise a real parent auto-stash, except for checkout-only gitlinks.
        if (modification !== 'commit') {
          writeFileSync(join(root, 'parent-file'), 'parent staged\n');
          run(root, 'add', 'parent-file');
          writeFileSync(join(root, 'parent-file'), 'parent working\n');
        }
        if (action === 'pull') configurePull(root, run);
        await operate(root, action === 'pull' ? { kind: 'pull' } : { kind: 'checkout', branch: 'next' }, autoStash);
        assert.equal(await git(child, ['rev-parse', 'HEAD']), head);
        assert.equal((await git(child, ['branch', '--show-current'])).trim(), 'local-work');
        assert.equal(await git(child, ['status', '--porcelain=v1', '-z', '--ignore-submodules=none']), state);
        assert.equal(await git(nested, ['status', '--porcelain=v1', '-z']), nestedState);
        if (modification === 'staged gitlink') assert.equal((await git(root, ['rev-parse', ':child with spaces'])).trim(), head.trim());
        assert.equal((await git(join(root, 'clean sibling'), ['rev-parse', 'HEAD'])).trim(), after);
        if (modification !== 'commit') {
          assert.equal(readFileSync(join(root, 'parent-file'), 'utf8'), 'parent working\n');
          assert.equal(await git(root, ['show', ':parent-file']), 'parent staged\n');
        }
      });
    }
  }
}

function breakNextSubmodule(root: string, run: ReturnType<typeof checkoutFixture>['run']) {
  run(root, 'switch', '--no-recurse-submodules', 'next');
  run(root, 'update-index', '--cacheinfo', '160000', '1'.repeat(40), 'clean sibling');
  run(root, 'commit', '-qm', 'Unavailable submodule commit');
  run(root, 'switch', '--no-recurse-submodules', 'main');
}

test('failed submodule updates report the completed pull without discarding edits', async t => {
  const { root, child, before, run } = checkoutFixture(t);
  configurePull(root, run);
  breakNextSubmodule(root, run);
  writeFileSync(join(child, 'file'), 'local edits\n');
  await assert.rejects(operate(root, { kind: 'pull' }), /pull completed.*submodules could not be fully updated/s);
  assert.equal(await git(root, ['rev-parse', 'HEAD']), await git(root, ['rev-parse', 'next']));
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), before);
  assert.equal(readFileSync(join(child, 'file'), 'utf8'), 'local edits\n');
});

test('failed submodule updates report the completed branch switch without discarding edits', async t => {
  const { root, child, before, run } = checkoutFixture(t);
  breakNextSubmodule(root, run);
  writeFileSync(join(child, 'file'), 'local edits\n');
  await assert.rejects(operate(root, { kind: 'checkout', branch: 'next' }), /branch was switched.*submodules could not be fully updated/s);
  assert.equal((await git(root, ['branch', '--show-current'])).trim(), 'next');
  assert.equal((await git(child, ['rev-parse', 'HEAD'])).trim(), before);
  assert.equal(readFileSync(join(child, 'file'), 'utf8'), 'local edits\n');
});
