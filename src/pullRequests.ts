import { git } from './git';
import { operate, type ConfirmForcePush, type ConfirmSubmodulePush } from './operations';
import { remoteRepository } from './remoteWebsites';

export interface PullRequestOptions {
  branch: string;
  remote?: string;
  push?: boolean;
  remoteBranch?: boolean;
}

export function pullRequestUrl(remoteUrl: string, branch: string): string {
  const { url, provider } = remoteRepository(remoteUrl);
  const source = encodeURIComponent(branch);
  switch (provider) {
    case 'GitHub': return `${url}/compare/${source}?expand=1`;
    case 'GitLab': return `${url}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${source}`;
    case 'Bitbucket': return `${url}/pull-requests/new?source=${source}`;
    case 'Azure Repos': return `${url}/pullrequestcreate?sourceRef=${source}`;
  }
}

export async function prepareBranchPullRequest(root: string, options: PullRequestOptions) {
  const { branch, remoteBranch } = options;
  if (!branch || branch.startsWith('-') || /[\x00-\x1f]/.test(branch)) throw new Error('Select a branch.');
  const remotes = (await git(root, ['remote'])).trimEnd().split('\n');
  let remote = options.remote;
  let source = branch;
  if (remoteBranch) {
    if (options.push) throw new Error('Select a local branch to push.');
    if (!remote || !remotes.includes(remote)) throw new Error('Select a configured remote.');
    await git(root, ['show-ref', '--verify', '--hash', `refs/remotes/${remote}/${branch}`]);
  } else {
    const ref = 'refs/heads/' + branch;
    await git(root, ['show-ref', '--verify', '--hash', ref]);
    const tracking = await git(root, ['for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', ref]);
    const row = tracking.trimEnd().split('\n').find(line => line.split('\0')[0] === ref);
    const [, upstreamRemote, upstreamRef] = row?.split('\0') ?? [];
    if (upstreamRemote) {
      if (remote && remote !== upstreamRemote) throw new Error('This branch already has a different upstream.');
      remote = upstreamRemote;
      if (!upstreamRef?.startsWith('refs/heads/')) throw new Error('Select a remote branch upstream.');
      source = upstreamRef.slice('refs/heads/'.length);
    } else if (!options.push) throw new Error('Publish this branch before creating a PR.');
    if (!remote || !remotes.includes(remote)) throw new Error('Select a configured remote to publish this branch.');
  }
  // Resolve the push URL, which can differ from the fetch URL. Multiple push
  // destinations cannot be represented by a single PR form.
  const urls = (await git(root, ['remote', 'get-url', '--push', '--all', remote])).trimEnd().split('\n');
  if (urls.length !== 1) throw new Error('This remote has multiple push URLs. Use a remote with one PR destination.');
  return { remote, url: pullRequestUrl(urls[0], source) };
}

export async function openBranchPullRequest(root: string, options: PullRequestOptions, open: (url: string) => Promise<boolean>, confirmForcePush?: ConfirmForcePush,
  confirmSubmodulePush?: ConfirmSubmodulePush) {
  const target = await prepareBranchPullRequest(root, options);
  if (options.push) {
    if (await operate(root, { kind: 'push', branch: options.branch, remote: target.remote }, false, confirmForcePush, confirmSubmodulePush) === null) return null;
    const current = await prepareBranchPullRequest(root, options);
    if (current.url !== target.url) throw new Error('The PR destination changed after pushing. Refresh and choose Create PR again.');
  }
  if (!await open(target.url)) throw new Error('Could not open the PR page. Try Create PR again.');
}
