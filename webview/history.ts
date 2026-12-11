import { useCallback, useEffect, useRef, useState } from 'react';
import type { HistoryOrder, HistoryPage } from '../src/types';
import { rpc } from './rpc';
import { historyPageRequest, mergeHistoryPage, type HistoryDirection } from './historyPages';

const pageSize = 150;
export const historyLimit = 10_000;

export function useHistory(root: string, target: string | undefined, order: HistoryOrder, revision: number, scope?: string[]) {
  const scopeKey = JSON.stringify(scope);
  const [view, setView] = useState<{
    root: string; target?: string; order: HistoryOrder; scopeKey?: string; page?: HistoryPage; loadingMore?: HistoryDirection; error?: string;
  }>();
  const request = useRef<(direction?: HistoryDirection) => void>(() => {});
  useEffect(() => {
    const scope: string[] | undefined = scopeKey === undefined ? undefined : JSON.parse(scopeKey);
    let active = true;
    let running = false;
    let refreshPending = false;
    let page: HistoryPage | undefined;
    async function load(direction?: HistoryDirection) {
      if (running) {
        if (!direction) refreshPending = true;
        return;
      }
      const count = page?.commits.length ?? 0;
      const range = direction && page && historyPageRequest(page, direction, pageSize, historyLimit);
      if (direction && !range) return;
      running = true;
      try {
        if (direction && page && range) {
          setView({ root, target, order, scopeKey, page, loadingMore: direction });
          const next = await rpc('history', { root, order, scope, ...range });
          const merged = mergeHistoryPage(page, next, direction);
          if (merged) {
            page = merged;
          } else {
            refreshPending = true;
          }
        } else if (page && target && page.commits.some(commit => commit.hash === target)) {
          // Preserve the amount of newer history already loaded when refs refresh.
          const position = await rpc('history', { root, target, order, scope, limit: 1 });
          const before = page.commits.findIndex(commit => commit.hash === target);
          page = await rpc('history', { root, order, scope, offset: Math.max(0, position.offset - before), limit: Math.max(pageSize, count) });
        } else {
          page = await rpc('history', { root, target, order, scope, limit: Math.max(pageSize, count) });
        }
        if (active) setView({ root, target, order, scopeKey, page });
      } catch (error) {
        if (active) setView({ root, target, order, scopeKey, page, error: error instanceof Error ? error.message : String(error) });
      } finally {
        running = false;
        if (active && refreshPending) {
          refreshPending = false;
          void load();
        }
      }
    }
    request.current = load;
    return () => { active = false; request.current = () => {}; };
  }, [root, target, order, scopeKey]);
  useEffect(() => { request.current(); }, [root, target, order, revision, scopeKey]);
  const loadMore = useCallback(() => request.current('older'), []);
  const loadNewer = useCallback(() => request.current('newer'), []);
  return { history: view?.root === root && view.target === target && view.order === order && view.scopeKey === scopeKey ? view : undefined, loadMore, loadNewer };
}
