import { git, withRepositoryWrite } from './git';
import type { StashAction, StashEntry } from './types';
import { readdir } from 'node:fs/promises';

const operationFiles = new Set(['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer']);
export async function checkStashWorktree(root: string) {
  const gitDir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  if ((await readdir(gitDir)).some(name => operationFiles.has(name))) {
    throw new Error('Finish or abort the current Git operation before stashing changes.');
  }
}

// Stash uses the :/ pathspec internally when it cleans saved untracked files.
export function stashGit(root: string, ...args: string[]) {
  return git(root, ['--no-literal-pathspecs', '-c', 'submodule.recurse=false', 'stash', ...args], undefined, 120_000);
}

// Call inside the worktree's write queue. The stash reflog is shared by all
// linked worktrees, even though their indexes and working files are separate.
export async function withStashWrite(root: string, work: () => Promise<void>) {
  const common = (await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd();
  await withRepositoryWrite('stash:' + common, work);
}

export async function listStashes(root: string): Promise<StashEntry[]> {
  const fields = (await stashGit(root, 'list', '-z', '--no-color', '--no-notes', '--no-show-signature', '--format=%H%x00%gs')).split('\0');
  const entries: StashEntry[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    entries.push({ index: entries.length, oid: fields[i], message: fields[i + 1] });
  }
  return entries;
}

async function verifyEntry(root: string, entry: StashEntry) {
  const current = (await listStashes(root))[entry.index];
  if (!current || current.oid !== entry.oid || current.message !== entry.message) {
    throw new Error('The stash list changed. Select the stash again.');
  }
  return `stash@{${entry.index}}`;
}

export function createStash(root: string, message: string) {
  return withRepositoryWrite(root, () => withStashWrite(root, async () => {
    await checkStashWorktree(root);
    const before = (await listStashes(root))[0];
    await stashGit(root, 'push', '--include-untracked', ...(message.trim() ? ['-m', message.trim()] : []));
    const after = (await listStashes(root))[0];
    if (!after || (after.oid === before?.oid && after.message === before.message)) {
      throw new Error('No new stash was created. Check Local Changes for staged, unstaged, or untracked files.');
    }
  }));
}

export function editStash(root: string, action: StashAction, entry: StashEntry, newName?: string) {
  return withRepositoryWrite(root, () => withStashWrite(root, async () => {
    const selector = await verifyEntry(root, entry);
    if (action === 'delete') {
      await stashGit(root, 'drop', selector);
      return;
    }
    if (action === 'rename') {
      const name = newName?.trim();
      if (!name || /[\0\r\n]/.test(name)) throw new Error('Enter a single-line stash name.');
      if (name === entry.message) return;
      // Git has no stash rename command. Store a renamed commit with the same
      // working tree, index and untracked parents before removing the old entry.
      const metadata = await git(root, ['show', '-s', '--no-notes', '--no-show-signature', '--format=%cn%x00%ce%x00%T%x00%P', entry.oid]);
      const [committer, email, tree, parents] = metadata.trimEnd().split('\0');
      const renamed = (await git(root, ['-c', 'user.name=' + committer, '-c', 'user.email=' + email, 'commit-tree', tree,
        '--no-gpg-sign', ...parents.split(' ').flatMap(p => ['-p', p]), '-m', name])).trim();
      if ((await listStashes(root))[0]?.oid === renamed) throw new Error('An identical stash is already at the top of the list.');
      await stashGit(root, 'store', '-m', name, renamed);
      try {
        const original = await verifyEntry(root, { ...entry, index: entry.index + 1 });
        await stashGit(root, 'drop', original);
      } catch (error) {
        throw new Error(`The renamed stash was saved. Check the list for the original entry.\n${error}`);
      }
      return;
    }
    try {
      await stashGit(root, 'apply', '--index', entry.oid);
    } catch (error) {
      throw new Error(`Could not fully apply ${selector}. The stash was kept. Check Local Changes for conflicts or partially applied edits.\n${error}`);
    }
    if (action === 'pop') {
      try {
        await stashGit(root, 'drop', await verifyEntry(root, entry));
      } catch (error) {
        throw new Error(`Changes were applied. Check the stash list before trying again.\n${error}`);
      }
    }
  }));
}
