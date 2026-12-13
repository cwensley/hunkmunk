import type { CommitSearchPage } from '../src/commitSearch';

export interface CommitSearchState {
  hashes: string[];
  index: number;
  hasMore: boolean;
  loading: boolean;
  error?: string;
}

export const emptyCommitSearch: CommitSearchState = { hashes: [], index: -1, hasMore: false, loading: false };

// Keep earlier matches available while requesting older matches on demand.
// Disposed sessions ignore replies from a replaced query or history scope.
export class CommitSearchSession {
  state = emptyCommitSearch;
  private active = true;
  constructor(private fetchPage: (offset: number) => Promise<CommitSearchPage>, private changed: (state: CommitSearchState) => void) {}

  private update(state: CommitSearchState) { this.state = state; this.changed(state); }

  async load() {
    if (!this.active || this.state.loading) return;
    const previous = this.state;
    this.update({ ...previous, loading: true, error: undefined });
    try {
      const page = await this.fetchPage(previous.hashes.length);
      if (!this.active) return;
      this.update({ hashes: [...previous.hashes, ...page.hashes],
        index: page.hashes.length ? previous.hashes.length : previous.index,
        hasMore: page.hasMore, loading: false });
    } catch (error) {
      if (this.active) this.update({ ...previous, loading: false, error: (error as Error).message });
    }
  }

  async move(direction: -1 | 1) {
    if (!this.active || this.state.loading) return;
    const index = this.state.index + direction;
    if (index >= 0 && index < this.state.hashes.length) this.update({ ...this.state, index });
    else if (direction === 1 && this.state.hasMore) await this.load();
  }

  dispose() { this.active = false; }
}
