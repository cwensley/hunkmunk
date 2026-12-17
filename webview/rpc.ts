import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { QueryActivity } from './queryActivity';
import type { MergeResolutionResult } from '../src/resolveMerge';
import type { CommitMessageRequest, ComparisonSelection, RemoteBranchActions, RemoteWebsite, SubmoduleComparison, SubmoduleRange } from '../src/types';
import type { CherryPickResult, ConflictChoice, ConflictVersions, RebaseAction, IntegrationResult, IntegrationState } from '../src/types';
import type { BatchBranchAction, CommitDetails, SelectedBranch, SnapshotEntry, SnapshotPreview, StashAction, StashEntry } from '../src/types';
import type { DiffOptions, DiffPreview, Change, Commit, HistoryOrder, HistoryPage, LocalBranchStatus, Operation, RepositoryInfo, LayoutChange, RepositoryLayout, Submodule, Worktree } from '../src/types';

type Root = { root: string };
export type Methods = {
  integrationState: [Root, IntegrationState | null];
  prepareMergeResolution: [Root & { ref: string; tip: string }, MergeResolutionResult | null];
  pendingMergeSetup: [Root, { ref: string; path: string; branch: string } | null];
  dismissMergeSetup: [Root, void];
  pendingCommitMessage: [Root, CommitMessageRequest | null];
  respondCommitMessage: [Root & { id: string; message?: string; description?: string; cancel?: boolean }, void];
  startRebase: [Root & { branch: string; head: string; target: string; ref?: string }, IntegrationResult | null];
  resumeRebase: [Root & { action: RebaseAction; token: string }, IntegrationResult | null];
  resetBranch: [Root & { branch: string; head: string; target: string; ref?: string }, void | null];
  startMerge: [Root & { branch: string; head: string; target: string; ref?: string }, IntegrationResult | null];
  resumeMerge: [Root & { action: 'continue' | 'abort'; token: string }, IntegrationResult | null];
  cherryPick: [Root & { branch: string; head: string; commits: string[] }, CherryPickResult | null];
  resumeCherryPick: [Root & { action: RebaseAction; token: string }, IntegrationResult | null];
  conflictVersions: [Root & { path: string }, ConflictVersions];
  openConflictFile: [Root & { path: string }, void];
  openFile: [Root & { path: string; line?: number }, void];
  resolveConflict: [Root & { path: string; choice: ConflictChoice; token: string }, void];
  saveConflictResolution: [Root & { path: string; token: string; workingToken: string; text: string }, void];
  operationStatus: [Root, string];
  openOperationLog: [{}, void];
  maximizeEditor: [{}, void];
  layoutChanged: [{}, void];
  repos: [{}, { roots: string[]; preferred?: string; historyOrder: HistoryOrder }];
  worktrees: [Root, Worktree[]];
  stashes: [Root, StashEntry[]];
  createStash: [Root, void];
  editStash: [Root & { entry: StashEntry; action: StashAction }, void];
  createWorktree: [Root, void];
  openWorktree: [Root & { path: string }, void];
  deleteWorktree: [Root & { path: string }, void];
  submodules: [Root, Submodule[]];
  pendingComparison: [Root, ComparisonSelection | null];
  submoduleComparison: [Root & { range: SubmoduleRange }, SubmoduleComparison];
  submoduleFileDiff: [Root & { range: SubmoduleRange; change: Change; options?: DiffOptions }, DiffPreview];
  fetchSubmoduleComparison: [Root & { range: SubmoduleRange }, void];
  openSubmoduleComparison: [Root & { range: SubmoduleRange; commit?: string }, void];
  openSubmodule: [Root & { path: string; newWindow?: boolean }, void];
  setHistoryOrder: [Root & { order: HistoryOrder }, void];
  selectRepository: [Root, void];
  recentHistory: [Root, Commit[]];
  findCommits: [Root & { term: string; order: HistoryOrder; scope?: string[]; offset?: number }, import('../src/commitSearch').CommitSearchPage];
  commitDetails: [Root & { hash: string }, CommitDetails];
  snapshotEntries: [Root & { hash: string; path: string; untrackedParent?: string }, SnapshotEntry[]];
  copySnapshotPaths: [Root & { hash: string; untrackedParent?: string }, void];
  snapshotPreview: [Root & { hash: string; path: string }, SnapshotPreview];
  history: [Root & { limit: number; target?: string; offset?: number; order: HistoryOrder; scope?: string[] }, HistoryPage];
  historyContains: [Root & { hash: string; scope: string[] }, boolean];
  comparisonRef: [Root & { target: string }, string | null];
  status: [Root, Change[]];
  info: [Root, RepositoryInfo];
  remoteWebsites: [Root, Record<string, RemoteWebsite>];
  remoteBranchActions: [Root, Record<string, RemoteBranchActions>];
  openRemoteWebsite: [Root & { remote: string }, void];
  openTerminal: [Root, void];
  revealRepository: [Root, void];
  localBranchStatus: [Root & { head: string | null }, Record<string, LocalBranchStatus>];
  branchActivity: [Root & { order: 'recent' | 'commit' }, Record<string, number>];
  lastCommitMessage: [Root, { head: string; message: string }];
  amendStaged: [Root & { head: string }, Change[]];
  repositoryLayout: [Root, RepositoryLayout];
  saveLayout: [Root & LayoutChange, void];
  operate: [Root & { op: Operation }, void];
  branchPullRequest: [Root & { branch: string; remote?: string; push?: boolean; remoteBranch?: boolean }, void];
  currentPullRequest: [Root & { branch: string; upstream: string | null }, import('../src/currentPullRequest').CurrentPullRequest | null];
  openCurrentPullRequest: [Root & import('../src/currentPullRequest').CurrentPullRequest, void];
  selectedBranchAction: [Root & { action: BatchBranchAction; branches: SelectedBranch[] }, { pins?: string[]; error?: string } | null];
  createTag: [Root & { tip: string }, void | null];
  addRemote: [Root, void | null];
  removeRemote: [Root & { remote: string }, void | null];
  createLocalBranch: [Root & { tip: string; checkout?: boolean }, void];
  checkoutTag: [Root & { ref: string; tip: string }, void];
  deleteReference: [Root & { ref: string; tip: string }, void | null];
  editLocalBranch: [Root & { action: 'rename' | 'delete' | 'tracking'; branch: string; tip: string }, string[] | null];
  copy: [Root & { text: string }, void];
  files: [Root & { hash: string; base?: string; stash?: boolean }, Change[]];
  diffPreview: [Root & { change: Change; hash?: string; base?: string; untrackedParent?: string; options?: DiffOptions }, DiffPreview];
  diff: [Root & { change: Change; hash?: string; base?: string; untrackedParent?: string; options?: DiffOptions }, string];
  discard: [Root & { changes: Change[] }, void];
  cleanRepository: [Root, void | null];
  stage: [Root & { change?: Change | Change[]; amendHead?: string }, void];
  unstage: [Root & { change?: Change | Change[]; amendHead?: string }, void];
};
type Preferences = {
  diffOptions?: DiffOptions;
  showInvisibles?: boolean;
  pendingMergeSetup?: Record<string, { ref: string; path: string; branch: string }>;
  reviewDrafts?: Record<string, { generatedMessage: string; summary: string; body: string }>;
  moduleRoot?: string;
  drafts?: Record<string, { summary: string; body: string }>;
  height?: number;
  width?: number;
  showTags?: boolean;
};
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): Preferences | undefined;
  setState(state: Preferences): void;
};
const vscode = acquireVsCodeApi();

