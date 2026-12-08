import { useCallback, useEffect, useRef, useState } from 'react';
import type { HistoryOrder, HistoryPage } from '../src/types';
import { rpc } from './rpc';

const pageSize = 150;
export const historyLimit = 10_000;

export function useHistory(root: string, target: string | undefined, order: HistoryOrder, revision: number) {
  const [view, setView] = useState<{
    root: string; target?: string; order: HistoryOrder; page?: HistoryPage; loadingMore?: boolean; error?: string;
  }>();
  const request = useRef<(append: boolean) => void>(() => {});
  useEffect(() => {
    let active = true;
    let running = false;
    let refreshPending = false;
    let page: HistoryPage | undefined;
    async function load(append: boolean) {
      if (running) {
        if (!append) refreshPending = true;
        return;
      }
      const count = page?.commits.length ?? 0;
      if (append && (!page?.hasMore || count >= historyLimit)) return;
      running = true;
      try {
        if (append && page) {
          setView({ root, target, order, page, loadingMore: true });
          // Overlap one commit so a moved ref cannot silently shift the page boundary.
          const next = await rpc('history', { root, order, offset: page.offset + count - 1,
            limit: 1 + Math.min(pageSize, historyLimit - count) });
          if (next.commits[0]?.hash === page.commits[count - 1].hash) {
            page = { ...page, commits: page.commits.concat(next.commits.slice(1)), hasMore: next.hasMore };
          } else {
            refreshPending = true;
          }
        } else {
          page = await rpc('history', { root, target, order, limit: Math.max(pageSize, count) });
        }
        if (active) setView({ root, target, order, page });
      } catch (error) {
        if (active) setView({ root, target, order, page, error: error instanceof Error ? error.message : String(error) });
      } finally {
        running = false;
        if (active && refreshPending) {
          refreshPending = false;
          void load(false);
        }
      }
    }
    request.current = load;
    return () => { active = false; request.current = () => {}; };
  }, [root, target, order]);
  useEffect(() => { request.current(false); }, [root, target, order, revision]);
  const loadMore = useCallback(() => request.current(true), []);
  return { history: view?.root === root && view.target === target && view.order === order ? view : undefined, loadMore };
}
