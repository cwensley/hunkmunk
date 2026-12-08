export interface Commit {
  hash: string;
  parents: string[];
  refs: string;
  author: string;
  date: string;
  subject: string;
}

export type HistoryOrder = 'date' | 'topological';

export interface HistoryPage {
  offset: number;
  commits: Commit[];
  hasMore: boolean;
}

export interface Change {
  path: string;
  oldPath?: string;
  status: string;
  group: 'commit' | 'staged' | 'unstaged' | 'conflict';
}

export interface RepositoryInfo {
  head: string | null;
  branch: string | null;
  upstream: string | null;
  branchTips: Record<string, string>;
  localBranches: string[];
  localUpstreams: Record<string, string>;
  remoteBranches: { remote: string; branch: string }[];
  remotes: string[];
}

export type Operation =
  | { kind: 'fetchAll' }
  | { kind: 'fetch'; remote: string }
  | { kind: 'pull'; branch?: string }
  | { kind: 'push'; branch?: string; remote?: string }
  | { kind: 'checkout'; branch: string; remote?: string }
  | { kind: 'amend'; head: string; message?: string }
  | { kind: 'commit'; message: string };

export interface SidebarLayout {
  expanded: string[];
  pinnedBranches: string[];
  width: number; // Percentage of the editor width in the side-by-side layout.
}

export type SidebarChange = Pick<SidebarLayout, 'expanded'> | Pick<SidebarLayout, 'pinnedBranches'> | Pick<SidebarLayout, 'width'>;
