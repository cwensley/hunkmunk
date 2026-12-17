import { branchNameError, git, withRepositoryWrite } from './git';
import { withAutoStash } from './autoStash';
import { modifiedSubmodules, updateCheckoutSubmodules, withPreservedSubmoduleIndex } from './submodules';
import { pendingSubmodulePushes } from './submodulePush';
import { remoteRepository } from './remoteWebsites';
import { directBranchUpstreams } from './branchTracking';
import type { LocalBranchStatus, Operation, RemoteBranchActions, RepositoryInfo, SelectedBranch } from './types';

interface Tracking {
  remote: string;
  remoteRef: string;
  pushRemote?: string;
}

async function readRefs(root: string): Promise<{ info: RepositoryInfo; upstreams: Map<string, Tracking> }> {
  const [branchText, remoteText, refText, tagText, configured] = await Promise.all([
    git(root, ['branch', '--show-current']),
    git(root, ['remote']),
    git(root, ['for-each-ref', '--sort=refname', '--format=%(refname)%00%(symref)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(objectname)',
      'refs/heads/', 'refs/remotes/']),
    git(root, ['for-each-ref', '--sort=refname', '--format=%(refname:strip=2)%00%(objecttype)%00%(objectname)%00%(*objecttype)%00%(*objectname)%00%(creatordate:unix)', 'refs/tags/']),
    directBranchUpstreams(root),
  ]);
  const branch = branchText.trimEnd() || null;
  const remotes = remoteText.split('\n').filter(Boolean);
  const info: RepositoryInfo = { head: null, branch, remotes, upstream: null, localBranches: [], remoteBranches: [], localUpstreams: Object.create(null), branchTips: Object.create(null), tags: Object.create(null), tagDates: Object.create(null) };
  for (const line of tagText.split('\n').filter(Boolean)) {
    const [name, type, oid, peeledType, peeled, date] = line.split('\0');
    const commit = type === 'commit' ? oid : peeledType === 'commit' ? peeled
      : peeledType === 'tag' ? (await git(root, ['rev-parse', '--verify', 'refs/tags/' + name + '^{commit}']).catch(() => '')).trim() : '';
    if (commit) {
      info.tags[name] = commit;
      info.tagDates![name] = Number(date) || 0;
    }
  }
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
      } else if (configured.has(local)) {
        const direct = configured.get(local)!;
        upstreams.set(local, direct);
        (info.directUpstreams ??= Object.create(null))[local] = direct;
        if (local === branch) info.upstream = direct.remote + '/' + direct.remoteRef.slice('refs/heads/'.length);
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

export async function remoteBranchActions(root: string): Promise<Record<string, RemoteBranchActions>> {
  const [remoteText, heads] = await Promise.all([
    git(root, ['remote']),
    git(root, ['for-each-ref', '--format=%(refname)%00%(symref)%00%(objectname)', 'refs/remotes/**/HEAD']),
  ]);
  const result: Record<string, RemoteBranchActions> = Object.create(null);
  for (const remote of remoteText.split('\n').filter(Boolean)) result[remote] = { mergedTips: [] };
  await Promise.all(Object.keys(result).map(async remote => {
    try {
      const urls = (await git(root, ['remote', 'get-url', '--push', '--all', remote])).trimEnd().split('\n');
      if (urls.length !== 1) {
        result[remote].supportsPullRequests = false;
        result[remote].pullRequestReason = 'This remote has multiple push URLs. Choose a remote with one PR destination.';
      } else {
        remoteRepository(urls[0]);
        result[remote].supportsPullRequests = true;
      }
    } catch {
      result[remote].supportsPullRequests = false;
      result[remote].pullRequestReason = 'PR links are not supported for this remote’s push URL.';
    }
  }));
  const walks = new Map<string, Promise<string[]>>();
  for (const row of heads.split('\n').filter(Boolean)) {
    const [alias, ref, tip] = row.split('\0');
    const remote = alias.slice('refs/remotes/'.length, -'/HEAD'.length);
    if (!Object.hasOwn(result, remote) || !ref.startsWith(`refs/remotes/${remote}/`)) continue;
    let merged = walks.get(tip);
    if (!merged) {
      merged = git(root, ['for-each-ref', '--merged=' + tip, '--format=%(objectname)', 'refs/heads/', 'refs/remotes/'])
        .then(text => [...new Set(text.split('\n').filter(Boolean))]);
      walks.set(tip, merged);
    }
    result[remote] = { ...result[remote], defaultRef: ref, defaultTip: tip, mergedTips: await merged };
  }
  return result;
}

async function readBranchTracking(root: string, pattern: string) {
  const refs = await git(root, ['for-each-ref',
    '--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(if)%(worktreepath)%(then)occupied%(end)%00%(upstream:remotename)%00%(upstream:remoteref)', pattern]);
  return refs.split('\n').filter(Boolean).map(line => {
    const [ref, tip, upstream, tracking, occupied, remote, remoteRef] = line.split('\0');
    const checkedOut = occupied === 'occupied';
    let upstreamState: LocalBranchStatus['upstreamState'] = 'none';
    let counts: LocalBranchStatus['counts'];
    let sync: LocalBranchStatus['sync'];
    if (upstream) {
      // An empty tracking field with a configured upstream means the tips agree.
      const match = /^(?:ahead (\d+))?(?:, )?(?:behind (\d+))?$/.exec(tracking);
      if (match) {
        const ahead = Number(match[1] ?? 0);
        const behind = Number(match[2] ?? 0);
        counts = { ahead, behind };
        upstreamState = ahead ? 'unmerged' : 'contains';
        if (behind && !ahead && !checkedOut) sync = 'fastForward';
        if (ahead && !behind && remote && remote !== '.' && remoteRef.startsWith('refs/heads/')) sync = 'push';
      } else {
        upstreamState = tracking === 'gone' ? 'missing' : 'unknown';
      }
    }
    return { ref, tip, upstream, upstreamState, counts, checkedOut, remote, remoteRef, sync };
  });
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
  const [mergedIntoHead, refs, remoteNames, refText, initialBranch] = await Promise.all([
    head ? mergedTips(head) : new Set<string>(),
    readBranchTracking(root, ref),
    git(root, ['remote']),
    git(root, ['for-each-ref', '--format=%(refname)%00%(symref)%00%(objectname)', 'refs/heads/', 'refs/remotes/']),
    git(root, ['config', '--default', '', '--get', 'init.defaultBranch']),
  ]);
  const remotes = remoteNames.split('\n').filter(Boolean);
  const fallback = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : undefined;
  const defaults = new Map<string, { name: string; tip: string }>();
  const tips = new Map<string, string>();
  const defaultNames = new Set(['main', 'master', initialBranch.trimEnd()]);
  for (const line of refText.split('\n').filter(Boolean)) {
    const [alias, target, tip] = line.split('\0');
    tips.set(alias, tip);
    const remote = alias.slice('refs/remotes/'.length, -'/HEAD'.length);
    if (remotes.includes(remote) && target.startsWith('refs/remotes/' + remote + '/')) {
      defaults.set(remote, { name: target.slice('refs/remotes/'.length), tip });
      defaultNames.add(target.slice(('refs/remotes/' + remote + '/').length));
    }
  }
  const result: Record<string, LocalBranchStatus> = Object.create(null);
  for (const { ref, tip, upstream, upstreamState, counts, checkedOut, remote: trackingRemote, sync } of refs) {
    const remote = trackingRemote && trackingRemote !== '.' ? trackingRemote : fallback;
    const target = remote ? defaults.get(remote) : undefined;
    result[ref] = { tip, upstream, upstreamTip: tips.get(upstream), upstreamState, counts, sync, mergedIntoHead: mergedIntoHead.has(tip), checkedOut,
      isDefaultBranch: defaultNames.has(ref.slice('refs/heads/'.length)),
      mergedIntoRemoteDefault: target && (await mergedTips(target.tip)).has(tip) ? target.name : undefined };
  }
  return result;
}

export function syncSelectedBranch(root: string, action: 'fastForward' | 'push', branch: SelectedBranch, confirmSubmodulePush?: ConfirmSubmodulePush): Promise<void | null> {
  return withRepositoryWrite(root, async () => {
    const ref = 'refs/heads/' + branch.name;
    const state = (await readBranchTracking(root, ref)).find(row => row.ref === ref);
    if (!state || state.tip !== branch.tip || state.upstream !== branch.upstream || state.sync !== action) {
      throw new Error('The branch or its upstream changed. Refresh the selection and try again.');
    }
    if (action === 'fastForward') {
      // Git checks ancestry and protects branches checked out in any worktree.
      await git(root, ['fetch', '--no-write-fetch-head', '--no-tags', '--no-recurse-submodules', '--refmap=', '--', '.', state.upstream + ':' + ref]);
    } else {
      if (await pushRef(root, state.remote, branch.tip, state.remoteRef, false, undefined, confirmSubmodulePush) === null) return null;
    }
  });
}

export type ConfirmSubmodulePush = (details: { paths: string[]; remote: string; destination: string }) => Promise<'push' | 'skip' | undefined>;
class SubmodulePushError extends Error {}

async function pushRef(root: string, remote: string, source: string, destination: string, publish: boolean, lease?: string,
  confirmSubmodulePush?: ConfirmSubmodulePush) {
  const push = (recurse: 'check' | 'no', dryRun = false) =>
    git(root, ['-c', `remote.${remote}.mirror=false`, 'push', '--no-follow-tags', '--recurse-submodules=' + recurse,
      ...(dryRun ? ['--dry-run'] : []),
      ...(lease ? [`--force-with-lease=${destination}:${lease}`] : []),
      ...(publish ? ['--set-upstream'] : []), '--', remote, `${source}:${destination}`], undefined, 120_000);
  let recurse: 'check' | 'no' = 'check';
  const tip = (await git(root, ['rev-parse', '--verify', source + '^{commit}'])).trim();
  try {
    // Validate the push without publishing anything. With a URL destination,
    // Git can scan old parent history and flag historical submodule commits
    // even when the gitlinks we are sending are already published.
    await push('check', true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const missing = /The following submodule paths contain changes that can\r?\nnot be found on any remote:\r?\n([\s\S]*?)\r?\n\r?\nPlease try/.exec(message);
    if (!missing) throw error;
    // The recorded gitlink walk below verifies the required commits (including
    // nested modules). Use that result for the prompt and the final push so
    // Git's historical warning cannot add spurious paths or abort it again.
    recurse = 'no';
  }
  const modules = await pendingSubmodulePushes(root, tip);
  if (modules.length) {
    if (!confirmSubmodulePush) throw new SubmodulePushError('Submodule commits must be pushed before pushing this branch.');
    const choice = await confirmSubmodulePush({ paths: modules.map(module => module.path), remote, destination });
    if (choice === undefined) return null;
    if ((await git(root, ['rev-parse', '--verify', source + '^{commit}'])).trim() !== tip) {
      throw new Error('The branch changed. Review it before pushing.');
    }
    if (choice === 'push') {
      // Push each submodule through its own branch/upstream. Git's on-demand
      // mode reuses the parent refspec, which fails when branch names differ.
      for (const module of modules) {
        try {
          const child = await readRefs(module.root);
          const branches = (await git(module.root, ['for-each-ref', '--format=%(refname:strip=2)',
            '--contains=' + (module.commit ?? child.info.head ?? 'HEAD'), 'refs/heads/'])).trimEnd().split('\n').filter(Boolean);
          const branch = child.info.branch && branches.includes(child.info.branch) ? child.info.branch : branches.length === 1 ? branches[0] : undefined;
          if (!branch) throw new Error('Check out a local branch containing the required submodule commit before pushing.');
          const childRemote = child.upstreams.has(branch) ? undefined : child.info.remotes.length === 1 ? child.info.remotes[0] : undefined;
          await operate(module.root, { kind: 'push', branch, remote: childRemote }, false, undefined, async () => 'push');
        } catch (error) {
          throw new SubmodulePushError(`Submodule “${module.path}” could not be pushed. The parent branch was not pushed.\n${error}`);
        }
      }
      if ((await git(root, ['rev-parse', '--verify', source + '^{commit}'])).trim() !== tip) throw new Error('The branch changed. Review it before pushing.');
    } else recurse = 'no';
  }
  return push(recurse);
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

export function createLocalBranch(root: string, name: string, tip: string): Promise<void> {
  return withRepositoryWrite(root, async () => {
    const error = await branchNameError(root, name);
    if (error) throw new Error(error);
    await git(root, ['branch', '--', name, tip]);
  });
}

export type BranchEdit = { kind: 'rename'; newName: string } | { kind: 'delete'; force?: boolean; confirmedRemoteDefault?: string }
  | { kind: 'tracking'; upstream: string | null };

export function editLocalBranch(root: string, branch: string, tip: string, edit: BranchEdit): Promise<void> {
  return withRepositoryWrite(root, async () => {
    const currentTip = await git(root, ['show-ref', '--verify', '--hash', 'refs/heads/' + branch]);
    if (currentTip.trim() !== tip) throw new Error('The branch tip changed. Review it and try again.');
    if (edit.kind === 'tracking') {
      if (edit.upstream === null) {
        await git(root, ['branch', '--unset-upstream', '--', branch]);
      } else {
        const info = await repositoryInfo(root);
        if (edit.upstream === 'refs/heads/' + branch || !Object.hasOwn(info.branchTips, edit.upstream) ||
            (!edit.upstream.startsWith('refs/heads/') && !info.remoteBranches.some(({ remote, branch }) =>
              edit.upstream === `refs/remotes/${remote}/${branch}`))) throw new Error('Choose an existing local or remote tracking branch.');
        await git(root, ['branch', '--set-upstream-to=' + edit.upstream, '--', branch]);
      }
      // gh pr checkout may pin pushes to the old fork URL. Let the newly
      // selected upstream determine pushes in Git as well as Hunkmunk.
      const key = `branch.${branch}.pushRemote`;
      if ((await git(root, ['config', '--local', '--get-all', key]).catch(() => '')).trim()) {
        await git(root, ['config', '--local', '--unset-all', key]);
      }
    } else if (edit.kind === 'delete') {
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

export type ConfirmForcePush = (details: { branch: string; remote: string; destination: string; rejected: boolean }) => Promise<boolean>;

export function operate(root: string, op: Operation, autoStash = false, confirmForcePush?: ConfirmForcePush,
  confirmSubmodulePush?: ConfirmSubmodulePush): Promise<void | null> {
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
    async function updateCheckout(action: string, work: () => Promise<string>, preserveSubmodules = false) {
      if (autoStash) await withAutoStash(root, action, work, preserveSubmodules);
      else await work();
    }
    if (op.kind === 'fetchAll') {
      await network(['fetch', '--all']);
      return;
    }
    const { info, upstreams } = await readRefs(root);
    if (op.kind === 'fetch') {
      await network(['fetch', '--', knownRemote(info, op.remote)]);
      return;
    }
    // Updates the branch before switching, so a diverged branch is left as it was.
    async function fastForwardFromUpstream(branch: string) {
      const tracking = upstreams.get(branch);
      if (!tracking) throw new Error('This branch has no upstream. Configure an upstream before pulling.');
      const ref = 'refs/heads/' + branch;
      await network(['fetch', '--no-recurse-submodules', '--', tracking.remote, tracking.remoteRef]);
      const [fetched, state] = await Promise.all([git(root, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']),
        readBranchTracking(root, ref).then(rows => rows.find(row => row.ref === ref))]);
      const upstream = fetched.trim();
      if (!state) throw new Error('Select an existing local branch.');
      if (state.checkedOut) throw new Error(`${branch} is checked out in another worktree. Open that worktree instead.`);
      const contains = (ancestor: string, descendant: string) =>
        git(root, ['merge-base', '--is-ancestor', ancestor, descendant]).then(() => true, () => false);
      if (upstream === state.tip || await contains(upstream, state.tip)) return;
      if (!await contains(state.tip, upstream)) {
        throw new Error(`${branch} has diverged from its upstream, so it cannot be fast-forwarded. Nothing was changed.`);
      }
      await git(root, ['update-ref', '-m', 'checkout and pull: fast-forward', ref, upstream, state.tip]);
    }
    if (op.kind === 'checkout') {
      if (op.pull && op.remote !== undefined) throw new Error('Select a local branch to check out and pull.');
      const preserved = await modifiedSubmodules(root);
      const switchBranch = (args: string[]) => withPreservedSubmoduleIndex(root, preserved,
        () => updateCheckout('Switch branch', () => git(root, ['switch', '--no-recurse-submodules', ...args]), true));
      if (op.remote === undefined) {
        if (!info.localBranches.includes(op.branch)) throw new Error('Select an existing local branch.');
        if (op.pull) await fastForwardFromUpstream(op.branch);
        await switchBranch(['--no-guess', '--', op.branch]);
      } else {
        if (!info.remoteBranches.some(b => b.remote === op.remote && b.branch === op.branch)) {
          throw new Error('Select an existing remote branch.');
        }
        if (info.localBranches.includes(op.branch)) throw new Error(`Cannot create ${op.branch} to track ${op.remote}/${op.branch}: that local branch name is already in use.`);
        await switchBranch(['--track', '-c', op.branch, '--', `refs/remotes/${op.remote}/${op.branch}`]);
      }
      await updateCheckoutSubmodules(root, preserved);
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
      const preserved = await modifiedSubmodules(root);
      await withPreservedSubmoduleIndex(root, preserved,
        () => updateCheckout('Pull', () => network(['pull', '--ff-only', '--no-rebase', '--no-autostash', '--no-recurse-submodules', '--', tracking.remote, tracking.remoteRef]), true));
      await updateCheckoutSubmodules(root, preserved, 'The pull completed');
      return;
    }
    if (!info.localBranches.includes(selected)) throw new Error('Select a local branch that has at least one commit.');
    const source = `refs/heads/${selected}`;
    if (!tracking && !op.remote) throw new Error('This branch has no upstream. Select a remote to publish it.');
    if (tracking && op.remote && tracking.remote !== op.remote) throw new Error('This branch already has a different upstream.');
    const remote = info.directUpstreams?.[selected]
      ? tracking!.pushRemote ?? tracking!.remote
      : knownRemote(info, op.remote ?? tracking!.remote);
    const destination = tracking?.remoteRef ?? source;
    if (!destination.startsWith('refs/heads/')) throw new Error('Select an upstream branch before pushing.');
    let rejected = false;
    if (!op.force) {
      try {
        if (await pushRef(root, remote, source, destination, !tracking, undefined, confirmSubmodulePush) === null) return null;
        return;
      } catch (error) {
        if (error instanceof SubmodulePushError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (!confirmForcePush || !tracking || !/\[rejected\].*\((?:non-fast-forward|fetch first)\)/.test(message)) throw error;
        rejected = true;
      }
    }
    if (!tracking) throw new Error('Force push requires an upstream. Publish the branch first.');
    const upstreamRef = info.localUpstreams[selected];
    const lease = upstreamRef ? (await git(root, ['show-ref', '--verify', '--hash', upstreamRef]).catch(() => '')).trim() : '';
    if (!lease) throw new Error('Fetch the upstream branch before force pushing.');
    if (!confirmForcePush) throw new Error('Force push requires confirmation.');
    if (!await confirmForcePush({ branch: selected, remote, destination, rejected })) return null;
    const latest = await readRefs(root);
    if (latest.info.branchTips[source] !== info.branchTips[source] ||
        latest.info.localUpstreams[selected] !== info.localUpstreams[selected] ||
        latest.upstreams.get(selected)?.remote !== remote || latest.upstreams.get(selected)?.remoteRef !== destination) {
      throw new Error('The branch or its upstream changed. Review it before force pushing.');
    }
    if (await pushRef(root, remote, info.branchTips[source], destination, false, lease, confirmSubmodulePush) === null) return null;
  });
}
