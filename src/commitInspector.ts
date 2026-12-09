import { git } from './git';
import type { CommitDetails, SnapshotEntry, SnapshotPreview } from './types';

export async function commitDetails(root: string, hash: string): Promise<CommitDetails> {
  const output = await git(root, ['show', '-s', '--no-notes', '--no-show-signature',
    '--format=format:%an <%ae>%x00%aI%x00%cn <%ce>%x00%cI%x00%B', hash, '--']);
  const [author, authored, committer, committed, message] = output.split('\0');
  return { author, authored, committer, committed, message };
}

export async function snapshotEntries(root: string, hash: string, folder: string): Promise<SnapshotEntry[]> {
  const output = await git(root, ['ls-tree', '-z', folder ? hash + ':' + folder : hash + '^{tree}']);
  const entries: SnapshotEntry[] = [];
  for (const record of output.split('\0')) {
    if (!record) continue;
    const tab = record.indexOf('\t');
    const [mode, type, oid] = record.slice(0, tab).split(' ');
    const kind = type === 'tree' ? 'folder' : type === 'commit' ? 'submodule' : mode === '120000' ? 'symlink' : 'file';
    entries.push({ name: record.slice(tab + 1), kind, oid });
  }
  return entries;
}

export async function snapshotPreview(root: string, hash: string, path: string): Promise<SnapshotPreview> {
  const object = hash + ':' + path;
  const size = Number(await git(root, ['cat-file', '-s', object]));
  if (size > 512 * 1024) return { notice: 'File exceeds the 512 KiB preview limit.' };
  const text = await git(root, ['cat-file', 'blob', object]);
  if (text.includes('\0')) return { notice: 'Binary file.' };
  return { text };
}
