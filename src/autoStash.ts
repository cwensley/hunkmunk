import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { git } from './git';

const operationFiles = new Set(['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer']);

export async function withAutoStash(root: string, action: string, work: () => Promise<string>): Promise<void> {
  const dirty = await git(root, ['status', '--porcelain=v1', '-z', '-unormal', '--ignore-submodules=dirty']);
  if (!dirty) {
    await work();
    return;
  }
  const gitDir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  if ((await readdir(gitDir)).some(name => operationFiles.has(name))) {
    throw new Error('Finish or abort the current Git operation before auto-stashing changes.');
  }

  // The stash stack is shared by linked worktrees. Identify our entry even if
  // another worktree pushes a stash while checkout or pull is running.
  const marker = `Hunkmunk auto-stash before ${action} (${randomUUID()})`;
  // Stash uses the Git pathspec :/ internally to clear saved untracked files.
  // These commands take no user-supplied pathspecs.
  const stash = (...args: string[]) => git(root, ['--no-literal-pathspecs', '-c', 'submodule.recurse=false', 'stash', ...args], undefined, 120_000);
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
