import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryOrder } from '../src/types';
import { rpc } from './rpc';
import { CommitSearchSession, emptyCommitSearch, type CommitSearchState } from './commitSearchSession';

export function useCommitSearch(root: string, term: string, order: HistoryOrder, scope: string[] | undefined, revision: number) {
  const query = term.trim();
  const key = JSON.stringify([root, query, order, scope, revision]);
  const [state, setState] = useState<CommitSearchState & { key: string }>();
  const current = useRef<{ key: string; session: CommitSearchSession } | undefined>(undefined);

  useEffect(() => {
    const session = new CommitSearchSession(
      offset => rpc('findCommits', { root, term: query, order, scope, offset }),
      next => setState({ key, ...next }),
    );
    current.current = { key, session };
    setState({ key, ...emptyCommitSearch, loading: !!query });
    const timer = window.setTimeout(() => {
      if (query) void session.load();
    }, 200);
    return () => {
      session.dispose();
      window.clearTimeout(timer);
      // Empty searches cancel any Git walk still running for this repository.
      if (query) void rpc('findCommits', { root, term: '', order }).catch(() => {});
    };
  }, [key]);

  const view = state?.key === key ? state : { key, ...emptyCommitSearch, loading: !!query };
  const matches = useMemo(() => new Set(view.hashes), [view.hashes]);
  function move(direction: -1 | 1) {
    if (current.current?.key === key) void current.current.session.move(direction);
  }
  return { ...view, matches, activeHash: view.hashes[view.index], move, query };
}

export function SearchIcon() {
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="6.5" cy="6.5" r="4.5" /><path d="m10 10 4 4" />
  </svg>;
}

export function CommitSearchBar({ term, setTerm, search, close, inputRef }: {
  term: string; setTerm: (term: string) => void; search: ReturnType<typeof useCommitSearch>; close: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const status = search.error ? 'Search failed' : search.loading ? 'Searching…' : !search.query ? ''
    : !search.hashes.length ? 'No matches' : `${search.index + 1} of ${search.hashes.length}${search.hasMore ? '+' : ''}`;
  return <div className="commit-search" role="search" aria-label="Find in commit history">
    <SearchIcon />
    <input ref={inputRef} type="search" aria-label="Find commit" placeholder="SHA, author, email, or message"
      maxLength={4096} value={term} onChange={event => setTerm(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); search.move(event.shiftKey ? -1 : 1); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      }} />
    <span className="commit-search-count" role="status" aria-live="polite" title={search.error}>{status}</span>
    <button className="bulk" aria-label="Previous matching commit" title="Previous match (Shift+Enter)"
      disabled={search.loading || search.index <= 0} onClick={() => search.move(-1)}>↑</button>
    <button className="bulk" aria-label="Next matching commit" title="Next match (Enter)"
      disabled={search.loading || (!search.hasMore && search.index + 1 >= search.hashes.length)} onClick={() => search.move(1)}>↓</button>
    <button className="bulk" aria-label="Close commit search" title="Close search (Escape)" onClick={close}>×</button>
    {search.error && <span className="commit-search-error" role="alert">{search.error}</span>}
  </div>;
}
