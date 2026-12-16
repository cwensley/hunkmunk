import { StatusMessage } from './statusMessages';
import React, { useState } from 'react';
import type { Commit, DiffOptions, SnapshotEntry, Submodule } from '../src/types';
import { Diff } from './diff';
import { rpc, useQuery } from './rpc';
import { listShortcut } from './fileSelection';
import type { Menus } from './menu';
import { submoduleActions, type OpenSubmodule } from './submoduleActions';

const tabs = ['Changes', 'Commit', 'File Tree'] as const;
export type InspectorTab = typeof tabs[number];
export const tabId = (tab: InspectorTab) => 'commit-tab-' + tabs.indexOf(tab);

export function InspectorTabs({ active, select }: { active: InspectorTab; select: (tab: InspectorTab) => void }) {
  return <div className="inspector-tabs" role="tablist" aria-label="Selected commit">
    {tabs.map((tab, i) => <button key={tab} id={tabId(tab)} role="tab" aria-selected={active === tab}
      aria-controls="commit-panel" tabIndex={active === tab ? 0 : -1} onClick={() => select(tab)}
      onKeyDown={event => {
        const next = { ArrowLeft: (i + tabs.length - 1) % tabs.length, ArrowRight: (i + 1) % tabs.length,
          Home: 0, End: tabs.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        select(tabs[next]);
        document.getElementById(tabId(tabs[next]))?.focus();
      }}>{tab}</button>)}
  </div>;
}

export function CommitMetadata({ root, commit, reveal, copy }: {
  root: string; commit: Commit; reveal: (hash: string) => void; copy: (text: string) => void;
}) {
  const response = useQuery('commitDetails', { root, hash: commit.hash }, 0);
  if (response?.error) return <StatusMessage message={response.error} />;
  const data = response?.value;
  if (!data) return <p className="empty">Loading commit details…</p>;
  return <article className="commit-metadata">
    <dl>
      <dt>Commit SHA</dt><dd><code>{commit.hash}</code> <button onClick={() => copy(commit.hash)}>Copy SHA</button></dd>
      <dt>Author</dt><dd>{data.author} · <time dateTime={data.authored}>{data.authored}</time></dd>
      <dt>Committer</dt><dd>{data.committer} · <time dateTime={data.committed}>{data.committed}</time></dd>
      <dt>Parents</dt><dd>{commit.parents.length ? commit.parents.map(parent =>
        <button key={parent} onClick={() => reveal(parent)} title={'Show parent ' + parent}>{parent}</button>) : 'Root commit'}</dd>
    </dl>
    <pre className="commit-message">{data.message || '(Empty commit message)'}</pre>
  </article>;
}

type Selection = { path: string; entry: SnapshotEntry };
type SubmoduleProps = { submodules?: Submodule[]; openSubmodule: OpenSubmodule; openFile: (path: string) => void };
type DirectoryProps = SubmoduleProps & { menus: Menus; root: string; hash: string; untrackedParent?: string; path: string; all: boolean; selected?: string; select: (file: Selection) => void };

function SnapshotDirectory(props: DirectoryProps) {
  const { root, hash, path, all, selected, select } = props;
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const listing = useQuery('snapshotEntries', { root, hash, path, untrackedParent: props.untrackedParent }, 0);
  if (listing?.error) return <StatusMessage message={listing.error} />;
  if (!listing?.value) return <p className="empty">Loading folder…</p>;
  if (!listing.value.length) return <p className="empty">Empty folder</p>;
  return <>{listing.value.map(entry => {
    const child = path ? path + '/' + entry.name : entry.name;
    if (entry.kind === 'folder') {
      return <details className="file-folder" key={child} open={open.has(child)}>
        <summary className={all ? 'selected' : undefined} title={child} onClick={event => {
          event.preventDefault();
          setOpen(previous => {
            const next = new Set(previous);
            if (next.has(child)) next.delete(child); else next.add(child);
            return next;
          });
        }}>{entry.name}</summary>
        {open.has(child) && <div className="file-children"><SnapshotDirectory {...props} path={child} /></div>}
      </details>;
    }
    return <div className={'file-row' + (all || selected === child ? ' selected' : '')} key={child}>
      <button className="file" title={child} aria-pressed={all || selected === child} onClick={() => select({ path: child, entry })}
        {...props.menus.bindings(child, [entry.kind === 'submodule' ? submoduleActions(
          props.submodules?.find(module => module.path === child) ?? { path: child, initialized: false }, props.openSubmodule)
          : [{ label: 'Open file', run: () => props.openFile(child) }]])}>
        {entry.name}{entry.kind === 'submodule' && <small>Submodule</small>}{entry.kind === 'symlink' && <small>Symlink</small>}
      </button>
    </div>;
  })}</>;
}

export function SnapshotBrowser({ root, hash, untrackedParent, width, divider, menus, copy, reportError, submodules, openSubmodule, openFile }: SubmoduleProps & {
  menus: Menus; copy: (text: string) => void; reportError: (message: string) => void;
  root: string; hash: string; untrackedParent?: string; width: number; divider: React.ReactNode;
}) {
  const [file, select] = useState<Selection>();
  const [all, selectAll] = useState(false);
  function copySelection() {
    if (all) void rpc('copySnapshotPaths', { root, hash, untrackedParent }).catch(error => reportError(error.message));
    else if (file) copy(file.path);
  }
  const result = useQuery('snapshotPreview', file && file.entry.kind !== 'submodule' ? { root, hash: file.entry.sourceHash ?? hash, path: file.path } : null, 0);
  return <>
    <div className="files" style={{ width: width + '%' }} tabIndex={0} role="group" aria-label="Commit file tree"
      onKeyDown={event => {
        if (listShortcut(event, 'a')) { event.preventDefault(); event.stopPropagation(); selectAll(true); }
        if (listShortcut(event, 'c') && (all || file)) { event.preventDefault(); event.stopPropagation(); copySelection(); }
      }} {...menus.bindings('File Tree', [[{ label: 'Select all files', run: () => selectAll(true) },
        ...(all ? [{ label: 'Copy file paths', run: copySelection }] : [])]])}>
      <SnapshotDirectory root={root} hash={hash} untrackedParent={untrackedParent} path="" all={all} selected={file?.path}
        menus={menus} submodules={submodules} openSubmodule={openSubmodule} openFile={openFile}
        select={entry => { selectAll(false); select(entry); }} />
    </div>
    {divider}
    <section className="diff">
      {file && <div className="pane-title"><strong title={file.path}>{file.path}</strong></div>}
      {!file ? <p className="empty">Select a file to see its contents at this commit.</p>
        : file.entry.kind === 'submodule' ? <SubmoduleSnapshot key={file.path} root={root} path={file.path} hash={file.entry.sourceHash ?? hash} />
        : result?.error ? <StatusMessage message={result.error} />
        : !result?.value ? <p className="empty">Loading file…</p>
        : 'notice' in result.value ? <p className="empty">{result.value.notice}</p>
        : result.value.text ? <pre className="snapshot-text" tabIndex={0}>{result.value.text}</pre>
        : <p className="empty">Empty file</p>}
    </section>
  </>;
}

function SubmoduleSnapshot({ root, path, hash }: { root: string; path: string; hash: string }) {
  const [options, setOptions] = useState<DiffOptions>({ contextLines: 3, wholeFile: false, ignoreWhitespace: false });
  const [showInvisibles, setShowInvisibles] = useState(false);
  const change = { path, status: 'M', group: 'commit' as const };
  const result = useQuery('diffPreview', { root, change, hash, options }, 0);
  return <Diff root={root} change={change} preview={result?.value} error={result?.error}
    options={options} setOptions={setOptions} showInvisibles={showInvisibles} setShowInvisibles={setShowInvisibles} />;
}
