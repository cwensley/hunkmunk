import { git, withRepositoryWrite } from './git';
import type { LocalBranchStatus, Operation, RepositoryInfo } from './types';

interface Tracking {
  remote: string;
  remoteRef: string;
}

async function readRefs(root: string): Promise<{ info: RepositoryInfo; upstreams: Map<string, Tracking> }> {
  const [branchText, remoteText, refText] = await Promise.all([
    git(root, ['branch', '--show-current']),
    git(root, ['remote']),
    git(root, ['for-each-ref', '--sort=refname', '--format=%(refname)%00%(symref)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(objectname)',
      'refs/heads/', 'refs/remotes/'])
  ]);
  const branch = branchText.trimEnd() || null;
  const remotes = remoteText.split('\n').filter(Boolean);
  const info: RepositoryInfo = { head: null, branch, remotes, upstream: null, localBranches: [], remoteBranches: [], localUpstreams: Object.create(null), branchTips: Object.create(null) };
  const upstreams = new Map<string, Tracking>();
  // A remote name can contain a slash, so match the longest prefix first.
  const byLength = [...remotes].sort((a, b) => b.length - a.length);
  for (const line of refText.split('\n').filter(Boolean)) {
    const [name, symbolic, upstream, remote, remoteRef, hash] = line.split('\0');
    if (!symbolic) info.branchTips[name] = hash;
    if (name.startsWith('refs/heads/')) {
      const local = name.slice('refs/heads/'.length);
      info.localBranches.push(local);
      if (upstream) {
        upstreams.set(local, { remote, remoteRef });
        info.localUpstreams[local] = upstream;
        if (local === branch) info.upstream = upstream.replace(/^refs\/(remotes|heads)\//, '');
      }
    } else if (!symbolic) {
      const ref = name.slice('refs/remotes/'.length);
      const owner = byLength.find(r => ref.startsWith(r + '/'));
      if (owner) info.remoteBranches.push({ remote: owner, branch: ref.slice(owner.length + 1) });
    }
  }
  // An unborn branch has a name but no tip. A detached checkout has a
  // commit but no local branch name, as is common in submodules.
  info.head = branch
    ? info.branchTips['refs/heads/' + branch] ?? null
    : (await git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
  return { info, upstreams };
}

export async function repositoryInfo(root: string): Promise<RepositoryInfo> {
  return (await readRefs(root)).info;
}

export async function localBranchStatus(root: string, head: string | null, ref = 'refs/heads/'): Promise<Record<string, LocalBranchStatus>> {
  const walks = new Map<string, Promise<Set<string>>>();
  function mergedTips(tip: string) {
    let walk = walks.get(tip);
    if (!walk) {
      walk = git(root, ['for-each-ref', '--merged=' + tip, '--format=%(objectname)', ref])
        .then(text => new Set(text.split('\n')));
      walks.set(tip, walk);
    }
    return walk;
  }
  const [mergedIntoHead, refs, remoteNames, remoteHeads] = await Promise.all([
    head ? mergedTips(head) : new Set<string>(),
    git(root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:trackshort)%00%(if)%(worktreepath)%(then)occupied%(end)%00%(upstream:remotename)', ref]),
    git(root, ['remote']),
    git(root, ['for-each-ref', '--format=%(refname)%00%(symref)%00%(objectname)', 'refs/remotes/**/HEAD']),
  ]);
  const remotes = remoteNames.split('\n').filter(Boolean);
  const fallback = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : undefined;
  const defaults = new Map<string, { name: string; tip: string }>();
  for (const line of remoteHeads.split('\n').filter(Boolean)) {
    const [alias, target, tip] = line.split('\0');
    const remote = alias.slice('refs/remotes/'.length, -'/HEAD'.length);
    if (remotes.includes(remote) && target.startsWith('refs/remotes/' + remote + '/')) {
      defaults.set(remote, { name: target.slice('refs/remotes/'.length), tip });
    }
  }
  const result: Record<string, LocalBranchStatus> = Object.create(null);
  for (const line of refs.split('\n').filter(Boolean)) {
    const [ref, tip, upstream, tracking, occupied, trackingRemote] = line.split('\0');
    let upstreamState: LocalBranchStatus['upstreamState'] = 'none';
    if (upstream) {
      switch (tracking) {
        case '=': case '<': upstreamState = 'contains'; break;
        case '>': case '<>': upstreamState = 'unmerged'; break;
        case '': upstreamState = 'missing'; break;
        default: upstreamState = 'unknown';
      }
    }
    const remote = trackingRemote && trackingRemote !== '.' ? trackingRemote : fallback;
    const target = remote ? defaults.get(remote) : undefined;
    result[ref] = { tip, upstream, upstreamState, mergedIntoHead: mergedIntoHead.has(tip), checkedOut: occupied === 'occupied',
      mergedIntoRemoteDefault: target && (await mergedTips(target.tip)).has(tip) ? target.name : undefined };
  }
  return result;
}

export async function branchActivity(root: string, order: 'recent' | 'commit'): Promise<Record<string, number>> {
  const ranks: Record<string, number> = Object.create(null);
  if (order === 'commit') {
    const refs = await git(root, ['for-each-ref', '--format=%(refname)%00%(committerdate:unix)', 'refs/heads/', 'refs/remotes/']);
    for (const line of refs.trimEnd().split('\n')) {
      const [ref, date] = line.split('\0');
      if (date) ranks[ref] = Number(date);
    }
  } else {
    const log = await git(root, ['log', '-g', '--grep-reflog=^checkout: moving from ', '--format=%gs', '--no-show-signature', 'HEAD', '--']);
    const moves = log.trimEnd().split('\n');
    // Reflog order distinguishes rapid switches that share the same timestamp.
    for (const [index, move] of moves.entries()) {
      const match = /^checkout: moving from (\S+) to (\S+)$/.exec(move);
      if (!match) continue;
      const rank = (moves.length - index) * 2;
      ranks['refs/heads/' + match[2]] ??= rank;
      ranks['refs/heads/' + match[1]] ??= rank - 1;
    }
  }
  return ranks;
}

export async function branchDeletionStatus(root: string, branch: string, tip: string): Promise<LocalBranchStatus> {
  const ref = 'refs/heads/' + branch;
  const head = (await git(root, ['rev-parse', '--revs-only', 'HEAD'])).trim();
  const state = (await localBranchStatus(root, head, ref))[ref];
  if (state?.tip !== tip) throw new Error('The branch tip changed. Review it and try again.');
  if (state.checkedOut) throw new Error('Switch away from this branch in its worktree before deleting it.');
  return state;
}

export type BranchEdit = { kind: 'rename'; newName: string } | { kind: 'delete'; force?: boolean; confirmedRemoteDefault?: string };

export function editLocalBranch(root: string, branch: string, tip: string, edit: BranchEdit): Promise<void> {
  return withRepositoryWrite(root, async () => {
    const currentTip = await git(root, ['show-ref', '--verify', '--hash', 'refs/heads/' + branch]);
    if (currentTip.trim() !== tip) throw new Error('The branch tip changed. Review it and try again.');
    if (edit.kind === 'delete') {
      if (edit.force && edit.confirmedRemoteDefault) {
        const status = await branchDeletionStatus(root, branch, tip);
        if (status.mergedIntoRemoteDefault !== edit.confirmedRemoteDefault) {
          throw new Error('The remote default branch changed. Review the merge status before deleting.');
        }
      }
      await git(root, ['branch', edit.force ? '-D' : '-d', '--', branch]);
    } else {
      const name = await git(root, ['check-ref-format', '--branch', edit.newName]);
      if (name.trimEnd() !== edit.newName) throw new Error('Enter a literal branch name.');
      await git(root, ['branch', '-m', '--', branch, edit.newName]);
    }
  });
}

function knownRemote(info: RepositoryInfo, name: string): string {
  if (!info.remotes.includes(name)) throw new Error('Select a configured remote.');
  return name;
}

export function operate(root: string, op: Operation): Promise<void> {
  return withRepositoryWrite(root, async () => {
    if (op.kind === 'commit' || op.kind === 'amend') {
      if (op.message !== undefined && (!op.message.trim() || op.message.includes('\0'))) throw new Error('Enter a commit message.');
      const args = ['commit', '--no-status'];
      if (op.kind === 'amend') {
        const head = await git(root, ['rev-parse', '--verify', 'HEAD']);
        if (head.trim() !== op.head) throw new Error('HEAD changed. Reopen Amend last commit to review the new commit.');
        args.push('--amend', '--allow-empty');
      }
      if (op.message === undefined) args.push('--no-edit');
      else args.push('-m', op.message);
      await git(root, args);
      return;
    }
    const network = (args: string[]) => git(root, args, undefined, 120_000);
    if (op.kind === 'fetchAll') {
      await network(['fetch', '--all']);
      return;
    }
    const { info, upstreams } = await readRefs(root);
    if (op.kind === 'fetch') {
      await network(['fetch', '--', knownRemote(info, op.remote)]);
      return;
    }
    if (op.kind === 'checkout') {
      if (op.remote === undefined) {
        if (!info.localBranches.includes(op.branch)) throw new Error('Select an existing local branch.');
        await git(root, ['switch', '--no-guess', '--', op.branch]);
      } else {
        if (!info.remoteBranches.some(b => b.remote === op.remote && b.branch === op.branch)) {
          throw new Error('Select an existing remote branch.');
        }
        if (info.localBranches.includes(op.branch)) throw new Error(`Cannot create ${op.branch} to track ${op.remote}/${op.branch}: that local branch name is already in use.`);
        await git(root, ['switch', '--track', '-c', op.branch, '--', `refs/remotes/${op.remote}/${op.branch}`]);
      }
      return;
    }
    const selected = op.kind === 'push' ? op.branch ?? info.branch : info.branch;
    if (!selected) throw new Error('HEAD is detached. Select a local branch first.');
    const tracking = upstreams.get(selected);
    if (op.kind === 'pull') {
      if (op.branch !== undefined && op.branch !== info.branch) {
        throw new Error('The checked-out branch changed. Refresh and choose Pull again.');
      }
      if (!tracking) throw new Error('This branch has no upstream. Configure an upstream before pulling.');
      await network(['pull', '--ff-only', '--no-rebase', '--no-autostash', '--', tracking.remote, tracking.remoteRef]);
      return;
    }
    if (!info.localBranches.includes(selected)) throw new Error('Select a local branch that has at least one commit.');
    const source = `refs/heads/${selected}`;
    if (!tracking && !op.remote) throw new Error('This branch has no upstream. Select a remote to publish it.');
    if (tracking && op.remote && tracking.remote !== op.remote) throw new Error('This branch already has a different upstream.');
    const remote = knownRemote(info, op.remote ?? tracking!.remote);
    const destination = tracking?.remoteRef ?? source;
    if (!destination.startsWith('refs/heads/')) throw new Error('Select an upstream branch before pushing.');
    await network(['-c', `remote.${remote}.mirror=false`, 'push', '--no-follow-tags',
      ...(tracking ? [] : ['--set-upstream']), '--', remote, `${source}:${destination}`]);
  });
}
