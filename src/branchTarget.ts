import { readdir } from 'node:fs/promises';
import { git, withRepositoryWrite } from './git';

export async function verifyTarget(root: string, branch: string, head: string, target: string, ref?: string) {
  const [current, tip] = await Promise.all([
    git(root, ['symbolic-ref', '-q', 'HEAD']), git(root, ['rev-parse', '--verify', 'HEAD']),
  ]);
  if (current.trimEnd() !== 'refs/heads/' + branch || tip.trim() !== head) throw new Error('The checked-out branch changed. Select the target again.');
  if (ref && (await git(root, ['show-ref', '--verify', '--hash', ref])).trim() !== target) throw new Error('The target branch moved. Select it again.');
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const operations = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer'];
  if ((await readdir(dir)).some(name => operations.includes(name))) throw new Error('Finish the current Git operation before starting another.');
}

export type ResetMode = 'soft' | 'mixed' | 'hard';

export function resetBranch(root: string, branch: string, head: string, target: string, ref: string | undefined, mode: ResetMode) {
  return withRepositoryWrite(root, async () => {
    await verifyTarget(root, branch, head, target, ref);
    await git(root, ['reset', '--' + mode, '--no-recurse-submodules', target, '--']);
  });
}
