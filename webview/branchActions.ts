import type { LocalBranchStatus, RemoteBranchActions, RemoteWebsite, RepositoryInfo } from '../src/types';

export type ActionPermission = { enabled: boolean; reason?: string };
const allow: ActionPermission = { enabled: true };
const deny = (reason: string): ActionPermission => ({ enabled: false, reason });
type Remotes = Record<string, RemoteBranchActions> | undefined;
type Websites = Record<string, RemoteWebsite> | undefined;

function upstreamRemote(info: RepositoryInfo, ref: string) {
  if (!ref.startsWith('refs/remotes/')) return undefined;
  return [...info.remotes].sort((a, b) => b.length - a.length).find(remote => ref.startsWith(`refs/remotes/${remote}/`));
}

function prPermission(info: RepositoryInfo, remote: string, sourceRef: string, tip: string | undefined, remotes: Remotes, websites: Websites): ActionPermission {
  if (!tip) return deny('Publish this branch before creating a PR.');
  const state = remotes && Object.hasOwn(remotes, remote) ? remotes[remote] : undefined;
  if (!state) return deny('Checking the remote branch state…');
  const supported = state.supportsPullRequests ?? (websites && Object.hasOwn(websites, remote));
  if (supported === undefined) return deny('Checking remote website support…');
  if (!supported) return deny(state.pullRequestReason ?? 'PR links are not supported for this remote.');
  if (state.defaultRef && info.branchTips[state.defaultRef] !== state.defaultTip) return deny('Refresh to update the remote branch state.');
  if (sourceRef === state.defaultRef) return deny('This is the remote’s default branch. Choose a feature branch for a PR.');
  if (state.mergedTips.includes(tip)) return deny('This branch has no commits outside the remote’s default branch.');
  return allow;
}

export function remotePullRequestAction(info: RepositoryInfo, remote: string, branch: string, remotes: Remotes, websites: Websites) {
  const ref = `refs/remotes/${remote}/${branch}`;
  return prPermission(info, remote, ref, info.branchTips[ref], remotes, websites);
}

export function localBranchActions(info: RepositoryInfo | undefined, branch: string | null | undefined,
  snapshot: LocalBranchStatus | undefined, remotes: Remotes, websites: Websites) {
  const tip = branch && info?.branchTips['refs/heads/' + branch];
  const upstream = branch && info && Object.hasOwn(info.localUpstreams, branch) ? info.localUpstreams[branch] : '';
  const state = snapshot && snapshot.tip === tip && snapshot.upstream === upstream &&
    (!snapshot.upstreamTip || snapshot.upstreamTip === info?.branchTips[upstream]) &&
    (snapshot.upstreamState !== 'missing' || !info?.branchTips[upstream]) ? snapshot : undefined;
  const remote = info && upstreamRemote(info, upstream);
  const direct = branch && info?.directUpstreams && Object.hasOwn(info.directUpstreams, branch) ? info.directUpstreams[branch] : undefined;
  const unpublished = deny('Publish this branch before using an upstream action.');
  const noCommit = deny(branch ? 'Commit on this branch before publishing it.' : 'Select a local branch first.');
  const checking = deny('Checking branch sync state…');
  let push = !tip ? noCommit : !upstream ? unpublished : !remote ? deny('This upstream is a local branch, not a push remote.') : checking;
  // Pull fetches first, so cached tracking refs and sync counts cannot decide
  // whether there is anything to pull (or whether the remote still diverges).
  let pull = !tip ? noCommit : !upstream ? unpublished : allow;
  let forcePush = push;
  if (tip && upstream && state) {
    if (state.upstreamState === 'missing') {
      if (remote) push = allow; // A deleted upstream can be republished normally.
      forcePush = deny('Fetch an existing upstream before force pushing.');
    } else if (state.counts) {
      const { ahead, behind } = state.counts;
      if (remote) {
        push = behind ? deny(ahead ? 'Branches have diverged. Merge or rebase first, or explicitly force push.' : 'This branch is behind its upstream. Pull before pushing.')
          : ahead ? allow : deny('This branch is already up to date.');
        forcePush = behind ? allow : deny(ahead ? 'A normal push is sufficient.' : 'This branch is already up to date.');
      }
    }
  }
  if (branch !== info?.branch) pull = deny('Check out this branch before pulling.');
  if (tip && direct) {
    // There is no local tracking ref for comparison. Let a normal Git push
    // check ancestry on the server; never infer a lease or "up to date" state.
    push = allow;
    pull = branch === info?.branch ? allow : deny('Check out this branch before pulling.');
    forcePush = deny('A local tracking ref is required before force pushing.');
  }
  const createPullRequest = info && remote
    ? prPermission(info, remote, upstream, info.branchTips[upstream], remotes, websites)
    : direct ? deny('PR creation requires a remote with a local tracking ref.') : unpublished;
  const pushAndCreatePullRequest = !push.enabled ? push : info && remote
    ? prPermission(info, remote, upstream, tip || undefined, remotes, websites) : createPullRequest;
  const publish = (destination: string): ActionPermission => !tip ? noCommit : upstream || direct ? deny('This branch already has an upstream.')
    : !info?.remotes.includes(destination) ? deny('Select a configured remote.') : allow;
  const publishAndCreatePullRequest = (destination: string): ActionPermission => {
    const publication = publish(destination);
    return !publication.enabled ? publication : prPermission(info!, destination, `refs/remotes/${destination}/${branch}`, tip || undefined, remotes, websites);
  };
  return { push, pull, forcePush, createPullRequest, pushAndCreatePullRequest, publish, publishAndCreatePullRequest };
}
