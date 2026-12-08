import { lstat, unlink } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { changePaths, git, status, withRepositoryWrite } from './git';
import { formerSubmoduleGitDir, openableSubmodule, submoduleNames } from './submodules';
import type { Change } from './types';

interface ModuleRestore {
  path: string;
  target: string;
  head?: string;
  contents?: DiscardPlan;
}

export interface DiscardPlan {
  root: string;
  changes: Change[];
  restore: Set<string>;
  remove: Set<string>;
  intent: Set<string>;
  modules: ModuleRestore[];
  formerModules: Map<string, { gitDir: string; dev: number; ino: number }>;
}

export function formerSubmodulePaths(plan: DiscardPlan): string[] {
  return [...plan.formerModules.keys(), ...plan.modules.flatMap(module => module.contents ? formerSubmodulePaths(module.contents) : [])];
}

export async function prepareDiscard(root: string, changes: Change[], workingStatus?: Change[]): Promise<DiscardPlan> {
  root = path.resolve(root);
  const current = new Map((workingStatus ?? await status(root)).filter(item => item.group === 'unstaged').map(item => [item.path, item]));
  const restore = new Set<string>();
  const remove = new Set<string>();
  const intent = new Set<string>();
  for (const change of changes) {
    changePaths(change);
    const item = current.get(change.path);
    if (change.group !== 'unstaged' || !item || change.status !== item.status || change.oldPath !== item.oldPath ||
        change.untrackedDirectory !== item.untrackedDirectory) {
      throw new Error('The selection changed. Review the unstaged files and try again.');
    }
    if (item.status === '??') remove.add(item.path);
    else if (['A', 'R', 'C'].includes(item.status)) {
      // Porcelain reports an unstaged addition (or rename destination) for an intent-to-add entry.
      intent.add(item.path);
      if (item.status === 'R' && item.oldPath) restore.add(item.oldPath);
    } else if (['M', 'D', 'T'].includes(item.status)) restore.add(item.path);
    else throw new Error('Cannot discard this change: ' + item.path);
  }

  const modules: ModuleRestore[] = [];
  const formerModules: DiscardPlan['formerModules'] = new Map();
  const targets = new Map<string, string>();
  if (restore.size) {
    // The first mode and object ID come from the parent index, even for a missing worktree.
    const raw = (await git(root, ['diff-files', '--raw', '--no-abbrev', '--no-renames', '-z', '--ignore-submodules=none'])).split('\0');
    for (let i = 0; i + 1 < raw.length; i += 2) {
      if (raw[i].startsWith(':160000 ')) targets.set(raw[i + 1], raw[i].split(' ')[2]);
    }
  }
  const checkedDirs = new Set<string>();
  for (const name of [...restore, ...remove, ...intent]) {
    const full = path.join(root, name);
    let dir = path.dirname(full);
    while (dir !== root && !checkedDirs.has(dir)) {
      const stat = await statIfPresent(dir);
      if (stat && !stat.isDirectory()) throw new Error('A file or symbolic link blocks the selected path: ' + name);
      checkedDirs.add(dir);
      dir = path.dirname(dir);
    }
    const stat = await statIfPresent(full);
    if (remove.has(name) && current.get(name)?.untrackedDirectory && stat?.isDirectory()) {
      const gitDir = await formerSubmoduleGitDir(root, name);
      formerModules.set(full, { gitDir, dev: stat.dev, ino: stat.ino });
      remove.delete(name);
      continue;
    }
    if (current.get(name)?.untrackedDirectory) throw new Error('The selected directory changed. Refresh and try again.');
    const target = targets.get(name);
    if (target && restore.delete(name)) {
      if (stat && !stat.isDirectory()) throw new Error('A file or symbolic link blocks the submodule: ' + name);
      modules.push(await prepareModule(root, name, target, !!stat));
      continue;
    }
    if (stat && !stat.isFile() && !stat.isSymbolicLink()) throw new Error('Open this directory or submodule to discard its individual changes: ' + name);
    if (!stat && (remove.has(name) || intent.has(name))) throw new Error('The selected file is no longer present: ' + name);
  }
  return { root, changes, restore, remove, intent, modules, formerModules };
}

