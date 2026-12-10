import React, { useEffect, useRef, useState } from 'react';
import { chooseMergeSides, hasConflictMarkers, parseMergeText, type MergePart } from '../src/mergeText';
import { createMergeScrollSync } from './mergeScroll';
import './mergeEditor.css';

type Draft = { part: MergePart; text: string; left: boolean; right: boolean };
type Snapshot = { working: { text: string; token: string }; token: string };
// Keep unsaved edits when moving between files in the same window.
const pendingDrafts = new Map<string, { snapshot: Snapshot; parts: Draft[] | null }>();
function drafts(text: string): Draft[] | null {
  return parseMergeText(text)?.map(part => ({ part, text: part.text, left: false, right: false })) ?? null;
}
const lineCount = (text: string) => text.split('\n').length;

export function MergeEditor({ id, working, token, busy, save }: {
  id: string;
  working: { text: string; token: string }; token: string; busy: boolean;
  save: (text: string, token: string, workingToken: string) => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState(() => pendingDrafts.get(id)?.snapshot ?? { working, token });
  const [parts, setParts] = useState(() => pendingDrafts.get(id)?.parts ?? drafts(working.text));
  const [active, setActive] = useState(0);
  const [failure, setFailure] = useState('');
  const panes = useRef<(HTMLDivElement | null)[]>([]);
  const syncScroll = useRef(createMergeScrollSync());
  const blocks = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    if (parts && parts.map(part => part.text).join('') !== snapshot.working.text) pendingDrafts.set(id, { snapshot, parts });
    else pendingDrafts.delete(id);
  }, [id, snapshot, parts]);
  const changed = working.token !== snapshot.working.token || token !== snapshot.token;
  const conflicts = parts?.flatMap((part, index) => part.part.kind === 'conflict' ? [index] : []) ?? [];
  const unresolved = parts?.filter(draft => draft.part.kind === 'conflict' &&
    ((!draft.left && !draft.right && draft.text === draft.part.text) || hasConflictMarkers(draft.text))).length ?? 0;
  function sync(source: HTMLDivElement) {
    syncScroll.current(source, panes.current);
  }
  function navigate(next: number) {
    const selected = Math.max(0, Math.min(conflicts.length - 1, next));
    setActive(selected);
    const block = blocks.current[conflicts[selected]];
    const pane = panes.current[1];
    if (block && pane) {
      pane.scrollTop += block.getBoundingClientRect().top - pane.getBoundingClientRect().top;
      sync(pane);
    }
  }
  function edit(index: number, text: string) {
    // Browser textareas normalize CRLF; keep the file's line endings on edit.
    const value = snapshot.working.text.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;
    setParts(current => current?.map((draft, i) => i === index ? { ...draft, text: value, left: false, right: false } : draft) ?? null);
  }
  function choose(index: number, side: 'left' | 'right') {
    setParts(current => current?.map((draft, i) => {
      if (i !== index || draft.part.kind !== 'conflict') return draft;
      const selected = { left: draft.left, right: draft.right, [side]: !draft[side] };
      return { ...draft, ...selected, text: chooseMergeSides(draft.part, selected.left, selected.right) };
    }) ?? null);
    setActive(conflicts.indexOf(index));
  }
  function reload() {
    setSnapshot({ working, token }); setParts(drafts(working.text)); setActive(0); setFailure('');
  }
  if (!parts) return <div className="conflict-help">The conflict markers are incomplete or nested. Resolve this file in your editor, then reload it to save and stage.
    {changed && <button className="bulk" disabled={busy} onClick={reload}>Reload file</button>}</div>;
  return <div className="merge-editor">
    <div className="merge-toolbar" role="toolbar" aria-label="Conflict navigation">
      <button className="bulk" title="Previous conflict (Alt+Up)" aria-label="Previous conflict" disabled={!conflicts.length || active === 0}
        onClick={() => navigate(active - 1)}>↑</button>
      <span aria-live="polite">{conflicts.length ? `Conflict ${active + 1} of ${conflicts.length} · ${unresolved} unresolved` : 'No conflict markers remain'}</span>
      <button className="bulk" title="Next conflict (Alt+Down)" aria-label="Next conflict" disabled={!conflicts.length || active === conflicts.length - 1}
        onClick={() => navigate(active + 1)}>↓</button>
      <button className="bulk merge-save" disabled={busy || changed || unresolved > 0 || parts.some(part => hasConflictMarkers(part.text))}
        onClick={() => {
          setFailure('');
          void save(parts.map(part => part.text).join(''), snapshot.token, snapshot.working.token).then(() => pendingDrafts.delete(id))
            .catch(error => setFailure(error instanceof Error ? error.message : String(error)));
        }}>Save and stage resolution</button>
    </div>
    <p className="conflict-help">Choose left, right, or both for each conflict. Both keeps left then right. Edit the merged result as needed, then save and stage. Uncontested changes are already combined in all three panes.</p>
    {changed && <div className="merge-warning" role="alert">The file changed on disk. Your draft is kept here; copy any edits you need before reloading.
      <button className="bulk" disabled={busy} onClick={reload}>Reload file</button></div>}
    {failure && <p className="merge-warning" role="alert">{failure}</p>}
    <div className="merge-columns" onKeyDown={event => {
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault(); navigate(active + (event.key === 'ArrowUp' ? -1 : 1));
      }
    }}>
      {(['left', 'merged', 'right'] as const).map((side, column) => <section className="merge-column" key={side}
        aria-label={side === 'left' ? 'Current (left)' : side === 'right' ? 'Incoming (right)' : 'Merged result'}>
        <div className="pane-title"><strong>{side === 'left' ? 'Current (left)' : side === 'right' ? 'Incoming (right)' : 'Merged result'}</strong></div>
        <div className="merge-scroll" tabIndex={0} ref={element => { panes.current[column] = element; }} onScroll={event => sync(event.currentTarget)}>
          {parts.map((draft, index) => {
            const conflict = draft.part.kind === 'conflict' ? draft.part : undefined;
            const number = conflicts.indexOf(index);
            const lines = Math.max(lineCount(draft.text), lineCount(conflict?.left ?? draft.part.text), lineCount(conflict?.right ?? draft.part.text));
            const text = side === 'merged' ? draft.text : conflict ? conflict[side] : draft.part.text;
            return <div key={index} className={'merge-block' + (conflict ? ' is-conflict' : '') + (conflict && number === active ? ' is-active' : '')}
              ref={element => { if (side === 'merged') blocks.current[index] = element; }} onFocus={() => { if (conflict) setActive(number); }}>
              {conflict && <div className="merge-block-title">
                <span>Conflict {number + 1}</span>
                {side !== 'merged' ? <button className="bulk" aria-pressed={draft[side]} disabled={busy || changed}
                  aria-label={`Use ${side} for conflict ${number + 1}`} onClick={() => choose(index, side)}>Use {side}</button>
                  : <button className="bulk" disabled={busy || changed} title="Restore this conflict’s markers"
                    onClick={() => { edit(index, draft.part.text); setActive(number); }}>Reset</button>}
              </div>}
              {side === 'merged' ? <textarea aria-label={conflict ? `Merged conflict ${number + 1}` : `Merged context ${index + 1}`}
                spellCheck={false} wrap="off" readOnly={busy || changed} value={draft.text} style={{ height: lines * 20 + 8 }}
                onChange={event => edit(index, event.target.value)} onScroll={event => {
                  // Textareas grow vertically with their content; keep their horizontal scroll local.
                  event.stopPropagation();
                }} /> : <pre style={{ height: lines * 20 + 8 }}>{text || '\u200b'}</pre>}
            </div>;
          })}
        </div>
      </section>)}
    </div>
  </div>;
}
