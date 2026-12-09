import { git } from './git';
import type { CommitDetails, SnapshotEntry, SnapshotPreview } from './types';

export async function commitDetails(root: string, hash: string): Promise<CommitDetails> {
  const output = await git(root, ['show', '-s', '--no-notes', '--no-show-signature',
    '--format=format:%an <%ae>%x00%aI%x00%cn <%ce>%x00%cI%x00%B', hash, '--']);
  const [author, authored, committer, committed, message] = output.split('\0');
  return { author, authored, committer, committed, message };
}

async function directoryEntries(root: string, hash: string, folder: string): Promise<SnapshotEntry[]> {
  const prefix = folder ? folder + '/' : '';
  const output = await git(root, ['ls-tree', '-z', hash, '--', ...(prefix ? [prefix] : [])]);
  const entries: SnapshotEntry[] = [];
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, type, oid] = record.slice(0, tab).split(' ');
    const kind = type === 'tree' ? 'folder' : type === 'commit' ? 'submodule' : mode === '120000' ? 'symlink' : 'file';
    entries.push({ name: record.slice(tab + 1 + prefix.length), kind, oid });
  }
  return entries;
}

export async function snapshotEntries(root: string, hash: string, folder: string, untrackedParent?: string): Promise<SnapshotEntry[]> {
  if (!untrackedParent) return directoryEntries(root, hash, folder);
  const [tracked, untracked] = await Promise.all([directoryEntries(root, hash, folder), directoryEntries(root, untrackedParent, folder)]);
  const entries = new Map(tracked.map(entry => [entry.name, entry]));
  for (const entry of untracked) entries.set(entry.name, { ...entry, sourceHash: untrackedParent });
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function snapshotPaths(root: string, hash: string, untrackedParent?: string): Promise<string[]> {
  const trees = untrackedParent ? [hash, untrackedParent] : [hash];
  const listings = await Promise.all(trees.map(tree => git(root, ['ls-tree', '-rz', '--name-only', tree, '--'])));
  return [...new Set(listings.flatMap(list => list.split('\0').filter(Boolean)))].sort();
}

export async function snapshotPreview(root: string, hash: string, path: string): Promise<SnapshotPreview> {
  return blobPreview(root, hash + ':' + path);
}

export async function blobPreview(root: string, object: string): Promise<SnapshotPreview> {
  const size = Number(await git(root, ['cat-file', '-s', object]));
  if (size > 512 * 1024) return { notice: 'File exceeds the 512 KiB preview limit.' };
  const text = await git(root, ['cat-file', 'blob', object]);
  if (text.includes('\0')) return { notice: 'Binary file.' };
  return { text };
}