export const preferences = () => vscode.getState() ?? {};
export function remember(update: Preferences) {
  vscode.setState({ ...preferences(), ...update });
}

// Save the tab's repository before discovery so VS Code can restore it independently.
remember({ moduleRoot: decodeURIComponent(document.body.dataset.moduleRoot ?? '') || undefined });

let sequence = 0;
const pending = new Map<number, (reply: { error?: string; result?: unknown }) => void>();
window.addEventListener('message', ({ data }) => {
  if (!data || !Number.isInteger(data.id)) return;
  pending.get(data.id)?.(data);
  pending.delete(data.id);
});

const queryActivity = new QueryActivity();
const loadingMethods = new Set<keyof Methods>([
  'repos', 'repositoryLayout', 'integrationState', 'pendingMergeSetup', 'info', 'remoteWebsites', 'remoteBranchActions', 'status', 'submodules',
  'worktrees', 'stashes', 'localBranchStatus', 'branchActivity', 'recentHistory', 'history', 'historyContains', 'findCommits',
  'files', 'diffPreview', 'diff', 'commitDetails', 'snapshotEntries', 'snapshotPreview', 'amendStaged',
  'lastCommitMessage', 'conflictVersions', 'submoduleComparison', 'submoduleFileDiff',
]);

export function useRepositoryLoading(root?: string) {
  return useSyncExternalStore(queryActivity.subscribe, () => queryActivity.count(root)) > 0;
}

export async function rpc<M extends keyof Methods>(method: M, params: Methods[M][0], operation?: string): Promise<Methods[M][1]> {
  const finish = loadingMethods.has(method) ? queryActivity.begin('root' in params ? params.root : undefined) : undefined;
  try {
    return await new Promise<Methods[M][1]>((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, (reply) =>
        reply.error ? reject(new Error(reply.error)) : resolve(reply.result as Methods[M][1]),
      );
      vscode.postMessage({ id, method, params, operation });
    });
  } finally {
    finish?.();
  }
}

// Dragging a workbench divider resizes the webview without moving its tab.
let resizeTimer: number | undefined;
function reportLayout() {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => { void rpc('layoutChanged', {}).catch(() => {}); }, 180);
}
window.addEventListener('resize', reportLayout);
reportLayout();

// A result belongs to the selection that requested it, even if Git replies out of order.
export function useQuery<M extends keyof Methods>(method: M, params: Methods[M][0] | null, revision: number) {
  const key = params && JSON.stringify(params);
  const [response, setResponse] = useState<{ key: string; value?: Methods[M][1]; error?: string }>();
  const request = useRef<() => void>(() => {});
  useEffect(() => {
    if (!key) return;
    let current = true;
    let running = false;
    let again = false;
    // Refresh storms should neither launch overlapping Git walks nor discard
    // every completed page while waiting for a quiet workspace.
    const load = async () => {
      if (running) { again = true; return; }
      running = true;
      do {
        again = false;
        try {
          const value = await rpc(method, JSON.parse(key));
          if (current) setResponse({ key, value });
        } catch (error) {
          if (current) setResponse({ key, error: error instanceof Error ? error.message : String(error) });
        }
      } while (current && again);
      running = false;
    };
    request.current = load;
    return () => { current = false; request.current = () => {}; };
  }, [method, key]);
  useEffect(() => { request.current(); }, [method, key, revision]);
  return response?.key === key ? response : undefined;
}
