import React, { useState } from 'react';
import type { Change, DiffOptions, SubmoduleCommit, SubmoduleComparison, SubmoduleRange } from '../src/types';
import { Diff } from './diff';
import { rpc, useQuery } from './rpc';
import './submoduleDiff.css';

type Settings = { options: DiffOptions; setOptions: (options: DiffOptions) => void; showInvisibles: boolean; setShowInvisibles: (show: boolean) => void };
const key = (change: Change) => change.group + ':' + change.path;

export function SubmoduleDiff({ root, range, revision = 0, settings }: {
  root: string; range: SubmoduleRange; revision?: number; settings?: Settings;
}) {
  const [refresh, setRefresh] = useState(0);
  const [failure, setFailure] = useState('');
  const [fetching, setFetching] = useState(false);
  const result = useQuery('submoduleComparison', { root, range }, revision + refresh);
  const open = (commit?: string) => { void rpc('openSubmoduleComparison', { root, range, commit }).catch(error => setFailure(error.message)); };
  return <section className="diff submodule-diff" aria-label="Submodule comparison">
    <div className="pane-title"><strong title={range.path}>{range.oldPath ? range.oldPath + ' → ' : ''}{range.path}</strong><small>Submodule</small></div>
    <div className="submodule-comparison">
      {result?.error ? <p role="alert">{result.error}</p> : !result?.value ? <p>Loading submodule comparison…</p> : <>
        <div className="submodule-heading">
          {result.value.notice ? <strong>Submodule comparison</strong> : <strong>{result.value.added} {result.value.added === 1 ? 'commit' : 'commits'} added · {result.value.removed} removed</strong>}
          <button className="bulk" disabled={!result.value.initialized} onClick={() => open()}>
            {range.working && range.before === range.after ? 'Open submodule' : 'Open comparison in submodule'}</button>
          {result.value.missing && result.value.initialized && <button className="bulk" disabled={fetching} onClick={() => {
            setFetching(true); setFailure('');
            void rpc('fetchSubmoduleComparison', { root, range }, 'Fetching submodule…')
              .then(() => setRefresh(value => value + 1)).catch(error => setFailure(error.message)).finally(() => setFetching(false));
          }}>{fetching ? 'Fetching…' : 'Fetch submodule'}</button>}
        </div>
        <SubmoduleSummary data={result.value} openCommit={open} />
        {result.value.notice && <p className="submodule-notice">{result.value.notice}</p>}
        {!result.value.notice && <ComparisonFiles key={JSON.stringify(range)} root={root} data={result.value} settings={settings} revision={revision + refresh} />}
      </>}
      {failure && <p role="alert">{failure}</p>}
    </div>
  </section>;
}

export function SubmoduleSummary({ data, openCommit }: { data: SubmoduleComparison; openCommit: (hash: string) => void }) {
  const { range } = data;
  function row(label: string, info?: SubmoduleCommit, oid?: string) {
    return <div className="submodule-commit-summary"><span>{label}</span><div>
      {info ? <><button className="submodule-subject" disabled={!data.initialized} onClick={() => openCommit(info.hash)}>{info.subject || '(No subject)'}</button>
        <small>{info.author} · <time dateTime={info.date}>{info.date.slice(0, 10)}</time>{info.refs && ' · ' + info.refs}</small></> : <span>{oid ? 'Commit unavailable locally' : '(Absent)'}</span>}
      {(info || oid) && <code title={info?.hash ?? oid}>{(info?.hash ?? oid)!.slice(0, 10)}</code>}
    </div></div>;
  }
  const labels = { same: 'No recorded commit change', ahead: range.conflict ? 'Incoming contains current' : 'Updated to a descendant commit',
    behind: range.conflict ? 'Current contains incoming' : 'Moved to an earlier commit', diverged: 'Histories diverged',
    unrelated: 'No common ancestor', added: 'Submodule added', removed: 'Submodule removed' };
  return <>
    {data.relationship && <p className="submodule-relationship">{labels[data.relationship]}</p>}
    <div className="submodule-endpoints">
      {row(range.conflict ? 'Current' : 'Before', data.before, range.before)}
      {row(range.conflict ? 'Incoming' : 'After', data.after, range.after)}
      {(range.conflict || data.relationship === 'diverged') && data.ancestor && row('Common ancestor', data.ancestor)}
      {data.resolution && row('Resolved in submodule', data.resolution)}
    </div>
    {!!data.commits.length && <details className="submodule-commits">
      <summary>Commits ({data.added + data.removed})</summary>
      <div>{data.commits.map(info => <div className="submodule-commit" key={info.hash}>
        <span className={'status status-' + (info.side === 'added' ? 'A' : 'D')} title={info.side === 'added' ? 'Reachable only from after/incoming' : 'Reachable only from before/current'}>{info.side === 'added' ? '+' : '−'}</span>
        <div><button className="submodule-subject" disabled={!data.initialized} onClick={() => openCommit(info.hash)}>{info.subject || '(No subject)'}</button>
          <small>{info.author} · {info.date.slice(0, 10)}{info.refs && ' · ' + info.refs}</small></div><code title={info.hash}>{info.hash.slice(0, 10)}</code>
      </div>)}</div>
      {data.hasMore && <p>Showing the first 100 commits. Open the comparison in the submodule to browse the full history.</p>}
    </details>}
  </>;
}

function ComparisonFiles({ root, data, settings, revision }: { root: string; data: SubmoduleComparison; settings?: Settings; revision: number }) {
  const [selection, setSelection] = useState('');
  const [options, setOptions] = useState<DiffOptions>({ contextLines: 3, wholeFile: false, ignoreWhitespace: false });
  const [showInvisibles, setShowInvisibles] = useState(false);
  const controls = settings ?? { options, setOptions, showInvisibles, setShowInvisibles };
  const changes = [...data.files, ...data.workingChanges];
  const file = changes.find(change => key(change) === selection) ?? changes[0];
  const response = useQuery('submoduleFileDiff', file ? { root, range: data.range, change: file, options: controls.options } : null, revision);
  function files(label: string, entries: Change[]) {
    if (!entries.length) return null;
    return <details open className="submodule-files"><summary>{label} ({entries.length})</summary>
      <div>{entries.map(change => <button className={'file' + (file && key(file) === key(change) ? ' selected' : '')} key={key(change)}
        aria-pressed={file && key(file) === key(change)} onClick={() => setSelection(key(change))}>
        <span className={'status status-' + change.status[0]}>{change.status}</span>
        <span>{change.oldPath ? change.oldPath + ' → ' : ''}{change.path}</span>
        {change.group !== 'commit' && <small>{change.group}</small>}
      </button>)}</div>
    </details>;
  }
  return <>
    {files('Files changed between recorded commits', data.files)}
    {files('Uncommitted changes inside submodule', data.workingChanges)}
    {!changes.length ? <p>No file changes between these commits.</p> : <div className="submodule-file-diff">
      <Diff key={file && key(file)} root={root} change={file} preview={response?.value} error={response?.error} revision={revision} {...controls} />
    </div>}
  </>;
}
