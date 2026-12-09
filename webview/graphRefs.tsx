import React from 'react';
import type { RepositoryInfo, StashEntry } from '../src/types';
import { BranchStateIcon, MissingUpstream, type BranchStatus } from './branchStatus';

interface BranchLabel {
  ref: string;
  text: string;
  remote?: string;
}

export function graphBranchLabels(info?: RepositoryInfo) {
  const labels = new Map<string, BranchLabel[]>();
  if (!info) return labels;
  const add = (hash: string, label: BranchLabel) => {
    const group = labels.get(hash);
    if (group) group.push(label);
    else labels.set(hash, [label]);
  };
  const paired = new Set<string>();
  if (info.head && !info.branch) add(info.head, { ref: 'HEAD', text: 'HEAD' });
  for (const name of info.localBranches) {
    const ref = 'refs/heads/' + name;
    const hash = info.branchTips[ref];
    if (!hash) continue;
    const upstream = Object.hasOwn(info.localUpstreams, name) ? info.localUpstreams[name] : undefined;
    const label: BranchLabel = { ref, text: name === info.branch ? 'HEAD → ' + name : name };
    if (upstream?.startsWith('refs/remotes/') && info.branchTips[upstream] === hash) {
      label.remote = upstream.slice('refs/remotes/'.length);
      paired.add(upstream);
    }
    add(hash, label);
  }
  for (const [ref, hash] of Object.entries(info.branchTips)) {
    if (!ref.startsWith('refs/remotes/') || paired.has(ref)) continue;
    const name = ref.slice('refs/remotes/'.length);
    add(hash, { ref, text: name, remote: name });
  }
  return labels;
}

export function graphTagLabels(info?: RepositoryInfo) {
  const labels = new Map<string, string[]>();
  for (const [name, hash] of Object.entries(info?.tags ?? {})) {
    const group = labels.get(hash);
    if (group) group.push(name);
    else labels.set(hash, [name]);
  }
  return labels;
}

export function GraphRefs({ branches = [], tags = [], decorations, branchStates, stash }: {
  branches?: BranchLabel[]; tags?: string[]; decorations: string; branchStates: Map<string, BranchStatus>; stash?: StashEntry;
}) {
  if (!branches.length && !tags.length && !decorations && !stash) return null;
  const describe = (branch: BranchLabel) => {
    if (!branch.remote) return branch.text;
    return branch.ref.startsWith('refs/remotes/') ? 'Remote branch: ' + branch.remote
      : branch.text + ' tracks ' + branch.remote;
  };
  const tooltip = [...branches.map(branch => {
    const state = branchStates.get(branch.ref);
    return [describe(branch), state?.description, state?.missing].filter(Boolean).join(' · ');
  }), ...tags.map(name => 'Tag: ' + name), decorations].filter(Boolean).join('\n');
  return <span className="graph-refs" title={tooltip}>
    {stash && <span className="ref-label" title={stash.message}>{`stash@{${stash.index}}`}</span>}
    {branches.map(branch => {
      const state = branchStates.get(branch.ref);
      return <span key={branch.ref} className="ref-label">
        {state && <BranchStateIcon status={state} />}
        {branch.remote && <span className="remote-icon" role="img" aria-label={describe(branch)} title={describe(branch)}>☁︎</span>}
        <MissingUpstream message={state?.missing} />
        {branch.text}
      </span>;
    })}
    {tags.map(name => <span key={name} className="ref-label tag-label" title={'Tag: ' + name}><span aria-hidden="true">◇ </span>{name}</span>)}
    {decorations && <span className="ref-label">{decorations}</span>}
  </span>;
}
