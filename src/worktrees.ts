import { lstat, opendir, realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { branchNameError, git, withRepositoryWrite } from './git';
import type { Worktree } from './types';

export async function availableWorktreeBranches(root: string): Promise<string[]> {
  // Return only the ref name. Worktree paths can themselves contain newlines.
  const format = '%(if)%(worktreepath)%(then)%(else)%(refname:lstrip=2)%(end)';
  return (await git(root, ['for-each-ref', '--format=' + format, 'refs/heads/'])).split('\n').filter(Boolean);
}

export async function worktreeFolderError(folder: string): Promise<string | undefined> {
  if (!path.isAbsolute(folder) || folder.includes('\0')) return 'Enter an absolute folder path.';
  try {
    const dir = await opendir(folder);
    try {
      if (await dir.read()) return 'Choose a new or empty folder.';
    } finally {
      await dir.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'Choose an accessible folder.';
  }
}

export function createWorktree(root: string, folder: string, branch: string, mode: 'new' | 'existing'): Promise<void> {
  return withRepositoryWrite(root, async () => {
    const problem = await worktreeFolderError(folder);
    if (problem) throw new Error(problem);
    if ((await worktrees(root)).some(entry => path.relative(entry.path, folder) === '')) {
      throw new Error('This folder is already registered as a worktree.');
    }
    const branchError = await branchNameError(root, branch);
    if (branchError) throw new Error(branchError);
    if (mode === 'existing') {
      if (!(await availableWorktreeBranches(root)).includes(branch)) {
        throw new Error('That local branch is no longer available for a worktree.');
      }
      await git(root, ['worktree', 'add', '--no-guess-remote', '--', folder, branch], undefined, 0);
    } else {
      try {
        await git(root, ['worktree', 'add', '-b', branch, '--', folder, 'HEAD'], undefined, 0);
      } catch (error) {
        // Git can create the branch before a checkout fails (e.g. a disk error).
        if ((await availableWorktreeBranches(root)).includes(branch)) {
          throw new Error(`${(error as Error).message}\nThe local branch “${branch}” exists. Select it as an existing branch to retry.`);
        }
        throw error;
      }
    }
  });
}

export async function worktrees(root: string): Promise<Worktree[]> {
  const args = ['worktree', 'list', '--porcelain'];
  // Older Git versions only support the newline-separated porcelain format.
  const output = await git(root, [...args, '-z']).catch(() => git(root, args));
  const separator = output.includes('\0') ? '\0' : '\n';
  const current = await realpath(root);
  const entries: Worktree[] = [];
  for (const [index, record] of output.split(separator + separator).entries()) {
    const [location, ...attributes] = record.split(separator);
    if (!location.startsWith('worktree ') || attributes.includes('bare')) continue;
    let folder = path.normalize(location.slice('worktree '.length));
    // Absorbed submodules can report their Git metadata directory as the main
    // worktree. Resolve its configured checkout before displaying or opening it.
    if (index === 0) {
      const checkout = await git(folder, ['rev-parse', '--show-toplevel']).catch(() => undefined);
      if (checkout) folder = path.normalize(checkout.replace(/\r?\n$/, ''));
    }
    const branch = attributes.find(field => field.startsWith('branch refs/heads/'));
    const head = attributes.find(field => field.startsWith('HEAD '));
    entries.push({
      path: folder,
      name: path.basename(folder) || folder,
      revision: branch ? branch.slice('branch refs/heads/'.length) : 'Detached HEAD' + (head ? ' · ' + head.slice(5, 13) : ''),
      ...(!branch && head ? { detachedHead: head.slice(5) } : {}),
      main: index === 0,
      locked: attributes.some(field => field === 'locked' || field.startsWith('locked ')),
      current: path.relative(current, folder) === '',
      prunable: attributes.some(field => field === 'prunable' || field.startsWith('prunable ')),
    });
  }
  return entries;
}

async function commonDirectory(folder: string) {
  const dir = await git(folder, ['rev-parse', '--git-common-dir']);
  return realpath(path.resolve(folder, dir.replace(/\r?\n$/, '')));
}

export async function openableWorktree(root: string, selected: string): Promise<string> {
  const entry = (await worktrees(root)).find(item => item.path === selected);
  if (!entry || entry.prunable) throw new Error('This worktree is no longer available. Refresh the repository.');
  await verifyWorktreeFolder(root, entry);
  return entry.path;
}

async function verifyWorktreeFolder(root: string, entry: Worktree) {
  const [source, target, prefix] = await Promise.all([
    commonDirectory(root), commonDirectory(entry.path), git(entry.path, ['rev-parse', '--show-prefix', '--is-inside-work-tree'])
  ]).catch(() => { throw new Error('The worktree folder is unavailable: ' + entry.path); });
  if (path.relative(source, target) || prefix.trimEnd() !== '\ntrue') {
    throw new Error('This folder is no longer a worktree of the selected repository.');
  }
}

export async function worktreeForDeletion(root: string, selected: string): Promise<Worktree> {
  const entry = (await worktrees(root)).find(item => item.path === selected);
  if (!entry) throw new Error('This worktree is no longer registered. Refresh the repository.');
  if (entry.main) throw new Error('Git keeps the main worktree.');
  if (entry.current) throw new Error('Select another worktree before deleting this one.');
  if (entry.locked) throw new Error('Unlock this worktree before deleting it.');
  const folder = await lstat(entry.path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!folder) return { ...entry, prunable: true };
  if (!folder.isDirectory() || entry.prunable) throw new Error('The worktree folder has changed. Review its location before deleting it.');
  await verifyWorktreeFolder(root, entry);
  return entry;
}

export function deleteWorktree(root: string, confirmed: Worktree): Promise<void> {
  return withRepositoryWrite(confirmed.path, async () => {
    const entry = await worktreeForDeletion(root, confirmed.path);
    if (entry.revision !== confirmed.revision || entry.detachedHead !== confirmed.detachedHead || entry.prunable !== confirmed.prunable) {
      throw new Error('The worktree changed. Review it and try again.');
    }
    await git(root, ['worktree', 'remove', '--', entry.path], undefined, 0);
  });
}
