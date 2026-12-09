import React from 'react';
import type { ConflictChoice, RebaseAction, RebaseState, SnapshotPreview } from '../src/types';
import { useQuery } from './rpc';

export function RebaseControls({ state, conflicts, busy, act }: {
  state: RebaseState; conflicts?: number; busy: boolean; act: (action: RebaseAction) => void;
}) {
  return <section className="rebase-controls" aria-label="Rebase in progress">
    <div>
      <strong>Rebasing {state.branch} onto {state.onto.slice(0, 10)}</strong>
      <small>{[state.step && state.total && `Commit ${state.step} of ${state.total}`, state.commit.slice(0, 10),
        conflicts === undefined ? '' : conflicts ? `${conflicts} unresolved ${conflicts === 1 ? 'file' : 'files'}` : 'Ready to continue'].filter(Boolean).join(' · ')}</small>
    </div>
    <button className="bulk" disabled={busy || conflicts !== 0} onClick={() => act('continue')}>Continue rebase</button>
    <button className="bulk" disabled={busy} onClick={() => act('skip')}>Skip commit…</button>
    <button className="bulk" disabled={busy} onClick={() => act('abort')}>Abort rebase…</button>
  </section>;
}

export function ConflictPane({ root, path, revision, state, busy, resolve, open }: {
  root: string; path: string; revision: number; state?: RebaseState | null; busy: boolean;
  resolve: (choice: ConflictChoice, token: string) => void; open: () => void;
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
    {versions?.error ? <p role="alert">{versions.error}</p> : !data ? <p className="empty">Loading conflict…</p> : <>
      {state && <p className="conflict-help">Current is the version on the rebased branch so far. Incoming is from the commit being replayed.</p>}
      <div className="conflict-sides">
        {side('Current', 'current', data.current)}
        {side('Incoming', 'incoming', data.incoming)}
      </div>
      <div className="conflict-actions"><button className="bulk" disabled={busy} onClick={open}>Open file in editor</button>
        <button className="bulk" disabled={busy} onClick={() => resolve('edited', data.token)}>Stage edited file as resolved</button></div>
    </>}
  </section>;
}
