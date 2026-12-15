import { lstat, realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { git } from './git';
import type { Submodule } from './types';

export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

export async function submoduleNames(root: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const config = path.join(root, '.gitmodules');
  const stat = await lstat(config).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!stat?.isFile()) return names;
  const output = await git(root, ['config', '--no-includes', '--file', config, '--null', '--list']);
  for (const entry of output.split('\0')) {
    const newline = entry.indexOf('\n');
    if (newline < 0) continue;
    const key = /^submodule\.(.+)\.path$/s.exec(entry.slice(0, newline));
    const relative = entry.slice(newline + 1);
    if (key && isInside(root, path.resolve(root, relative)) && !path.isAbsolute(relative) && relative.split('/').every(p => p && p !== '.' && p !== '..')) {
      names.set(relative, key[1]);
    }
  }
  return names;
}

export async function submodules(root: string): Promise<Submodule[]> {
  const names = await submoduleNames(root);
  return Promise.all([...names.keys()].sort().map(async name => {
    const metadata = await lstat(path.join(root, name, '.git')).catch(() => undefined);
    return { path: name, initialized: !!metadata && (metadata.isFile() || metadata.isDirectory()) };
  }));
}

export async function modifiedSubmodules(root: string): Promise<Set<string>> {
  const modified = new Set<string>();
  for (const module of await submodules(root)) {
    if (!module.initialized) continue;
    // Includes staged gitlinks, a different checked-out commit, untracked files,
    // and edits inside nested modules, regardless of submodule ignore settings.
    if (await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none', '--', module.path])) {
      modified.add(module.path);
    }
  }
  return modified;
}

export async function updateCheckoutSubmodules(root: string, preserved: Set<string>, outcome = 'The branch was switched') {
  try {
    for (const module of await submodules(root)) {
      if (preserved.has(module.path)) continue;
      await git(root, ['submodule', 'update', '--init', '--recursive', '--checkout', '--', module.path], undefined, 120_000);
    }
  } catch (error) {
    throw new Error(`${outcome}, but submodules could not be fully updated. Check their status before continuing.\n${error}`);
  }
}

export async function synchronizeMergedSubmodules(root: string, preserved: Set<string>, only?: string) {
  // Conflict markers make .gitmodules invalid configuration until it is resolved.
  if (await git(root, ['ls-files', '-u', '-z', '--', '.gitmodules'])) return;
  const modules = (await submodules(root)).filter(module => !preserved.has(module.path) && (!only || module.path === only));
  if (!modules.length) return;
  const index = new Map<string, string>();
  for (const entry of (await git(root, ['ls-files', '--stage', '-z', '--', ...modules.map(module => module.path)])).split('\0')) {
    const match = /^160000 ([0-9a-f]+) 0\t([\s\S]+)$/.exec(entry);
    if (match) index.set(match[2], match[1]);
  }
  const changed: string[] = [];
  for (const module of modules) {
    const target = index.get(module.path);
    // Unresolved gitlinks have stages 1–3 instead of stage 0. Leave their
    // checkouts available for a manual merge inside the submodule.
    if (!target || preserved.has(module.path) || (only && module.path !== only)) continue;
    if (module.initialized) {
      const child = await openableSubmodule(root, module.path);
      if ((await git(child, ['rev-parse', '--verify', 'HEAD'])).trim() === target) continue;
    }
    changed.push(module.path);
  }
  if (changed.length) await git(root, ['submodule', 'update', '--init', '--recursive', '--checkout', '--', ...changed], undefined, 120_000);
}

