import React, { useRef, useState } from 'react';
import type { Operation } from '../src/types';
import { preferences, remember } from './rpc';
import './composer.css';

export interface AmendSession {
  original?: { head: string; message: string };
  error?: string;
}

interface Props {
  root: string;
  head: string | null;
  stagedCount?: number;
  hasStagedEdits: boolean;
  amend: AmendSession | null;
  onAmendChange: (enabled: boolean) => void;
  conflicts: boolean;
  busy: boolean;
  onCommit: (op: Extract<Operation, { kind: 'commit' | 'amend' }>) => Promise<void>;
}

const emptyDraft = { summary: '', body: '' };

function saveDraft(root: string, draft: typeof emptyDraft) {
  const drafts = { ...preferences().drafts };
  if (draft.summary || draft.body) drafts[root] = draft;
  else delete drafts[root];
  remember({ drafts });
}

export function CommitComposer({ root, head, stagedCount, hasStagedEdits, conflicts, busy, amend, onAmendChange, onCommit }: Props) {
  const [newDraft, setNewDraft] = useState(() => preferences().drafts?.[root] ?? emptyDraft);
  const amending = !!amend;
  const original = amend?.original;
  const [amendEdits, setAmendEdits] = useState<typeof emptyDraft>();
  const [summary, ...lines] = (original?.message ?? '').replace(/\r\n/g, '\n').split('\n');
  const body = lines.join('\n').replace(/^\n/, '').replace(/\n$/, '');
  const draft = amending ? amendEdits ?? { summary, body } : newDraft;
  const messageChanged = draft.summary !== summary || draft.body !== body;
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const locked = busy || sending;
  const ready = !amending || !!original;
  const canCommit = !locked && !conflicts && ready && stagedCount !== undefined && (hasStagedEdits || (amending && messageChanged))
    && (!!draft.summary.trim() || (amending && !messageChanged));
  const hint = amending && !ready ? amend.error || 'Loading commit message…'
    : conflicts ? 'Resolve conflicts before committing.' : stagedCount
    ? stagedCount + (stagedCount === 1 ? ' staged file' : ' staged files')
    : amending ? 'Edit the message or stage a change.' : 'Stage a change to commit.';
  function toggleAmend(enabled: boolean) {
    onAmendChange(enabled);
    setAmendEdits(undefined);
  }
  function edit(next: typeof emptyDraft) {
    if (amending) setAmendEdits(next);
    else {
      setNewDraft(next);
      saveDraft(root, next);
    }
  }
  async function submit() {
    if (!canCommit || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try {
      const bodyText = amending ? draft.body : draft.body.trim();
      const message = [draft.summary.trim(), bodyText].filter(Boolean).join('\n\n');
      if (amending && original) {
        await onCommit({ kind: 'amend', head: original.head, message: messageChanged ? message : undefined });
        toggleAmend(false);
      } else {
        await onCommit({ kind: 'commit', message });
        setNewDraft(emptyDraft);
        saveDraft(root, emptyDraft);
      }
    } catch {
      // The repository view displays Git's error. Preserve the draft for retry.
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }
  return <form className="composer" aria-label={amending ? 'Amend last commit' : 'Commit staged changes'}
    onSubmit={event => { event.preventDefault(); void submit(); }}
    onKeyDown={event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    }}>
    <div className="composer-heading">
      <label htmlFor="commit-summary">Commit message</label>
      <label><input type="checkbox" checked={amending} disabled={locked || (!amending && !head)}
        onChange={event => toggleAmend(event.target.checked)}/>
        Amend last commit</label>
    </div>
    <input id="commit-summary" type="text" placeholder="Summary" readOnly={locked || !ready}
      value={draft.summary} onChange={event => edit({ ...draft, summary: event.target.value })}/>
    <textarea aria-label="Commit description" placeholder="Description (optional)" rows={2} readOnly={locked || !ready}
      value={draft.body} onChange={event => edit({ ...draft, body: event.target.value })}/>
    <div className="composer-actions"><small>{hint}</small>
      <button type="submit" disabled={!canCommit}>{amending ? 'Amend commit' : sending ? 'Committing…' : 'Commit staged changes'}</button>
    </div>
  </form>;
}
