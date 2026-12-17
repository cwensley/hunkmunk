export interface Commit {
  hash: string;
  parents: string[];
  historyKind?: 'stash' | 'stashSnapshot';
  refs: string;
  author: string;
  date: string;
  subject: string;
}

export type HistoryOrder = 'date' | 'topological';

export interface CommitDetails {
  author: string;
  authored: string;
  committer: string;
  committed: string;
  message: string;
}

export interface SnapshotEntry {
  sourceHash?: string;
  name: string;
  kind: 'folder' | 'file' | 'symlink' | 'submodule';
  oid: string;
}
export type SnapshotPreview = { text: string } | { notice: string };

export interface Submodule {
  path: string;
  initialized: boolean;
}

export interface StashEntry {
  index: number;
  oid: string;
  message: string;
}
export type StashAction = 'apply' | 'pop' | 'rename' | 'delete';

export interface DiffOptions {
  contextLines: number;
  wholeFile: boolean;
  ignoreWhitespace: boolean;
}

export interface CommitMessageRequest {
  id: string;
  generatedMessage: string;
  paths: string[];
  submitted: boolean;
}

export interface Worktree {
  path: string;
  name: string;
  revision: string;
  detachedHead?: string;
  main: boolean;
  locked: boolean;
  current: boolean;
  prunable: boolean;
}

export interface HistoryPage {
  offset: number;
  commits: Commit[];
  hasMore: boolean;
}

export interface Change {
  path: string;
  untrackedDirectory?: true;
  oldPath?: string;
  status: string;
  group: 'commit' | 'staged' | 'unstaged' | 'conflict';
}

export type ImageVersion = { dataUrl: string; bytes: number } | { notice: string };
export interface SubmoduleRange {
  parent?: SubmoduleRange;
  path: string;
  oldPath?: string;
  before?: string;
  after?: string;
  beforeRevision?: string;
  afterRevision?: string;
  conflict?: boolean;
  working?: boolean;
}
export interface SubmoduleCommit {
  hash: string;
  subject: string;
  author: string;
  date: string;
  refs: string;
}
export interface ComparisonSelection {
  revisions: string[];
  focus?: string;
  local?: boolean;
}
export interface SubmoduleComparison {
  range: SubmoduleRange;
  initialized: boolean;
  notice?: string;
  missing?: string[];
  before?: SubmoduleCommit;
  after?: SubmoduleCommit;
  ancestor?: SubmoduleCommit;
  resolution?: SubmoduleCommit;
  relationship?: 'same' | 'ahead' | 'behind' | 'diverged' | 'unrelated' | 'added' | 'removed';
  added: number;
  removed: number;
  commits: (SubmoduleCommit & { side: 'added' | 'removed' })[];
  hasMore: boolean;
  files: Change[];
  workingChanges: Change[];
}
export type DiffPreview = { kind: 'submodule'; range: SubmoduleRange } | { kind: 'text'; patch: string } | {
  kind: 'image'; before: ImageVersion | null; after: ImageVersion | null;
};

export interface RemoteWebsite {
  url: string;
  provider: 'GitHub' | 'GitLab' | 'Bitbucket' | 'Azure Repos';
}

export interface DirectUpstream {
  remote: string;
  remoteRef: string;
  pushRemote?: string;
}

export interface RepositoryInfo {
  head: string | null;
  branch: string | null;
  upstream: string | null;
  branchTips: Record<string, string>;
  tags: Record<string, string>; // Tag name to peeled commit; excludes tags pointing to trees or blobs.
  tagDates?: Record<string, number>; // Tagger date for annotated tags, commit date for lightweight tags.
  localBranches: string[];
  localUpstreams: Record<string, string>; // Local branch name to fully qualified upstream ref.
  directUpstreams?: Record<string, DirectUpstream>; // Configured upstreams without local tracking refs (e.g. gh pr checkout).
  remoteBranches: { remote: string; branch: string }[];
  remotes: string[];
}

export interface LocalBranchStatus {
  tip: string;
  upstream: string;
  upstreamTip?: string;
  counts?: { ahead: number; behind: number };
  sync?: 'fastForward' | 'push';
  upstreamState: 'none' | 'missing' | 'contains' | 'unmerged' | 'unknown';
  mergedIntoHead: boolean;
  mergedIntoRemoteDefault?: string; // Remote-tracking branch that contains this tip, e.g. origin/main.
  isDefaultBranch: boolean;
  checkedOut: boolean;
}

export interface RemoteBranchActions {
  supportsPullRequests?: boolean;
  pullRequestReason?: string;
  defaultRef?: string;
  defaultTip?: string;
  mergedTips: string[];
}

export type BatchBranchAction = 'fastForward' | 'push' | 'delete';
export interface SelectedBranch {
  name: string;
  tip: string;
  upstream: string;
}

export function unmergedDeleteTarget(state: LocalBranchStatus): string | undefined {
  if (state.upstreamState === 'unmerged') return state.upstream.replace(/^refs\/(heads|remotes)\//, '');
  if (!state.mergedIntoHead && (state.upstreamState === 'none' || state.upstreamState === 'missing')) return 'the current checkout';
}

export type Operation =
  | { kind: 'fetchAll' }
  | { kind: 'fetch'; remote: string }
  | { kind: 'pull'; branch?: string }
  | { kind: 'push'; branch?: string; remote?: string; force?: boolean }
  | { kind: 'checkout'; branch: string; remote?: string; pull?: boolean }
  | { kind: 'amend'; head: string; message?: string }
  | { kind: 'commit'; message: string };

export const branchOrders = {
  alphabetical: 'Alphabetical (A–Z)',
  reverse: 'Reverse alphabetical (Z–A)',
  recent: 'Recently used',
  commit: 'Latest commit',
};
export type BranchOrder = keyof typeof branchOrders;

export interface RepositoryLayout {
  unstagedHeight: number; // Percentage of the Local Changes file-list height.
  branchOrder: BranchOrder;
  expanded: string[];
  pinnedBranches: string[];
  width: number; // Percentage of the editor width in the side-by-side layout.
}

export type LayoutChange = { [K in keyof RepositoryLayout]: Pick<RepositoryLayout, K> }[keyof RepositoryLayout];

export interface RebaseState {
  branch: string;
  onto: string;
  commit: string;
  step: string;
  total: string;
  token: string;
}
export type RebaseAction = 'continue' | 'skip' | 'abort';
export type IntegrationState =
  | (RebaseState & { kind: 'rebase' })
  | { kind: 'merge'; branch: string; targets: string[]; token: string }
  | { kind: 'cherry-pick'; branch: string; commit: string; remaining: number; token: string };
export type IntegrationResult = { paused: boolean; conflicts: boolean };
/** `stopped` is the commit left with conflicts by `--no-commit`; `unapplied` were never applied. */
export type CherryPickResult = IntegrationResult & { noCommit: boolean; stopped?: string; unapplied?: string[] };
export type ConflictChoice = 'current' | 'incoming' | 'edited';
export interface ConflictVersions {
  comparison?: SubmoduleRange;
  working?: { text: string; token: string };
  submodule?: boolean;
  token: string;
  current: SnapshotPreview | null;
  incoming: SnapshotPreview | null;
}
