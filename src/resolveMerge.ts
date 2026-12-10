import { git, withRepositoryWrite } from './git';
import { operate, repositoryInfo } from './operations';
import { integrationState, startMerge } from './rebase';
import { modifiedSubmodules, openableSubmodule, synchronizeMergedSubmodules } from './submodules';
import { clearPendingMergeSetup, savePendingMergeSetup, type MergePullRequest } from './mergePullRequest';
import type { IntegrationResult, RepositoryInfo } from './types';

export function branchRemote(info: RepositoryInfo, ref: string) {
  if (!ref.startsWith('refs/remotes/')) return undefined;
  const name = ref.slice('refs/remotes/'.length);
  return [...info.remotes].sort((a, b) => b.length - a.length).find(remote => name.startsWith(remote + '/'));
}

export function mergeResolutionBranch(info: RepositoryInfo, ref: string) {
  if (!Object.hasOwn(info.branchTips, ref)) throw new Error('The selected branch is no longer available. Refresh and try again.');
  if (ref.startsWith('refs/heads/')) return { branch: ref.slice('refs/heads/'.length), create: false };
  const remote = branchRemote(info, ref);
  if (!remote) throw new Error('Select a local or remote branch.');
  const name = ref.slice(('refs/remotes/' + remote + '/').length);
  const tracking = info.localBranches.filter(branch => info.localUpstreams[branch] === ref);
  const branch = tracking.includes(name) ? name : tracking.length === 1 ? tracking[0] : undefined;
  if (branch) return { branch, create: false };
  if (tracking.length > 1) throw new Error('Several local branches track this remote branch. Choose Resolve merge conflicts on the local branch you want to use.');
  if (info.localBranches.includes(name)) throw new Error(`Local branch “${name}” already exists with a different upstream. Choose the intended local branch instead.`);
  return { branch: name, create: true, remote };
}

export type MergeResolutionResult = IntegrationResult & { pendingSubmodule?: { path: string; branch: string; ref: string } };
export type RequestSubmoduleCommitMessage = (details: { generatedMessage: string; paths: string[] }) =>
  Promise<{ message?: string; description?: string } | undefined>;

