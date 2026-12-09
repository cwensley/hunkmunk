import { git } from './git';
import { editLocalBranch, localBranchStatus, syncSelectedBranch, type BranchEdit } from './operations';
import { unmergedDeleteTarget, type BatchBranchAction, type SelectedBranch } from './types';

export async function applyBranchSelection(
  root: string, action: BatchBranchAction, branches: SelectedBranch[],
  confirmDelete: (details: string[], force: boolean) => Promise<boolean>,
  canContinue: () => boolean,
) {
  const deletions = new Map<string, BranchEdit>();
  if (action === 'delete') {
    const head = (await git(root, ['rev-parse', '--revs-only', 'HEAD'])).trim();
    const states = await localBranchStatus(root, head);
    let force = false;
    const details = branches.map(({ name, tip, upstream }) => {
      const state = states['refs/heads/' + name];
      if (!state || state.tip !== tip || state.upstream !== upstream || state.checkedOut) {
        throw new Error(`Branch “${name}” changed or is checked out. Review the selection before deleting.`);
      }
      const target = unmergedDeleteTarget(state);
      deletions.set(name, { kind: 'delete', force: !!target, confirmedRemoteDefault: state.mergedIntoRemoteDefault });
      if (!target) return name;
      force = true;
      const consequence = state.mergedIntoRemoteDefault ? `tip is on ${state.mergedIntoRemoteDefault}` : 'unique commits may be lost';
      return `${name} — unmerged into ${target}, ${consequence}`;
    });
    if (!await confirmDelete(details, force)) return null;
  }
  const completed: string[] = [];
  const errors: string[] = [];
  for (const branch of branches) {
    if (!canContinue()) {
      errors.push('The repository is no longer available. Remaining branches were skipped.');
      break;
    }
    try {
      if (action === 'delete') await editLocalBranch(root, branch.name, branch.tip, deletions.get(branch.name)!);
      else await syncSelectedBranch(root, action, branch);
      completed.push(branch.name);
    } catch (error) {
      errors.push(`${branch.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { completed, errors };
}
