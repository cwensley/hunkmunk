import { StatusMessage } from './statusMessages';
import React from 'react';
import type { ConflictChoice, RebaseAction, IntegrationState, SnapshotPreview } from '../src/types';
import { useQuery } from './rpc';
import { MergeEditor } from './mergeEditor';
import { SubmoduleDiff } from './submoduleDiff';

export function IntegrationControls({ state, conflicts, busy, act }: {
  state: IntegrationState; conflicts?: number; busy: boolean; act: (action: RebaseAction) => void;
}) {
  const rebase = state.kind === 'rebase';
  const pick = state.kind === 'cherry-pick';
  const operation = rebase ? 'rebase' : pick ? 'cherry-pick' : 'merge';
  const progress = rebase ? state.step && state.total && `Commit ${state.step} of ${state.total}`
    : pick && state.remaining ? `${state.remaining} more ${state.remaining === 1 ? 'commit' : 'commits'}` : '';
  return <section className="rebase-controls" aria-label={rebase ? 'Rebase in progress' : pick ? 'Cherry-pick in progress' : 'Merge in progress'}>
    <div>
      <strong>{rebase ? `Rebasing ${state.branch} onto ${state.onto.slice(0, 10)}`
        : pick ? `Cherry-picking ${state.commit.slice(0, 10)} onto ${state.branch}`
        : `Merging ${state.targets.map(hash => hash.slice(0, 10)).join(', ')} into ${state.branch}`}</strong>
      <small>{[progress, rebase && state.commit.slice(0, 10),
        conflicts === undefined ? '' : conflicts ? `${conflicts} unresolved ${conflicts === 1 ? 'file' : 'files'}` : 'Ready to continue'].filter(Boolean).join(' · ')}</small>
    </div>
    <button className="bulk" disabled={busy || conflicts !== 0} onClick={() => act('continue')}>{state.kind === 'merge' ? 'Complete merge' : 'Continue ' + operation}</button>
    {state.kind !== 'merge' && <button className="bulk" disabled={busy} onClick={() => act('skip')}>Skip commit…</button>}
    <button className="bulk" disabled={busy} onClick={() => act('abort')}>Abort {operation}…</button>
  </section>;
}

export function ConflictPane({ root, path, revision, state, busy, resolve, save, open, openSubmodule }: {
  root: string; path: string; revision: number; state?: IntegrationState | null; busy: boolean;
  resolve: (choice: ConflictChoice, token: string) => void; open: () => void;
  openSubmodule: () => void;
  save: (text: string, token: string, workingToken: string) => Promise<void>;
}) {
  const versions = useQuery('conflictVersions', { root, path }, revision);
  const data = versions?.value;
  function side(label: string, choice: 'current' | 'incoming', version: SnapshotPreview | null) {
    return <section className="conflict-side" aria-label={label}>
      <div className="pane-title"><strong>{label}</strong>
        <button className="bulk" disabled={busy} onClick={() => data && resolve(choice, data.token)}>
          {choice === 'current' ? 'Keep current' : 'Accept incoming'}{version ? '' : ' deletion'}
        </button>
      </div>
      {version && 'text' in version ? <pre>{version.text || '(empty file)'}</pre> : <p>{version?.notice || 'File deleted on this side.'}</p>}
    </section>;
  }
  return <section className="diff conflict-pane" aria-label="Resolve file conflict">
    <div className="pane-title"><strong title={path}>{path}</strong><small>Conflict</small></div>
    {versions?.error ? <StatusMessage message={versions.error} /> : !data ? <p className="empty">Loading conflict…</p> : <>
      {state && <p className="conflict-help">{state.kind === 'merge'
        ? `Current is the version on ${state.branch}. Incoming is from the commit being merged.`
        : state.kind === 'cherry-pick' ? `Current is the version on ${state.branch}. Incoming is from the commit being cherry-picked.`
        : 'Current is the version on the rebased branch so far. Incoming is from the commit being replayed.'}</p>}
      {data.comparison ? <SubmoduleDiff key={data.token} root={root} range={data.comparison} revision={revision} />
        : data.working ? <MergeEditor id={JSON.stringify([root, path])} working={data.working} token={data.token} busy={busy} save={save} /> : <div className="conflict-sides">
        {side('Current', 'current', data.current)}
        {side('Incoming', 'incoming', data.incoming)}
      </div>}
      {data.submodule && <p className="conflict-help">Merge the required branches inside the submodule, then use its merged commit to resolve this parent conflict.</p>}
      <div className="conflict-actions"><button className="bulk" disabled={busy} onClick={data.submodule ? openSubmodule : open}>
        {data.submodule ? 'Open submodule' : 'Open file in editor'}</button>
        {!data.working && <button className="bulk" disabled={busy} onClick={() => resolve('edited', data.token)}>
          {data.submodule ? 'Use submodule’s current commit' : 'Stage edited file as resolved'}</button>}
        {(data.working || data.comparison) && <><button className="bulk" disabled={busy} onClick={() => resolve('current', data.token)}>{data.submodule ? 'Keep current commit' : 'Keep entire current file'}</button>
          <button className="bulk" disabled={busy} onClick={() => resolve('incoming', data.token)}>{data.submodule ? 'Accept incoming commit' : 'Accept entire incoming file'}</button></>}
      </div>
    </>}
  </section>;
}
