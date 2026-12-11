import type { Commit, HistoryPage } from '../src/types';

export type HistoryDirection = 'older' | 'newer';

export function graphKeyIndex(count: number, current: number, key: string, height: number) {
  if (!count) return;
  const page = Math.max(1, Math.floor(height / 30) - 1);
  const next = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: count - 1, PageDown: current + page, PageUp: current - page }[key];
  return next === undefined ? undefined : Math.max(0, Math.min(count - 1, next));
}

export function graphScrollForRow(index: number, top: number, height: number) {
  const rowTop = index * 30;
  return Math.max(0, rowTop < top ? rowTop : rowTop + 30 > top + height ? rowTop + 30 - height : top);
}

export function historyPageRequest(page: HistoryPage, direction: HistoryDirection, size: number, capacity: number) {
  const amount = Math.min(size, capacity - page.commits.length);
  if (amount <= 0 || !page.commits.length) return;
  if (direction === 'newer') {
    if (!page.offset) return;
    const offset = Math.max(0, page.offset - amount);
    return { offset, limit: page.offset - offset + 1 };
  }
  if (page.hasMore) return { offset: page.offset + page.commits.length - 1, limit: amount + 1 };
}

// Both directions overlap one commit, so shifted refs trigger a refresh rather
// than leaving a gap or duplicate at the boundary.
export function mergeHistoryPage(page: HistoryPage, next: HistoryPage, direction: HistoryDirection): HistoryPage | undefined {
  if (direction === 'newer') {
    if (next.offset + next.commits.length - 1 !== page.offset || next.commits.at(-1)?.hash !== page.commits[0]?.hash) return;
    return { offset: next.offset, commits: next.commits.slice(0, -1).concat(page.commits), hasMore: page.hasMore };
  }
  if (next.offset !== page.offset + page.commits.length - 1 || next.commits[0]?.hash !== page.commits.at(-1)?.hash) return;
  return { ...page, commits: page.commits.concat(next.commits.slice(1)), hasMore: next.hasMore };
}

export function historyScrollTop(previous: Commit[], next: Commit[], top: number) {
  const index = Math.floor(top / 30);
  const anchor = previous[index];
  const nextIndex = anchor ? next.findIndex(commit => commit.hash === anchor.hash) : -1;
  return nextIndex < 0 ? top : Math.max(0, top + (nextIndex - index) * 30);
}