export async function modifiedMergeSubmodules(root: string): Promise<Set<string>> {
  const modified = new Set<string>();
  if (await git(root, ['ls-files', '-u', '-z', '--', '.gitmodules'])) return modified;
  const modules = (await submodules(root)).filter(module => module.initialized);
  if (!modules.length) return modified;
  const index = new Map<string, string>();
  for (const entry of (await git(root, ['ls-files', '--stage', '-z', '--', ...modules.map(module => module.path)])).split('\0')) {
    const match = /^160000 ([0-9a-f]+) (0|2)\t([\s\S]+)$/.exec(entry);
    if (match) index.set(match[3], match[1]);
  }
  for (const module of modules) {
    const child = await openableSubmodule(root, module.path);
    const target = index.get(module.path);
    if (await git(child, ['status', '--porcelain=v1', '-z', '--ignore-submodules=none']) ||
        (target && (await git(child, ['rev-parse', '--verify', 'HEAD'])).trim() !== target)) modified.add(module.path);
  }
  return modified;
}

export async function withPreservedSubmoduleIndex(root: string, preserved: Set<string>, work: () => Promise<void>) {
  const staged: { path: string; oid: string }[] = [];
  for (const name of preserved) {
    if (!await git(root, ['diff', '--cached', '--name-only', '-z', '--ignore-submodules=none', '--', name])) continue;
    const entry = await git(root, ['ls-files', '--stage', '-z', '--', name]);
    const match = /^160000 ([0-9a-f]+) 0\t/.exec(entry);
    if (match) staged.push({ path: name, oid: match[1] });
  }
  try {
    // Parent stashes cannot reliably merge staged gitlinks across branches.
    // Carry these index entries separately without touching child worktrees.
    for (const entry of staged) {
      await git(root, ['restore', '--staged', '--source=HEAD', '--', entry.path]);
    }
    await work();
  } finally {
    for (const entry of staged) {
      await git(root, ['update-index', '--add', '--cacheinfo', '160000', entry.oid, entry.path]);
    }
  }
}

// A deinitialized module's directory can resolve to its parent's worktree.
// Require the exact worktree and its Git-reported superproject before opening.
export async function moduleParent(root: string): Promise<string | undefined> {
  const output = await git(root, ['rev-parse', '--show-prefix', '--show-superproject-working-tree']);
  if (!output.startsWith('\n')) throw new Error('The submodule working tree is unavailable.');
  const parent = output.slice(1).replace(/\n$/, '');
  return parent ? path.normalize(parent) : undefined;
}

export async function openableSubmodule(parent: string, name: string): Promise<string> {
  const module = (await submodules(parent)).find(entry => entry.path === name);
  if (!module?.initialized) throw new Error('Initialize this submodule before opening it.');
  const root = await realpath(path.join(parent, name));
  const actualParent = await realpath(parent);
  if (!isInside(actualParent, root) || await moduleParent(root) !== actualParent) {
    throw new Error('Select a submodule registered in this repository.');
  }
  return root;
}

// After switching branches the gitlink can disappear while the checkout's
// .git file still points into the superproject's modules directory.
export async function formerSubmoduleGitDir(parent: string, name: string): Promise<string> {
  const child = path.join(parent, name);
  const marker = await lstat(path.join(child, '.git')).catch(() => undefined);
  const unrelated = () => new Error('This directory is not a former submodule of this repository: ' + name);
  if (!marker?.isFile()) throw unrelated();
  const [tracked, registered, metadata, top, common, storage] = await Promise.all([
    git(parent, ['ls-files', '-z', '--', name]), submoduleNames(parent),
    git(child, ['rev-parse', '--absolute-git-dir']), git(child, ['rev-parse', '--show-toplevel']),
    git(child, ['rev-parse', '--git-common-dir']), git(parent, ['rev-parse', '--git-path', 'modules']),
  ]);
  if (tracked || registered.has(name)) throw unrelated();
  const gitDir = await realpath(metadata.replace(/\r?\n$/, ''));
  const modulesDir = await realpath(path.resolve(parent, storage.replace(/\r?\n$/, ''))).catch(() => undefined);
  if (!modulesDir || !isInside(modulesDir, gitDir) || await realpath(child) !== await realpath(top.replace(/\r?\n$/, '')) ||
      await realpath(path.resolve(child, common.replace(/\r?\n$/, ''))) !== gitDir) throw unrelated();
  return gitDir;
}
