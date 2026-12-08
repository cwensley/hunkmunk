import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { git } from './git';
import type { Worktree } from './types';

export async function worktrees(root: string): Promise<Worktree[]> {
  const args = ['worktree', 'list', '--porcelain'];
  // Older Git versions only support the newline-separated porcelain format.
  const output = await git(root, [...args, '-z']).catch(() => git(root, args));
  const separator = output.includes('\0') ? '\0' : '\n';
  const current = await realpath(root);
  const entries: Worktree[] = [];
  for (const record of output.split(separator + separator)) {
    const [location, ...attributes] = record.split(separator);
    if (!location.startsWith('worktree ') || attributes.includes('bare')) continue;
    const folder = path.normalize(location.slice('worktree '.length));
    const branch = attributes.find(field => field.startsWith('branch refs/heads/'));
    const head = attributes.find(field => field.startsWith('HEAD '));
    entries.push({
      path: folder,
      name: path.basename(folder) || folder,
      revision: branch ? branch.slice('branch refs/heads/'.length) : 'Detached HEAD' + (head ? ' · ' + head.slice(5, 13) : ''),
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
  // The directory can be removed or replaced between the sidebar refresh and the double-click.
  const [source, target, prefix] = await Promise.all([
    commonDirectory(root), commonDirectory(entry.path), git(entry.path, ['rev-parse', '--show-prefix', '--is-inside-work-tree'])
  ]).catch(() => { throw new Error('The worktree folder is unavailable: ' + entry.path); });
  if (path.relative(source, target) || prefix.trimEnd() !== '\ntrue') {
    throw new Error('This folder is no longer a worktree of the selected repository.');
  }
  return entry.path;
}