export async function prepareMergeResolution(root: string, destination: string, expectedTip: string, source: string, autoStash: boolean,
  canContinue: () => boolean = () => true, pr?: MergePullRequest,
  requestCommitMessage?: RequestSubmoduleCommitMessage): Promise<MergeResolutionResult | null> {
  if (await integrationState(root)) throw new Error('Finish or abort the current merge or rebase before preparing another.');
  const before = await repositoryInfo(root);
  if (before.branchTips[destination] !== expectedTip) throw new Error('The selected branch moved. Refresh and try again.');
  const plan = mergeResolutionBranch(before, destination);
  if ((!Object.hasOwn(before.branchTips, source) && !branchRemote(before, source)) || !/^refs\/(heads|remotes)\//.test(source) || source === destination) {
    throw new Error('Choose a different local or remote branch to merge in.');
  }
  const upstream = plan.create ? destination : before.localUpstreams[plan.branch];
  const remotes = new Set([branchRemote(before, destination), branchRemote(before, source), upstream && branchRemote(before, upstream)]);
  for (const remote of remotes) {
    if (!canContinue()) return null;
    if (remote) await operate(root, { kind: 'fetch', remote });
  }
  if (!canContinue()) return null;
  const fetched = await repositoryInfo(root);
  if (!fetched.branchTips[source]) throw new Error('The selected merge source is unavailable after fetching. Review the branch before continuing.');
  // Remote refs may advance during fetch; local refs must still be the ones
  // reviewed before the preparation started.
  for (const ref of [destination, source]) {
    if (ref.startsWith('refs/heads/') && fetched.branchTips[ref] !== before.branchTips[ref]) {
      throw new Error('A local branch changed while fetching. Review it before preparing the merge.');
    }
  }
  if (plan.create) await operate(root, { kind: 'checkout', branch: plan.branch, remote: plan.remote }, autoStash);
  else if (fetched.branch !== plan.branch) await operate(root, { kind: 'checkout', branch: plan.branch }, autoStash);
  if (!canContinue()) return null;
  const preserved = await modifiedSubmodules(root);
  const checkout = await repositoryInfo(root);
  if (upstream?.startsWith('refs/remotes/') && checkout.head !== checkout.branchTips[upstream]) {
    // Match the PR instructions' pull without silently creating another merge
    // when the local PR branch has diverged from its own upstream.
    await operate(root, { kind: 'pull', branch: plan.branch }, autoStash);
  }
  if (!canContinue()) return null;
  await synchronizeMergedSubmodules(root, preserved);
  if (pr?.submodules.length) {
    const parent = await repositoryInfo(root);
    const prepared = new Map<string, string>();
    for (const instruction of pr.submodules) {
      if (!canContinue()) return null;
      const child = await openableSubmodule(root, instruction.path);
      const childInfo = await repositoryInfo(child);
      const sourceRef = 'refs/remotes/' + instruction.source;
      const remote = branchRemote(childInfo, sourceRef);
      if (!remote) throw new Error(`The PR's source “${instruction.source}” is not a configured remote branch in ${instruction.path}.`);
      await operate(child, { kind: 'fetch', remote });
      const fetchedChild = await repositoryInfo(child);
      const childDestination = `refs/remotes/${remote}/${instruction.branch}`;
      if (!fetchedChild.branchTips[sourceRef] || !fetchedChild.branchTips[childDestination]) {
        throw new Error(`The PR's submodule branches are unavailable in ${instruction.path}. Fetch and review them before continuing.`);
      }
      const active = await integrationState(child);
      const result = active ? { paused: true, conflicts: true } : await prepareMergeResolution(child, childDestination,
        fetchedChild.branchTips[childDestination], sourceRef, autoStash, canContinue);
      if (!result) return null;
      if (result.paused || result.conflicts) {
        await savePendingMergeSetup(root, plan.branch, source, pr, instruction.path);
        return { paused: true, conflicts: true, pendingSubmodule: { path: instruction.path, branch: plan.branch, ref: 'refs/heads/' + plan.branch } };
      }
      const commit = (await git(child, ['rev-parse', '--verify', 'HEAD'])).trim();
      const recorded = await git(root, ['ls-tree', '-z', 'HEAD', '--', instruction.path]);
      if (!recorded.startsWith('160000 commit ' + commit + '\t')) prepared.set(instruction.path, commit);
    }
    if (prepared.size) {
      if (!canContinue()) return null;
      const generatedMessage = `Update submodules for PR #${pr.number}`;
      const paths = [...prepared.keys()];
      if (requestCommitMessage) await savePendingMergeSetup(root, plan.branch, source, pr, paths[0]);
      const chosen = requestCommitMessage ? await requestCommitMessage({ generatedMessage, paths }) : {};
      if (!chosen || !canContinue()) return null;
      const subject = chosen.message?.trim() || generatedMessage;
      const description = chosen.description?.trim();
      const message = description ? subject + '\n\n' + description : subject;
      if (message.includes('\0')) throw new Error('The commit message cannot contain a null character.');
      await withRepositoryWrite(root, async () => {
        const actual = await repositoryInfo(root);
        if (actual.branch !== plan.branch || actual.head !== parent.head || await integrationState(root)) {
          throw new Error('The parent branch changed during submodule preparation. Review it before committing submodule references.');
        }
        for (const [path, expected] of prepared) {
          const child = await openableSubmodule(root, path);
          if ((await git(child, ['rev-parse', '--verify', 'HEAD'])).trim() !== expected || await integrationState(child)) {
            throw new Error(`Submodule “${path}” changed while reviewing the commit message. Review it before continuing.`);
          }
        }
        // --only excludes unrelated parent files that the user had staged.
        await git(root, ['-c', 'core.editor=true', 'commit', '--only', '--no-status', '-m', message, '--', ...paths]);
      });
    }
  }
  const current = await repositoryInfo(root);
  if (current.branch !== plan.branch) throw new Error('The checked-out branch changed. Review it before merging.');
  const target = current.branchTips[source];
  if (!target || !current.head) throw new Error('The merge source is no longer available. Refresh and try again.');
  if (target === current.head) {
    if (pr) await clearPendingMergeSetup(root);
    return { paused: false, conflicts: false };
  }
  if (!canContinue()) return null;
  // startMerge verifies both tips again, then leaves Git's ordinary merge state
  // available to the existing conflict viewer, Complete merge, and Abort merge.
  const result = await startMerge(root, plan.branch, current.head, target, source, autoStash);
  if (pr) await clearPendingMergeSetup(root);
  return result;
}
