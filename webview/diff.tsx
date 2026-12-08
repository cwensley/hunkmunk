import React, { useMemo, useState } from 'react';
import type { Change } from '../src/types';

type Line = { text: string; kind: string; old?: number; next?: number };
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
    } else if (text && !/^(index |--- |\+\+\+ )/.test(text)) {
      lines.push({ text, kind: 'meta' });
    }
  }
  return lines;
}

export function Diff({ change, patch, error }: { change?: Change; patch?: string; error?: string }) {
  const [limit, setLimit] = useState(500);
  const lines = useMemo(() => linesOf(patch ?? ''), [patch]);
  const title = change?.oldPath ? change.oldPath + ' → ' + change.path : change?.path;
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
      {error ? (
        <p role="alert">{error}</p>
      ) : !change ? (
        <p className="empty">Select a file to see its changes.</p>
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
                <span className="patch-text">{line.text}</span>
              </div>
            ))}
          </div>
          {lines.length > limit && <button onClick={() => setLimit((n) => n + 500)}>Show more lines</button>}
        </div>
      )}
    </section>
  );
}
