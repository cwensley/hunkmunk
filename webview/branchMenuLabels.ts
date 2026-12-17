import type { RepositoryInfo } from '../src/types';

// Remote names and branch names can both contain slashes. Use the configured
// remote names rather than splitting the displayed upstream at its first slash.
export function branchDestination(branch: string, upstream: string, remotes: string[]) {
  if (upstream.startsWith('refs/heads/')) return upstream.slice('refs/heads/'.length);
  const name = upstream.replace(/^refs\/remotes\//, '');
  const remote = remotes.filter(remote => name.startsWith(remote + '/'))
    .sort((a, b) => b.length - a.length)[0];
  return remote && name.slice(remote.length + 1) === branch ? remote : name;
}

export function pushLabel(action: 'Push' | 'Force push', branch: string, upstream: string, remotes: string[], branchContext = false) {
  return `${action}${branchContext ? '' : ' ' + branch} to ${branchDestination(branch, upstream, remotes)}` +
    (action === 'Force push' ? ' (with lease)' : '');
}

export function pullLabel(branch: string, upstream: string, remotes: string[], branchContext = false) {
  const destination = branchDestination(branch, upstream, remotes);
  return branchContext ? `Pull from ${destination}` : `Pull ${branch} from ${destination}`;
}

export function checkoutAndPullLabel(branch: string, upstream: string, remotes: string[]) {
  return 'Check out and pull from ' + branchDestination(branch, upstream, remotes);
}

export function branchUpstreamLabel(info: RepositoryInfo | undefined, branch: string, push = false): string | undefined {
  const direct = info?.directUpstreams && Object.hasOwn(info.directUpstreams, branch) ? info.directUpstreams[branch] : undefined;
  return direct ? `${push ? direct.pushRemote ?? direct.remote : direct.remote}/${direct.remoteRef.slice('refs/heads/'.length)}`
    : info && Object.hasOwn(info.localUpstreams, branch) ? info.localUpstreams[branch] : undefined;
}