async function prepareModule(root: string, name: string, target: string, present: boolean): Promise<ModuleRestore> {
  const module: ModuleRestore = { path: name, target };
  if (!present) {
    // Git retains the index under the configured module name when its
    // worktree is removed. Reconnecting it can otherwise reset staged edits.
    const moduleName = (await submoduleNames(root)).get(name);
    if (!moduleName || path.isAbsolute(moduleName) || moduleName.split(/[\\/]/).some(p => !p || p === '..' || p === '.')) {
      throw new Error('Cannot locate the saved Git metadata for submodule ' + name);
    }
    const gitDir = (await git(root, ['rev-parse', '--git-path', 'modules/' + moduleName])).replace(/\r?\n$/, '');
    const saved = ['--git-dir', gitDir, '--work-tree', root];
    module.head = (await git(root, [...saved, 'rev-parse', '--verify', 'HEAD'])).trim();
    if (await git(root, [...saved, 'diff', '--cached', '--name-only', '-z'])) {
      throw new Error('The removed submodule ' + name + ' has staged changes in its saved index. Recover those changes before restoring it.');
    }
    await git(root, [...saved, 'cat-file', '-e', target + '^{commit}']);
  } else {
    const child = await openableSubmodule(root, name);
    const head = (await git(child, ['rev-parse', '--verify', 'HEAD'])).trim();
    const entries = await status(child);
    if (entries.some(item => item.group === 'conflict')) throw new Error('Resolve conflicts in submodule ' + name + ' before discarding it.');
    if (head !== target) {
      if (entries.some(item => item.group === 'staged')) {
        throw new Error('Commit or unstage the staged changes in submodule ' + name + ' before switching its commit.');
      }
      await git(child, ['cat-file', '-e', target + '^{commit}']);
    }
    module.head = head;
    module.contents = await prepareDiscard(child, entries.filter(item => item.group === 'unstaged'), entries);
  }
  return module;
}

type MoveToTrash = (directory: string) => PromiseLike<void>;

export async function discard(root: string, changes: Change[], confirmed?: DiscardPlan, moveToTrash?: MoveToTrash): Promise<void> {
  if (!changes.length) throw new Error('Select unstaged changes to discard.');
  const plan = confirmed ?? await prepareDiscard(root, changes);
  if (!moveToTrash && formerSubmodulePaths(plan).length) throw new Error('Trash is unavailable for the selected former submodule.');
  // A submodule may also be open in its own tab. Hold the parent and all
  // affected child repositories from the final status check through checkout.
  const roots: string[] = [];
  function collect(item: DiscardPlan) {
    roots.push(item.root, ...item.formerModules.keys());
    for (const module of item.modules) {
      if (module.contents) collect(module.contents);
      else roots.push(path.join(item.root, module.path));
    }
  }
  collect(plan);
  async function applyLocked(index: number): Promise<void> {
    if (index < roots.length) return withRepositoryWrite(roots[index], () => applyLocked(index + 1));
    if (!isDeepStrictEqual(plan, await prepareDiscard(root, changes))) {
      throw new Error('The selection changed. Review the unstaged changes and try again.');
    }
    await applyDiscard(plan, moveToTrash);
  }
  await applyLocked(0);
}

async function applyDiscard({ root, modules, restore, intent, remove, formerModules }: DiscardPlan, moveToTrash?: MoveToTrash): Promise<void> {
  for (const dir of formerModules.keys()) await moveToTrash!(dir);
  for (const module of modules) {
    const child = module.contents;
    if (!child) {
      // Repopulate a removed submodule from the local Git metadata.
      await git(root, ['-c', 'protocol.allow=never', 'submodule', 'update', '--init', '--checkout', '--no-fetch', '--', module.path]);
      continue;
    }
    await applyDiscard(child, moveToTrash);
    if (module.head !== module.target) {
      await git(child.root, ['checkout', '--detach', '--recurse-submodules', '--no-overwrite-ignore', module.target]);
    }
  }
  if (restore.size) await gitPaths(root, ['restore', '--worktree', '--no-recurse-submodules'], restore);
  if (intent.size) await gitPaths(root, ['rm', '--cached'], intent);
  for (const name of [...remove, ...intent]) await unlink(path.join(root, name));
}

function statIfPresent(name: string) {
  return lstat(name).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
}

function gitPaths(root: string, args: string[], names: Set<string>) {
  return git(root, [...args, '--pathspec-from-file=-', '--pathspec-file-nul'], undefined, undefined, [...names].join('\0') + '\0');
}
