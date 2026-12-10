import { StatusMessage } from './statusMessages';
import React, { useMemo, useState } from 'react';
import type { Change, DiffOptions, DiffPreview } from '../src/types';
import { ImageDiff } from './imageDiff';
const SubmoduleDiff = React.lazy(() => import('./submoduleDiff').then(module => ({ default: module.SubmoduleDiff })));

type Line = { text: string; kind: string; old?: number; next?: number; noNewline?: boolean };
function linesOf(patch: string) {
  let old = 0,
    next = 0,
    inHunk = false;
  const lines: Line[] = [];
  for (const text of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (header) {
      old = Number(header[1]);
      next = Number(header[2]);
      inHunk = true;
      lines.push({ text, kind: 'hunk' });
    } else if (text.startsWith('diff --git')) {
      inHunk = false;
    } else if (inHunk && text.startsWith('-')) {
      lines.push({ text, old: old++, kind: 'del' });
    } else if (inHunk && text.startsWith('+')) {
      lines.push({ text, next: next++, kind: 'add' });
    } else if (inHunk && text.startsWith(' ')) {
      lines.push({ text, old: old++, next: next++, kind: 'context' });
    } else if (text.startsWith('\\ No newline')) {
      if (lines.length) lines[lines.length - 1].noNewline = true;
      lines.push({ text, kind: 'meta' });
    } else if (text && !/^(index |--- |\+\+\+ )/.test(text)) {
      lines.push({ text, kind: 'meta' });
    }
  }
  return lines;
}

export function Diff({ root, revision, change, preview, error, options, setOptions, showInvisibles, setShowInvisibles }: {
  root?: string; revision?: number;
  change?: Change; preview?: DiffPreview; error?: string;
  options: DiffOptions; setOptions: (options: DiffOptions) => void;
  showInvisibles: boolean; setShowInvisibles: (show: boolean) => void;
}) {
  const patch = preview?.kind === 'text' ? preview.patch : undefined;
  const [limit, setLimit] = useState(500);
  const lines = useMemo(() => linesOf(patch ?? ''), [patch]);
  const title = change?.oldPath ? change.oldPath + ' → ' + change.path : change?.path;
  if (root && preview?.kind === 'submodule') return <React.Suspense fallback={<p className="empty">Loading submodule comparison…</p>}>
    <SubmoduleDiff root={root} range={preview.range} revision={revision}
      settings={{ options, setOptions, showInvisibles, setShowInvisibles }} /></React.Suspense>;
  return (
    <section className="diff">
      <div className="pane-title">
        <strong title={title}>{title || 'Diff'}</strong>
        {change && (
          <small>
            {
              { commit: 'Commit', staged: 'Staged', unstaged: 'Working tree', conflict: 'Conflict' }[
                change.group
              ]
            }
          </small>
        )}
      </div>
      {change && preview?.kind !== 'image' && <div className="diff-options" role="group" aria-label="Diff options">
        <button title="Decrease context lines" aria-label="Decrease context lines" disabled={options.wholeFile || options.contextLines === 0}
          onClick={() => setOptions({ ...options, contextLines: Math.max(0, options.contextLines - 3) })}>−</button>
        <span className="diff-context-count" title="Context lines" aria-label={`${options.contextLines} context lines`}>{options.contextLines}</span>
        <button title="Increase context lines" aria-label="Increase context lines" disabled={options.wholeFile || options.contextLines >= 2147483647}
          onClick={() => setOptions({ ...options, contextLines: Math.min(2147483647, options.contextLines + 3) })}>+</button>
        <button title="Show whole file" aria-label="Show whole file" aria-pressed={options.wholeFile}
          onClick={() => setOptions({ ...options, wholeFile: !options.wholeFile })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1.5h-6v13h9v-10zM9.5 1.5v3h3M5.5 7h5M5.5 9.5h5M5.5 12h5" /></svg>
        </button>
        <button title="Ignore whitespace" aria-label="Ignore whitespace" aria-pressed={options.ignoreWhitespace}
          onClick={() => setOptions({ ...options, ignoreWhitespace: !options.ignoreWhitespace })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6v4h10V6M2 14 14 2" /></svg>
        </button>
        <button title="Show invisible characters (spaces, tabs, and line endings)" aria-label="Show invisible characters" aria-pressed={showInvisibles}
          onClick={() => setShowInvisibles(!showInvisibles)}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 14V2H6a3 3 0 0 0 0 6h3M12 2v12M7 2h7" /></svg>
        </button>
      </div>}
      {error ? (
        <StatusMessage message={error} />
      ) : !change ? (
        <p className="empty">Select a file to see its changes.</p>
      ) : preview?.kind === 'image' ? (
        <ImageDiff preview={preview} />
      ) : patch === undefined ? (
        <p className="empty">Loading diff…</p>
      ) : !lines.length ? (
        <p className="empty">No text changes.</p>
      ) : (
        <div className="patch-scroll" tabIndex={0} aria-label="Unified diff">
          <div className="patch">
            {lines.slice(0, limit).map((line, i) => (
              <div className={'patch-line ' + line.kind} key={i}>
                <span className="number">{line.old}</span>
                <span className="number">{line.next}</span>
                <span className="patch-text">{showInvisibles && ['add', 'del', 'context'].includes(line.kind)
                  ? <>{line.text[0]}{line.text.slice(1).split(/([ \t\r])/).map((part, index) =>
                    part === ' ' || part === '\t' || part === '\r'
                      ? <span className={'invisible-character' + (part === '\t' ? ' invisible-tab' : '')} key={index}>{part === ' ' ? '·' : part === '\t' ? '\t' : '␍'}</span> : part)}{!line.noNewline && <span className="invisible-character">↵</span>}</>
                  : line.text}</span>
              </div>
            ))}
          </div>
          {lines.length > limit && <button onClick={() => setLimit((n) => n + 500)}>Show more lines</button>}
        </div>
      )}
    </section>
  );
}
