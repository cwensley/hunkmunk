import { randomUUID } from 'node:crypto';
import { git } from './git';
import { checkStashWorktree, stashGit, withStashWrite } from './stashes';

export async function withAutoStash(root: string, action: string, work: () => Promise<string>, preserveSubmodules = false): Promise<void> {
  // Git stash cannot save a submodule's working tree or a checkout-only gitlink
  // change. Submodules are preserved separately during branch switches and pulls.
  const dirty = await git(root, ['status', '--porcelain=v1', '-z', '-unormal', '--ignore-submodules=' + (preserveSubmodules ? 'all' : 'dirty')]);
  if (!dirty) {
    await work();
    return;
  }
  await withStashWrite(root, () => stashAndRestore(root, action, work));
}

async function stashAndRestore(root: string, action: string, work: () => Promise<string>) {
  await checkStashWorktree(root);
  // The stash stack is shared by linked worktrees. Identify our entry even if
  // another worktree pushes a stash while checkout or pull is running.
  const marker = `Hunkmunk auto-stash before ${action} (${randomUUID()})`;
  const stash = (...args: string[]) => stashGit(root, ...args);
  try {
    await stash('push', '--include-untracked', '--message', marker);
  } catch (error) {
    throw new Error(`Auto-stash could not finish. Check git status and git stash list for “${marker}”.\n${error}`);
  }
  const oid = (await stash('list', '-1', '--fixed-strings', '--grep-reflog=' + marker, '--format=%H')).trim();
  if (!oid) throw new Error(`Git did not record “${marker}”. Review your local changes before retrying ${action}.`);

  let failure: Error | undefined;
  try {
    await work();
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  }
  const outcome = failure ? `${action} failed: ${failure.message}` : `${action} completed.`;
  try {
    await stash('apply', '--index', oid);
  } catch (error) {
    throw new Error(`${outcome}\nLocal changes could not be fully reapplied. The auto-stash is kept at ${oid}. Inspect git status for partial changes or conflicts and git stash show -u -p ${oid} for the saved edits.\n${error}`);
  }

  // Only drop the temporary entry when it is still on top. Applying by object
  // ID above also restores the right edits if another stash was added.
  try {
    const top = (await stash('list', '-1', '--format=%H')).trim();
    if (top !== oid) throw new Error('The stash stack changed.');
    await stash('drop', 'stash@{0}');
  } catch (error) {
    throw new Error(`${outcome}\nLocal changes were reapplied. Check git stash list for the temporary entry ${oid}.\n${error}`);
  }
  if (failure) throw failure;
}
