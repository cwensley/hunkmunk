import type { Operation, RepositoryInfo, RemoteBranchActions, RemoteWebsite } from '../src/types';
import type { BranchStatus } from './branchStatus';
import { localBranchActions, remotePullRequestAction, type ActionPermission } from './branchActions';
import { branchDestination, branchUpstreamLabel, checkoutAndPullLabel, pullLabel, pushLabel } from './branchMenuLabels';
import type { MenuItem } from './menu';

type Context = {
  info?: RepositoryInfo; busy: boolean; branchStates: Map<string, BranchStatus>;
  remoteActions?: Record<string, RemoteBranchActions>; remoteWebsites?: Record<string, RemoteWebsite>;
  execute: (op: Operation) => void; copy: (text: string) => void;
  pullRequest: (branch: string, remote?: string, push?: boolean, remoteBranch?: boolean) => void;
  editBranch: (action: 'rename' | 'delete' | 'tracking', branch: string, tip: string) => void;
  deleteReference: (ref: string, tip: string) => void; checkoutTag: (ref: string, tip: string) => void;
  comparisonItems: (tip: string, ref: string) => MenuItem[];
  integrationItems: (tip: string, ref: string) => MenuItem[];
};

export function newBranchItems(tip: string | null | undefined, busy: boolean, createBranch: (tip: string, checkout?: boolean) => void): MenuItem[] {
  const disabled = busy || !tip;
  return [{ label: 'New branch…', disabled, run: () => { if (tip) createBranch(tip); } },
    { label: 'New branch and check out…', disabled, run: () => { if (tip) createBranch(tip, true); } }];
}

// Use full repository refs: graph labels can combine a local branch with its
// upstream, but each reference still needs its own independent action menu.
export function commitReferenceMenus(tip: string, context: Context): MenuItem[] {
  const { info, busy, branchStates, execute, copy } = context;
  if (!info) return [];
  const available = (item: MenuItem, permission: ActionPermission): MenuItem => ({ ...item,
    disabled: busy || !permission.enabled, disabledReason: busy ? 'Another Git operation is running.' : permission.reason });
  const checkout = (branch: string, label = 'Check out', pull = false): MenuItem => ({ label,
    disabled: busy || branch === info.branch || branchStates.get('refs/heads/' + branch)?.kind === 'occupied',
    disabledReason: busy ? 'Another Git operation is running.' : branch === info.branch ? 'This branch is already checked out.'
      : 'This branch is checked out in another worktree.',
    run: () => execute(pull ? { kind: 'checkout', branch, pull } : { kind: 'checkout', branch }),
  });
  const checkouts = (branch: string) => {
    const upstream = branchUpstreamLabel(info, branch);
    return branch === info.branch || !upstream ? [checkout(branch)]
      : [checkout(branch), checkout(branch, checkoutAndPullLabel(branch, upstream, info.remotes), true)];
  };
  function sync(branch: string): MenuItem[] {
    const permission = localBranchActions(info, branch, branchStates.get('refs/heads/' + branch)?.snapshot, context.remoteActions, context.remoteWebsites);
    const upstream = branchUpstreamLabel(info, branch);
    const pushUpstream = branchUpstreamLabel(info, branch, true);
    if (!upstream) return info!.remotes.map(remote => available({ label: 'Publish to ' + remote,
      run: () => execute({ kind: 'push', branch, remote }) }, permission.publish(remote)));
    return [
      ...(branch === info!.branch ? [available({ label: pullLabel(branch, upstream, info!.remotes, true),
        run: () => execute({ kind: 'pull', branch }) }, permission.pull)] : []),
      available({ label: pushLabel('Push', branch, pushUpstream ?? upstream, info!.remotes, true),
        run: () => execute({ kind: 'push', branch }) }, permission.push),
      ...(permission.forcePush.enabled ? [available({ label: pushLabel('Force push', branch, pushUpstream ?? upstream, info!.remotes, true),
        run: () => execute({ kind: 'push', branch, force: true }) }, permission.forcePush)] : []),
      available({ label: 'Create PR…', run: () => context.pullRequest(branch) }, permission.createPullRequest),
    ];
  }
  const items: MenuItem[] = [];
  const add = (label: string, groups: MenuItem[][]) => items.push({ label, run: () => {}, children: groups.filter(group => group.length) });
  const inspect = (ref: string, name: string, tag = false): MenuItem[] => [
    { label: tag ? 'Copy tag name' : 'Copy branch name', run: () => copy(name) },
    { label: 'Copy full reference', run: () => copy(ref) },
  ];
  for (const branch of info.localBranches) {
    const ref = 'refs/heads/' + branch;
    if (info.branchTips[ref] !== tip) continue;
    add('Local branch: ' + branch, [
      checkouts(branch), sync(branch), context.comparisonItems(tip, ref), context.integrationItems(tip, ref),
      inspect(ref, branch),
      [{ label: branchUpstreamLabel(info, branch) ? 'Change tracking reference…' : 'Set tracking reference…',
          disabled: busy, run: () => context.editBranch('tracking', branch, tip) },
        { label: 'Rename branch…', disabled: busy, run: () => context.editBranch('rename', branch, tip) },
        { label: 'Delete branch…', disabled: busy || branch === info.branch || branchStates.get(ref)?.kind === 'occupied',
          run: () => context.editBranch('delete', branch, tip) }],
    ]);
  }
  for (const { remote, branch } of info.remoteBranches) {
    const name = remote + '/' + branch;
    const ref = 'refs/remotes/' + name;
    if (info.branchTips[ref] !== tip) continue;
    const tracking = Object.keys(info.localUpstreams).filter(local => info.localUpstreams[local] === ref);
    const switches = tracking.map(local => checkout(local, 'Check out ' + local));
    if (!tracking.includes(branch)) switches.push({ label: 'Create ' + branch + ' tracking ' + branchDestination(branch, name, info.remotes),
      disabled: busy || info.localBranches.includes(branch),
      disabledReason: info.localBranches.includes(branch) ? 'A local branch with this name already exists.' : undefined,
      run: () => execute({ kind: 'checkout', branch, remote }),
    });
    add('Remote branch: ' + name, [switches,
      context.comparisonItems(tip, ref), context.integrationItems(tip, ref),
      [{ label: 'Fetch ' + remote, disabled: busy, run: () => execute({ kind: 'fetch', remote }) },
        available({ label: 'Create PR…', run: () => context.pullRequest(branch, remote, false, true) },
          remotePullRequestAction(info, remote, branch, context.remoteActions, context.remoteWebsites))],
      inspect(ref, name),
      [{ label: 'Delete remote branch…', disabled: busy, run: () => context.deleteReference(ref, tip) }],
    ]);
  }
  for (const [tag, hash] of Object.entries(info.tags)) {
    if (hash !== tip) continue;
    const ref = 'refs/tags/' + tag;
    add('Tag: ' + tag, [
      [{ label: 'Check out tag (detached HEAD)', disabled: busy, run: () => context.checkoutTag(ref, tip) }],
      context.comparisonItems(tip, ref), inspect(ref, tag, true),
      [{ label: 'Delete local tag…', disabled: busy, run: () => context.deleteReference(ref, tip) }],
    ]);
  }
  return items;
}
