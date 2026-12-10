import React, { useEffect, useRef, useState } from 'react';
import type { CommitMessageRequest, Operation } from '../src/types';
import { preferences, remember } from './rpc';
import './composer.css';

export interface AmendSession {
  original?: { head: string; message: string };
  error?: string;
}

interface Props {
  review?: CommitMessageRequest & { submit: (message: string, description: string) => Promise<void>; cancel: () => Promise<void> };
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

export function CommitComposer({ root, head, stagedCount, hasStagedEdits, conflicts, busy, amend, onAmendChange, onCommit, review }: Props) {
  const [newDraft, setNewDraft] = useState(() => preferences().drafts?.[root] ?? emptyDraft);
  const amending = !review && !!amend;
  const original = amend?.original;
  const [amendEdits, setAmendEdits] = useState<typeof emptyDraft>();
  const [summary, ...lines] = (original?.message ?? '').replace(/\r\n/g, '\n').split('\n');
  const body = lines.join('\n').replace(/^\n/, '').replace(/\n$/, '');
  const [reviewEdits, setReviewEdits] = useState<{ id: string; summary: string; body: string }>();
  const storedReview = review && preferences().reviewDrafts?.[root];
  const reviewDraft = review && reviewEdits?.id === review.id ? reviewEdits
    : storedReview && storedReview.generatedMessage === review?.generatedMessage ? storedReview : { summary: review?.generatedMessage ?? '', body: '' };
  const draft = review ? { summary: reviewDraft.summary, body: reviewDraft.body } : amending ? amendEdits ?? { summary, body } : newDraft;
  const messageChanged = draft.summary !== summary || draft.body !== body;
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const locked = sending || (review ? review.submitted : busy);
  const ready = !amending || !!original;
  const canCommit = !locked && (review ? review.paths.length > 0 : !conflicts && ready && stagedCount !== undefined && (hasStagedEdits || (amending && messageChanged))
    && (!!draft.summary.trim() || (amending && !messageChanged)));
  const hint = review ? `Only ${review.paths.length} prepared submodule ${review.paths.length === 1 ? 'reference' : 'references'} will be committed.`
    : amending && !ready ? amend!.error || 'Loading commit message…'
    : conflicts ? 'Resolve conflicts before committing.' : stagedCount
    ? stagedCount + (stagedCount === 1 ? ' staged file' : ' staged files')
    : amending ? 'Edit the message or stage a change.' : 'Stage a change to commit.';
  function toggleAmend(enabled: boolean) {
    onAmendChange(enabled);
    setAmendEdits(undefined);
  }
  function edit(next: typeof emptyDraft) {
    if (review) {
      setReviewEdits({ id: review.id, ...next });
      remember({ reviewDrafts: { ...preferences().reviewDrafts, [root]: { generatedMessage: review.generatedMessage, ...next } } });
    } else if (amending) setAmendEdits(next);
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
      if (review) {
        await review.submit(draft.summary, draft.body);
        return;
      }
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
  const summaryInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (review && !review.submitted) { summaryInput.current?.focus(); summaryInput.current?.select(); }
  }, [review?.id]);
  async function cancelReview() {
    if (!review || locked || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    try { await review.cancel(); }
    catch { /* The repository view displays the error. */ }
    finally { inFlight.current = false; setSending(false); }
  }
  return <form className="composer" aria-label={review ? 'Review submodule update commit' : amending ? 'Amend last commit' : 'Commit staged changes'}
    onSubmit={event => { event.preventDefault(); void submit(); }}
    onKeyDown={event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    }}>
    <div className="composer-heading">
      <label htmlFor="commit-summary">Commit message</label>
      {review ? <span title={review.paths.join('\n')}>Submodule updates</span> : <label><input type="checkbox" checked={amending} disabled={locked || (!amending && !head)}
        onChange={event => toggleAmend(event.target.checked)}/>
        Amend last commit</label>}
    </div>
    <input ref={summaryInput} id="commit-summary" type="text" placeholder={review?.generatedMessage ?? 'Summary'} readOnly={locked || !ready}
      value={draft.summary} onChange={event => edit({ ...draft, summary: event.target.value })}/>
    <textarea aria-label="Commit description" placeholder="Description (optional)" rows={2} readOnly={locked || !ready}
      value={draft.body} onChange={event => edit({ ...draft, body: event.target.value })}/>
    <div className="composer-actions"><small title={review?.paths.join('\n')}>{hint}</small>
      <div className="composer-buttons">
        {review && <button type="button" className="composer-cancel" disabled={locked} onClick={() => { void cancelReview(); }}>Cancel setup</button>}
        <button type="submit" disabled={!canCommit}>{review ? review.submitted || sending ? 'Continuing…' : 'Commit submodules and continue'
          : amending ? 'Amend commit' : sending ? 'Committing…' : 'Commit staged changes'}</button>
      </div>
    </div>
  </form>;
}
