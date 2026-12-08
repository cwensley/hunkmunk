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
