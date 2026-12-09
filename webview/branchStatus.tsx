import React from 'react';
import { unmergedDeleteTarget, type LocalBranchStatus, type RepositoryInfo } from '../src/types';

const symbols = { current: '●', occupied: '◆', merged: '✓', published: '↥', unmerged: '⑂', unknown: '?' };
export interface BranchStatus {
  kind: keyof typeof symbols;
  description: string;
  missing?: string;
  snapshot?: LocalBranchStatus;
}

export function describeBranches(info?: RepositoryInfo, statuses?: Record<string, LocalBranchStatus>) {
  const result = new Map<string, BranchStatus>();
  if (!info) return result;
  const head = info.branch ?? 'detached HEAD';
  for (const name of info.localBranches) {
    const ref = 'refs/heads/' + name;
    const upstreamRef = Object.hasOwn(info.localUpstreams, name) ? info.localUpstreams[name] : '';
    const upstream = upstreamRef.replace(/^refs\/(remotes|heads)\//, '');
    const snapshot = statuses?.[ref];
    const state = snapshot && snapshot.tip === info.branchTips[ref] && snapshot.upstream === upstreamRef ? snapshot : undefined;
    let kind: BranchStatus['kind'];
    let description: string;
    if (info.branch === name) {
      kind = 'current';
      description = 'Current branch. Switch branches before deleting.';
    } else if (state?.checkedOut) {
      kind = 'occupied';
      description = 'Checked out in another worktree. Switch branches there before deleting.';
    } else if (state?.mergedIntoRemoteDefault) {
      kind = 'merged';
      description = `Fully merged into the fetched remote default branch ${state.mergedIntoRemoteDefault}.`;
      const target = unmergedDeleteTarget(state);
      if (target) description += ` Git still requires force deletion because the tip is unmerged into ${target}.`;
    } else if (!state || state.upstreamState === 'unknown') {
      kind = 'unknown';
      description = 'Deletion status unverified.';
    } else if (state.upstreamState === 'unmerged') {
      kind = 'unmerged';
      description = `Local commits are missing from ${upstream}. Deleting this branch requires force-delete confirmation.`;
    } else if (state.mergedIntoHead) {
      kind = 'merged';
      description = `Fully merged into ${head}. Passes Git’s merge check for deletion.`;
    } else if (state.upstreamState === 'contains') {
      kind = 'published';
      description = `The tip is on ${upstream}, but is unmerged into ${head}. Git permits local deletion based on the upstream.`;
    } else {
      kind = 'unmerged';
      description = `Unmerged into ${head}. Deleting this branch requires force-delete confirmation.`;
    }
    if ((kind === 'current' || kind === 'occupied') && state?.mergedIntoRemoteDefault) {
      description += ` Fully merged into the fetched remote default branch ${state.mergedIntoRemoteDefault}.`;
    }
    const missing = state?.upstreamState === 'missing' ? `Missing upstream: ${upstream} (local tracking reference).` : undefined;
    result.set(ref, { kind, description, missing, snapshot: state });
  }
  return result;
}

export function canSelectMergedBranch(status?: BranchStatus): boolean {
  const state = status?.snapshot;
  return status?.kind === 'merged' && !!state && !state.isDefaultBranch &&
    (state.upstreamState === 'none' || state.upstreamState === 'missing');
}

export function BranchStateIcon({ status }: { status: BranchStatus }) {
  return <span className={'branch-indicator state-' + status.kind} role="img" aria-label={status.description}
    title={status.description}>{symbols[status.kind]}</span>;
}

export function MissingUpstream({ message }: { message?: string }) {
  return message ? <span className="missing-upstream" role="img" aria-label={message} title={message}>⚠︎</span> : null;
}

export function TrackingCounts({ state }: { state?: LocalBranchStatus }) {
  if (!state?.counts) return null;
  const { ahead, behind } = state.counts;
  if (!ahead && !behind) return null;
  const upstream = state.upstream.replace(/^refs\/(heads|remotes)\//, '');
  const directions = [ahead && `${ahead} ahead`, behind && `${behind} behind`].filter(Boolean).join(', ');
  const description = `${directions} compared with ${upstream}`;
  return <small className="tracking-counts" role="img" aria-label={description} title={description}>
    {[ahead && `↑${ahead}`, behind && `↓${behind}`].filter(Boolean).join(' ')}
  </small>;
}
