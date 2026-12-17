import { commitReferenceMenus, newBranchItems } from './referenceMenus';
import { HeaderMessages, StatusMessage, StatusMessages } from './statusMessages';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Change, Commit, CommitMessageRequest, ComparisonSelection, DiffOptions, HistoryOrder, Operation, LayoutChange, RepositoryLayout, StashEntry, Submodule } from '../src/types';
import { CommitMetadata, InspectorTabs, SnapshotBrowser, tabId, type InspectorTab } from './commitInspector';
import { Diff } from './diff';
import type { IntegrationState } from '../src/types';
import { ConflictPane, IntegrationControls } from './rebase';
import { PathTree } from './pathTree';
import { listShortcut, useFileSelection } from './fileSelection';
import { layout, visibleHistory, type GraphRow } from './graph';
import { graphBranchLabels, graphTagLabels, GraphRefs } from './graphRefs';
import { describeBranches } from './branchStatus';
import { historyLimit, useHistory } from './history';
import { historyScrollTop } from './historyPages';
import { CommitSearchBar, SearchIcon, useCommitSearch } from './commitSearch';
import { preferences, remember, rpc, useQuery, useRepositoryLoading, type Methods } from './rpc';
import { Sidebar, Toolbar } from './sidebar';
import { submoduleActions, type OpenSubmodule } from './submoduleActions';
import { useMenu, ActionMenu, type MenuItem, type Menus } from './menu';
import { CommitComposer, type AmendSession } from './composer';
import { revisionSelection } from './revisionSelection';
import { graphKeyIndex, graphScrollForRow } from './historyPages';
import { comparisonActions } from './comparisonActions';
import './style.css';

const palette = ['blue', 'purple', 'green', 'orange', 'yellow', 'red'];
const tone = (i: number) => 'var(--lane-' + palette[i % palette.length] + ')';
const x = (i: number) => 8 + i * 13;
const laneWidth = (count: number) => x(count - 1) + 5;
function Graph({ row }: { row: GraphRow }) {
  return (
    <svg aria-hidden="true" height="30" width={laneWidth(row.laneCount)} className="lanes">
      {row.above.map((e, i) => (
        <path key={'a' + i} d={`M${x(e.from)} 0 C${x(e.from)} 8 ${x(e.to)} 8 ${x(e.to)} 15`} stroke={tone(e.color)} />
      ))}
      {row.below.map((e, i) => (
        <path
          key={'b' + i}
          d={'M' + x(e.from) + ' 15 C' + x(e.from) + ' 22 ' + x(e.to) + ' 22 ' + x(e.to) + ' 30'}
          stroke={tone(e.color)}
        />
      ))}
      <circle cx={x(row.lane)} cy={15} r={4} fill={tone(row.color)} />
    </svg>
  );
}

const basename = (path: string) => path.split(/[\\/]/).pop() || path;
const fileKey = (file: Change) => file.group + ':' + file.path;

function Split({
  vertical,
  sidebar = false,
  label,
  max = sidebar ? 50 : 80,
  value,
  set,
}: {
  vertical?: boolean;
  sidebar?: boolean;
  label: string;
  max?: number;
  value: number;
  set: (value: number) => void;
}) {
  const min = sidebar ? 12 : 16;
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const drag = useRef<{ pointerId: number; position: number; value: number; size: number } | undefined>(undefined);
  return (
    <div
      className={'split ' + (vertical ? 'vertical' : 'horizontal') + (sidebar ? ' sidebar-divider' : '')}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={value + '%'}
      onKeyDown={(e) => {
        const keys = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
        const direction = keys.indexOf(e.key);
        if (direction >= 0) {
          e.preventDefault();
          set(clamp(value + (direction ? 2 : -2)));
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const rect = e.currentTarget.parentElement!.getBoundingClientRect();
        // Track movement from the grab point: the parent can also contain
        // toolbars and banners before the pane whose percentage we resize.
        drag.current = {
          pointerId: e.pointerId,
          position: vertical ? e.clientX : e.clientY,
          value,
          size: vertical ? rect.width : rect.height,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start || start.pointerId !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId) || start.size <= 0) return;
        const position = vertical ? e.clientX : e.clientY;
        set(clamp(start.value + 100 * (position - start.position) / start.size));
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
    />
  );
}

function FileGroup({
  title,
  entries,
  selected,
  onSelect,
  action,
  pending,
  onAction,
  onDiscard,
  submodules,
  openSubmodule,
  bulkDisabled,
  menus,
  copy,
  openFile,
}: {
  title: string;
  entries: Change[];
  selected?: Change;
  onSelect: (c: Change) => void;
  action?: 'stage' | 'unstage';
  pending: boolean;
  onAction: (action: 'stage' | 'unstage', change?: Change | Change[]) => void;
  onDiscard?: (changes: Change[]) => void;
  submodules?: Submodule[];
  openSubmodule: OpenSubmodule;
  bulkDisabled?: boolean;
  menus: Menus;
  copy: (text: string) => void;
  openFile: (path: string) => void;
}) {
  const label = action === 'stage' ? 'Stage' : 'Unstage';
  const selection = useFileSelection(entries, onDiscard, pending);
  const isSelected = (file: Change) => selection.isSelected(file.path) ?? (selected && fileKey(file) === fileKey(selected));
  function menuFor(node: string, file?: Change) {
    const files = selection.contextFiles(node);
    const module = file && submodules?.find(entry => entry.path === file.path);
    const multiple = files.length > 1;
    return [
      action ? [{ label: multiple ? `${label} ${files.length} files` : label + ' file', disabled: pending,
        run: () => onAction(action, files) }] : [],
      file && !multiple ? [{ label: 'Show diff', run: () => onSelect(file) },
        ...(module ? submoduleActions(module, openSubmodule) : [{ label: 'Open file', disabled: file.status === 'D',
          disabledReason: 'This file is deleted.', run: () => openFile(file.path) }])] : [],
      [{ label: 'Select all files', run: selection.selectAll },
        { label: multiple ? 'Copy file paths' : 'Copy file path', run: () => copy(files.map(item => item.path).join('\n')) }],
      onDiscard ? [{ label: multiple ? `Discard changes to ${files.length} files…` : 'Discard changes…',
        disabled: pending, run: () => onDiscard(files) }] : [],
    ];
  }
  return (
    <section className="file-group" tabIndex={0} aria-label={title} onKeyDown={event => {
      if (selection.navigate(event, onSelect)) return;
      if (listShortcut(event, 'c')) {
        const paths = entries.filter(isSelected).map(item => item.path);
        if (paths.length) { event.preventDefault(); event.stopPropagation(); copy(paths.join('\n')); }
      } else selection.shortcut(event);
    }}>
      <div className="pane-title">
        <strong>{title}</strong>
        <small>{entries.length}</small>
        {action && (
          <button
            className="bulk"
            disabled={pending || !entries.length || bulkDisabled}
            onClick={() => onAction(action)}
          >
            {label} all
          </button>
        )}
      </div>
      {entries.length === 0 && <p className="empty">No files</p>}
      <PathTree entries={entries} renderFolder={(name, path, contents) => (
        <details key={path} className="file-folder" open>
          <summary title={path} data-change-node={path + '/'} className={selection.isSelected(path + '/') ? 'selected' : undefined}
            onClick={event => selection.select(event, path + '/')} {...menus.bindings(path, () => menuFor(path + '/'))}>{name}</summary>
          <div className="file-children">{contents()}</div>
        </details>
      )}>{(file, name) => (
        <div
          key={fileKey(file)}
          className={'file-row ' + (isSelected(file) ? 'selected' : '')}
        >
          <button
            className="file"
            data-change-node={file.path}
            {...menus.bindings(file.path, () => menuFor(file.path, file))}
            aria-pressed={Boolean(isSelected(file))}
            aria-label={file.status + ' ' + file.path}
            title={file.oldPath ? file.oldPath + ' → ' + file.path : file.path}
            onClick={event => { selection.select(event, file.path); onSelect(file); }}
            onDoubleClick={event => {
              if (action && !pending && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                onAction(action, file);
              }
            }}
          >
            <span className={'status status-' + file.status[0]}>{file.status}</span>
            <span>{name}</span>
          </button>
          {action && (
            <button
              className="file-action"
              disabled={pending}
              aria-label={label + ' ' + file.path}
              title={label + ' file'}
              onClick={() => onAction(action, file)}
            >
              {action === 'stage' ? '+' : '−'}
            </button>
          )}
        </div>
      )}</PathTree>
    </section>
  );
}

function Repo({ root, revision, worktreeRevision, refresh, refreshRequest, repositoryLayout, order, setOrder, integration }: {
  integration?: { value?: IntegrationState | null; error?: string };
  worktreeRevision: number; repositoryLayout: RepositoryLayout; root: string; revision: number; refresh: () => void; refreshRequest: number;
  order: HistoryOrder; setOrder: (order: HistoryOrder) => void;
}) {
  const [sidebarWidth, setSidebarWidth] = useState(repositoryLayout.width);
  const [unstagedHeight, setUnstagedHeight] = useState(repositoryLayout.unstagedHeight);
  function saveLayout(change: LayoutChange) {
    void rpc('saveLayout', { root, ...change }).catch(error => setFailure(error.message));
  }
  const [revisionKeys, setRevisionKeys] = useState<string[]>([]);
  const [scopeMode, setScopeMode] = useState<'all' | 'current' | 'selected'>('all');
  const [scopedBranches, setScopedBranches] = useState<string[]>([]);
  const [scopeNotice, setScopeNotice] = useState('');
  const navigationVersion = useRef(0);
  const scopeCheck = useRef<string | undefined>(undefined);
  const previousCurrentScope = useRef<string | undefined>(undefined);
  const graphAnchor = useRef<string | undefined>(undefined);
  const graphFocus = useRef<string | undefined>(undefined);
  const [focusedCommit, setFocusedCommit] = useState<string>();
  const graphStep = useRef<{ hash: string; direction: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean } | undefined>(undefined);
  const pendingComparison = useQuery('pendingComparison', { root }, 0);
  const [requestedComparison, setRequestedComparison] = useState<ComparisonSelection>();
  useEffect(() => {
    const listener = ({ data }: MessageEvent) => {
      if (data?.event === 'comparisonRequested' && data.root === root) {
        void rpc('pendingComparison', { root }).then(keys => { if (keys) setRequestedComparison(keys); }).catch(error => setFailure(error.message));
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [root]);
  const [local, setLocalView] = useState(true);
  const integrating = !!integration?.value;
  useEffect(() => {
    if (integrating) { setRevisionKeys([]); setLocalView(true); setAmend(null); }
  }, [integrating]);
  const stashes = useQuery('stashes', { root }, revision);
  const stashesByHash = useMemo(() => {
    const byHash = new Map<string, StashEntry>();
    for (const entry of stashes?.value ?? []) if (!byHash.has(entry.oid)) byHash.set(entry.oid, entry);
    return byHash;
  }, [stashes?.value]);
  const [amend, setAmend] = useState<AmendSession | null>(null);
  function setLocal(enabled: boolean) {
    setLocalView(enabled);
    if (enabled) setRevisionKeys([]);
    if (!enabled) setAmend(null);
  }
  function toggleAmend(enabled: boolean) {
    setLocalFile('');
    if (!enabled) { setAmend(null); return; }
    const session: AmendSession = {};
    setAmend(session);
    void rpc('lastCommitMessage', { root }).then(
      original => setAmend(current => current === session ? { original } : current),
      error => setAmend(current => current === session ? { error: error.message } : current),
    );
  }
  const [historyTarget, setHistoryTarget] = useState<string>();
  const revealOnLoad = useRef<string | undefined>(undefined);
  const [hash, setHash] = useState('');
  const [inspector, setInspector] = useState<InspectorTab>('Changes');
  const [histFile, setHistFile] = useState('');
  const [localFile, setLocalFile] = useState('');
  const [pendingMergeSetup, setPendingMergeSetup] = useState(() => preferences().pendingMergeSetup?.[root]);
  function rememberMergeSetup(value?: { ref: string; path: string; branch: string }) {
    setPendingMergeSetup(value);
    const pending = { ...preferences().pendingMergeSetup };
    if (value) pending[root] = value;
    else delete pending[root];
    remember({ pendingMergeSetup: pending });
  }
  useEffect(() => {
    if (integration?.value) { setLocal(true); setAmend(null); setLocalFile(''); }
  }, [integration?.value?.token]);
  const [commitReview, setCommitReview] = useState<CommitMessageRequest>();
  const [operationBusy, setBusy] = useState(false);
  const busy = operationBusy || !!commitReview;
  useEffect(() => {
    const listener = ({ data }: MessageEvent) => {
      if (data?.root !== root) return;
      if (data.event === 'commitMessageRequest') {
        setCommitReview(data.request);
        setLocal(true); setAmend(null); setLocalFile('');
      } else if (data.event === 'commitMessageFinished') {
        setCommitReview(current => current?.id === data.id ? undefined : current);
        if (data.error) setFailure(data.error);
        else if (!data.cancelled) {
          const drafts = { ...preferences().reviewDrafts };
          delete drafts[root];
          remember({ reviewDrafts: drafts });
        }
        refresh();
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [root]);
  const locked = useRef(false);
  const menus = useMenu();
  const info = useQuery('info', { root }, revision);
  const waitingCommit = useQuery('pendingCommitMessage', { root }, revision);
  useEffect(() => {
    if (waitingCommit?.value) {
      setCommitReview(waitingCommit.value);
      setLocal(true); setAmend(null); setLocalFile('');
    }
  }, [waitingCommit?.value]);
  async function respondToCommitReview(message = '', description = '', cancel = false) {
    if (!commitReview || commitReview.submitted) return;
    const id = commitReview.id;
    setCommitReview({ ...commitReview, submitted: true });
    try { await rpc('respondCommitMessage', { root, id, message, description, cancel }); }
    catch (error) {
      setCommitReview(current => current?.id === id ? { ...current, submitted: false } : current);
      setFailure(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
  const savedMergeSetup = useQuery('pendingMergeSetup', { root }, revision);
  useEffect(() => {
    if (savedMergeSetup?.value !== undefined) rememberMergeSetup(savedMergeSetup.value ?? undefined);
  }, [savedMergeSetup?.value]);
  const remoteWebsites = useQuery('remoteWebsites', { root }, revision);
  const [prRevision, setPrRevision] = useState(0);
  const currentPR = useQuery('currentPullRequest', info?.value?.branch && info.value.head
    ? { root, branch: info.value.branch, upstream: info.value.upstream } : null, refreshRequest + prRevision);
  const remoteActions = useQuery('remoteBranchActions', { root }, revision);
  const branchStatus = useQuery('localBranchStatus', info?.value?.localBranches.length ? { root, head: info.value.head } : null, revision);
  const branchStates = useMemo(() => describeBranches(info?.value, branchStatus?.value), [info?.value, branchStatus?.value]);
  const branchesByCommit = useMemo(() => graphBranchLabels(info?.value), [info?.value]);
  const tagsByCommit = useMemo(() => graphTagLabels(info?.value), [info?.value]);
  const refsByCommit = useMemo(() => new Map<string, unknown>([...branchesByCommit, ...tagsByCommit]), [branchesByCommit, tagsByCommit]);
  const [showTags, setShowTags] = useState(preferences().showTags ?? true);
  const [failure, setFailure] = useState('');
  useEffect(() => { setFailure(''); }, [refreshRequest]);
  const [height, setHeight] = useState(preferences().height ?? 53);
  const [width, setWidth] = useState(preferences().width ?? 32);
  const graphScroll = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const [viewport, setViewport] = useState({ top: 0, height: 450 });
  const scopeRefs = scopeMode === 'all' ? undefined : scopeMode === 'selected' ? scopedBranches
    : info?.value?.head ? [info.value.branch ? 'refs/heads/' + info.value.branch : 'HEAD'] : [];
  const selectedBranchRefs = revisionKeys.filter(key => /^refs\/(heads|remotes)\//.test(key));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const commitSearch = useCommitSearch(root, !local && searchOpen ? searchTerm : '', order, scopeRefs, revision);
  useEffect(() => {
    if (searchOpen && !local) { searchInput.current?.focus(); searchInput.current?.select(); }
  }, [searchOpen, local]);
  function closeCommitSearch() { setSearchOpen(false); searchButton.current?.focus(); }
  const { history, loadMore, loadNewer } = useHistory(root, historyTarget, order, revision, scopeRefs);
  const recent = useQuery('recentHistory', scopeMode === 'all' && !history && !historyTarget ? { root } : null, 0);
  const preview = scopeMode === 'all' && !history && !!recent?.value?.length && !historyTarget;
  const status = useQuery('status', { root }, worktreeRevision);
  const modules = useQuery('submodules', { root }, worktreeRevision);
  const amendHead = amend?.original?.head;
  const amendStaged = useQuery('amendStaged', amendHead ? { root, head: amendHead } : null, worktreeRevision);
  const localEntries = amend
    ? status?.value && amendStaged?.value && [...amendStaged.value, ...status.value.filter(c => c.group !== 'staged')]
    : status?.value;
  const loaded = history?.page?.commits ?? (preview ? recent?.value : undefined);
  const commits = useMemo(() => loaded && visibleHistory(loaded, refsByCommit, historyTarget),
    [loaded, refsByCommit, historyTarget]);
  const selected = commits?.find((c) => c.hash === hash) ?? commits?.[0];
  // Branch names stay distinct even when they point at the same commit.
  const tips = useMemo(() => info?.value && { ...info.value.branchTips,
    ...Object.fromEntries(Object.entries(info.value.tags).map(([name, hash]) => ['refs/tags/' + name, hash])),
  }, [info?.value]);
  const revisions = useMemo(() => revisionKeys.flatMap(key => {
    const oid = key.startsWith('refs/') ? tips?.[key] : key;
    return oid ? [{ key, oid, label: key.startsWith('refs/') ? key.replace(/^refs\/(heads|remotes|tags)\//, '') : oid.slice(0, 10) }] : [];
  }), [revisionKeys, tips]);
  const pair = !local && revisions.length === 2 ? revisions : undefined;
  const selectedOids = useMemo(() => new Set(revisions.map(r => r.oid)), [revisions]);
  const selectedKeys = useMemo(() => new Set(revisions.map(r => r.key)), [revisions]);
  const base = pair?.[0].oid;
  const tip = pair?.[1].oid ?? selected?.hash;
  const inspectedStash = !local && !pair && selected ? stashesByHash.get(selected.hash) : undefined;
  const untrackedParent = inspectedStash ? selected?.parents[2] : undefined;
  const files = useQuery('files', !local && inspector === 'Changes' && tip
    ? { root, hash: tip, base, stash: !!inspectedStash } : null, revision);
  const entries = local ? localEntries : files?.value;
  const filesError = local ? status?.error || amend?.error || amendStaged?.error : files?.error;
  const file = entries?.find(c => fileKey(c) === (local ? localFile : histFile))
    ?? (local ? entries?.find(c => c.group === 'conflict') : undefined) ?? entries?.[0];
  const [diffOptions, setDiffOptions] = useState<DiffOptions>(() => preferences().diffOptions ?? {
    contextLines: 3, wholeFile: false, ignoreWhitespace: false,
  });
  const [showInvisibles, setShowInvisibles] = useState(() => preferences().showInvisibles ?? false);
  const patch = useQuery(
    'diffPreview',
    file && file.group !== 'conflict'
      ? { root, change: file, hash: local ? (file.group === 'staged' ? amendHead : undefined) : tip, base, untrackedParent, options: diffOptions }
      : null,
    local ? worktreeRevision : revision,
  );
  const selectedHash = selected?.hash;
  const selectedPath = file && fileKey(file);
  useEffect(() => {
    if (selectedHash && !preview && !revealOnLoad.current) setHash(selectedHash);
  }, [selectedHash, preview]);
  useEffect(() => {
    if (selectedPath) (local ? setLocalFile : setHistFile)(selectedPath);
  }, [selectedPath, local]);

  const graph = useMemo(() => {
    const rows = commits ?? [];
    return layout(preview ? rows.map(c => ({ ...c, parents: c.parents.slice(0, 1) })) : rows);
  }, [commits, preview]);
  const conflicts = status?.value?.filter((c) => c.group === 'conflict') ?? [];
  const changeCount = new Set(status?.value?.map((c) => c.path)).size;

  const scopeKey = JSON.stringify(scopeRefs);
  useEffect(() => {
    if (scopeMode !== 'current') { previousCurrentScope.current = undefined; return; }
    const identity = info?.value?.branch ?? info?.value?.head ?? undefined;
    if (previousCurrentScope.current && identity && previousCurrentScope.current !== identity) changeScope('current');
    previousCurrentScope.current = identity;
  }, [scopeMode, info?.value?.branch, info?.value?.branch ? undefined : info?.value?.head]);
  const previousHistory = useRef<{ commits: Commit[]; target?: string; order: HistoryOrder; scopeKey?: string }>(undefined);
  useLayoutEffect(() => {
    const pane = graphScroll.current;
    if (!pane || !commits || local) return;
    const previous = previousHistory.current;
    previousHistory.current = { commits, target: historyTarget, order, scopeKey };
    if (!revealOnLoad.current && previous && previous.target === historyTarget && previous.order === order && previous.scopeKey === scopeKey) {
      scrollTop.current = historyScrollTop(previous.commits, commits, scrollTop.current);
    }
    if (revealOnLoad.current) {
      const index = commits.findIndex(commit => commit.hash === revealOnLoad.current);
      if (index < 0 && !preview && !historyTarget && scopeCheck.current !== revealOnLoad.current) {
        // A preview row the user chose may fall outside the full first page.
        setHistoryTarget(revealOnLoad.current);
        return;
      }
      if (index >= 0) scrollTop.current = index * 30;
      if (!preview && scopeCheck.current !== revealOnLoad.current) revealOnLoad.current = undefined;
    }
    pane.scrollTop = scrollTop.current;
    const measure = () => setViewport({ top: pane.scrollTop, height: pane.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [local, commits, preview, historyTarget, order, scopeKey]);

  // Keep only the visible graph rows and a small keyboard-navigation buffer in the DOM.
  const first = Math.max(0, Math.floor(viewport.top / 30) - 8);
  const last = Math.min(commits?.length ?? 0, Math.ceil((viewport.top + viewport.height) / 30) + 8);
  const count = commits?.length ?? 0;
  useLayoutEffect(() => {
    const pane = graphScroll.current;
    if (!pane || !graphFocus.current) return;
    const row = pane.querySelector<HTMLButtonElement>(`[data-commit-hash="${graphFocus.current}"]`);
    if (row) { row.focus({ preventScroll: true }); graphFocus.current = undefined; }
  });
  useLayoutEffect(() => {
    const step = graphStep.current;
    if (!step || !commits) return;
    const index = commits.findIndex(commit => commit.hash === step.hash);
    if (index < 0) { graphStep.current = undefined; return; }
    const target = commits[index + step.direction];
    if (index >= 0 && target) { graphStep.current = undefined; navigateGraph(index + step.direction, step); }
  }, [commits]);
  const nearEnd = viewport.top + viewport.height >= (count - 20) * 30;
  const nearStart = viewport.top <= 10 * 30;
  useEffect(() => {
    if (local || !history?.page || history.page.commits.length >= historyLimit || history.loadingMore || history.error) return;
    if (nearStart && history.page.offset > 0) loadNewer();
    else if (nearEnd && history.page.hasMore) loadMore();
  }, [local, nearStart, nearEnd, history, loadMore, loadNewer]);

  async function run<M extends keyof Methods>(label: string, method: M, params: Methods[M][0]) {
    if (locked.current) throw new Error('Another operation is running.');
    locked.current = true;
    setBusy(true);
    setFailure('');
    try {
      return await rpc(method, params, label);
    } catch (error) {
      setFailure(String((error as Error).message));
      throw error;
    } finally {
      locked.current = false;
      setBusy(false);
      refresh();
    }
  }
  function mutate(action: 'stage' | 'unstage', change?: Change | Change[]) {
    void run(action === 'stage' ? 'Staging…' : 'Unstaging…', action, { root, change, amendHead }).catch(
      () => {},
    );
  }
  function operate(op: Operation) {
    const labels = {
      checkout: 'Checking out branch…',
      fetch: 'Fetching…',
      fetchAll: 'Fetching all remotes…',
      pull: 'Pulling…',
      push: 'Pushing…',
      commit: 'Committing…',
      amend: 'Amending…',
    };
    return run(op.kind === 'push' && op.force ? 'Force pushing…' : op.kind === 'checkout' && op.pull ? 'Checking out and pulling…' : labels[op.kind], 'operate', { root, op });
  }
  function createBranch(tip: string, checkout = false) {
    void run(checkout ? 'Creating and checking out branch…' : 'Creating branch…', 'createLocalBranch',
      checkout ? { root, tip, checkout } : { root, tip }).catch(() => {});
  }
  function prepareConflicts(ref: string, tip: string) {
    void run('Preparing merge conflict resolution…', 'prepareMergeResolution', { root, ref, tip }).then(result => {
      if (!result) return;
      setLocal(true); setAmend(null); setLocalFile('');
      rememberMergeSetup(result.pendingSubmodule);
      if (result.pendingSubmodule) openSubmodule(result.pendingSubmodule.path);
    }).catch(() => {});
  }
  function integrationItems(target: string, ref?: string) {
    const repo = info?.value;
    if (!target || integrating) return [];
    const prepare = ref && /^refs\/(heads|remotes)\//.test(ref)
      ? [{ label: 'Resolve merge conflicts…', disabled: busy || !integration || !!integration.error, run: () => prepareConflicts(ref, target) }] : [];
    if (!repo?.branch || !repo.head) return prepare;
    const { branch, head } = repo;
    const name = ref ? ref.replace(/^refs\/(heads|remotes)\//, '') : target.slice(0, 10);
    const disabled = busy || !integration || !!integration.error;
    const start = (method: 'startMerge' | 'startRebase') => {
      const label = method === 'startMerge' ? `Merging ${name} into ${branch}…` : `Rebasing ${branch}…`;
      void run(label, method, { root, branch, head, target, ref }).then(result => {
        if (result?.paused || result?.conflicts) { setLocal(true); setAmend(null); setLocalFile(''); }
      }).catch(() => {});
    };
    const items = target === head ? [] : [
      { label: `Merge ${name} into ${branch}…`, disabled, run: () => start('startMerge') },
      { label: `Rebase ${branch} onto ${name}…`, disabled, run: () => start('startRebase') },
    ];
    items.push({ label: `Reset ${branch} to ${name}…`, disabled, run: () => {
      void run(`Resetting ${branch} to ${name}…`, 'resetBranch', { root, branch, head, target, ref }).catch(() => {});
    } });
    return [...prepare, ...items];
  }
  function cherryPickItems(commit: Commit): MenuItem[] {
    const repo = info?.value;
    if (integrating || !repo?.branch || !repo.head || commit.historyKind) return [];
    const { branch, head } = repo;
    const multiple = revisions.length > 1 && selectedOids.has(commit.hash);
    // Apply a multi-selection oldest first; graph order always lists descendants first.
    const picks = multiple ? (commits ?? []).filter(c => selectedOids.has(c.hash)).reverse() : [commit];
    const what = multiple ? picks.length + ' commits ' : '';
    return [{ label: `Cherry-pick ${what}onto ${branch}…`,
      disabled: busy || !integration || !!integration.error || (multiple && picks.length !== selectedOids.size) ||
        picks.some(c => c.parents.length > 1 || c.historyKind || c.hash === head),
      run: () => {
        void run(`Cherry-picking ${what || commit.hash.slice(0, 10) + ' '}onto ${branch}…`, 'cherryPick',
          { root, branch, head, commits: picks.map(c => c.hash) }).then(result => {
          if (result && (result.paused || result.conflicts || result.noCommit)) { setLocal(true); setAmend(null); setLocalFile(''); }
        }).catch(() => {});
      } }];
  }
  function copy(text: string) {
    void rpc('copy', { root, text }).catch((error) => setFailure(error.message));
  }
  function openFile(path: string, line?: number) {
    void rpc('openFile', { root, path, line }).catch(error => setFailure(error.message));
  }
  function openSubmodule(path: string, newWindow?: boolean) {
    void rpc('openSubmodule', { root, path, newWindow }).catch(error => setFailure(error.message));
  }
  function compare(base: string, target: string) {
    setLocal(false); setInspector('Changes'); chooseRevisions([base, target]);
  }
  function comparisonItems(target: string, ref?: string): MenuItem[] {
    return comparisonActions(info?.value, target, ref, compare, targetKey => {
        void rpc('comparisonRef', { root, target: targetKey }).then(base => { if (base) compare(base, targetKey); })
          .catch(error => setFailure(error.message));
    });
  }
  const actions = {
    info: info?.value,
    remoteWebsites: remoteWebsites?.value,
    currentPR: currentPR?.value,
    openCurrentPR: () => {
      if (currentPR?.value) void rpc('openCurrentPullRequest', { root, ...currentPR.value }).catch(error => setFailure(error.message));
    },
    remoteActions: remoteActions?.value,
    branchStates,
    openRemote: (remote: string) => {
      void rpc('openRemoteWebsite', { root, remote }).catch(error => setFailure(error.message));
    },
    busy: busy || integrating,
    copy,
    menus,
    execute: (op: Operation) => {
      void operate(op).catch(() => {});
    },
    pullRequest: (branch: string, remote?: string, push?: boolean, remoteBranch?: boolean) => {
      void run(push ? 'Pushing and opening PR…' : 'Opening PR…', 'branchPullRequest', { root, branch, remote, push, remoteBranch })
        .catch(() => {});
    },
  };
  const newStash = {
    label: 'New stash…',
    disabled: busy || integrating || !info?.value?.head || !status?.value?.length || conflicts.length > 0,
    run: () => { void run('Stashing changes…', 'createStash', { root }).catch(() => {}); },
  };
  const group = (title: string, items: Change[], action?: 'stage' | 'unstage') => (
    <FileGroup
      key={local ? title : [base, tip].join('|')}
      menus={menus}
      copy={copy}
      openFile={openFile}
      title={title}
      entries={items}
      submodules={modules?.value}
      openSubmodule={openSubmodule}
      selected={file}
      pending={busy}
      action={action}
      bulkDisabled={conflicts.length > 0}
      onAction={mutate}
      onDiscard={action === 'stage' ? changes => {
        void run('Discarding changes…', 'discard', { root, changes }).catch(() => {});
      } : undefined}
      onSelect={(item) => (local ? setLocalFile : setHistFile)(fileKey(item))}
    />
  );
  function chooseRevisions(keys: string[], scroll = true) {
    navigationVersion.current++;
    if (scroll) { graphFocus.current = undefined; graphStep.current = undefined; }
    if (!keys.length) graphAnchor.current = undefined;
    setRevisionKeys(keys);
    setHistFile('');
    const key = keys.at(-1);
    if (!key) { revealOnLoad.current = undefined; scopeCheck.current = undefined; return; }
    const oid = key.startsWith('refs/') ? tips?.[key] : key;
    if (!oid) return;
    if (keys.length === 2) setInspector('Changes');
    if (scroll) revealInGraph(oid);
    else {
      revealOnLoad.current = preview ? oid : undefined;
      setHash(oid);
    }
  }
  useEffect(() => {
    const request = requestedComparison ?? pendingComparison?.value;
    if (!request) return;
    if (request.local) { setLocal(true); setLocalFile(''); return; }
    if (request.revisions.length) {
      setLocal(false); setInspector('Changes'); chooseRevisions(request.revisions, false);
      if (request.focus) revealInGraph(request.focus);
    }
  }, [requestedComparison, pendingComparison?.value]);
  function chooseRevision(key: string, additive: boolean, scroll = true) {
    const keys = revisions.map(r => r.key);
    chooseRevisions(!additive ? [key] : selectedKeys.has(key) ? keys.filter(k => k !== key) : [...keys, key], scroll);
  }
  function pickCommit(c: Commit, modifiers: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) {
    graphStep.current = undefined;
    const next = revisionSelection(revisions.map(revision => revision.key), commits?.map(commit => commit.hash) ?? [], graphAnchor.current,
      c.hash, !!modifiers.shiftKey, !!(modifiers.ctrlKey || modifiers.metaKey));
    graphAnchor.current = next.anchor;
    chooseRevisions(next.keys, false); setHash(c.hash);
  }
  function navigateGraph(index: number, modifiers: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) {
    const commit = commits?.[index], pane = graphScroll.current;
    if (!commit || !pane) return;
    if (modifiers.shiftKey || (!modifiers.ctrlKey && !modifiers.metaKey)) pickCommit(commit, modifiers);
    graphFocus.current = commit.hash;
    pane.scrollTop = graphScrollForRow(index, pane.scrollTop, pane.clientHeight);
    scrollTop.current = pane.scrollTop;
    setViewport({ top: pane.scrollTop, height: pane.clientHeight });
    setFocusedCommit(commit.hash);
  }
  function reveal(oid: string) { chooseRevisions([oid]); }
  useEffect(() => {
    if (commitSearch.activeHash) reveal(commitSearch.activeHash);
  }, [commitSearch.activeHash]);
  const detail =
    selected &&
    selected.hash.slice(0, 8) +
      ' · ' +
      (selected.parents[0]
        ? (selected.parents.length > 1 ? 'first parent ' : 'parent ') + selected.parents[0].slice(0, 8)
        : 'root commit · empty tree');
  function revealInGraph(tip: string) {
    const version = ++navigationVersion.current;
    setLocal(false);
    setHash(tip);
    setHistFile('');
    const index = commits?.findIndex(commit => commit.hash === tip) ?? -1;
    if (index >= 0) {
      revealOnLoad.current = preview ? tip : undefined;
      scrollTop.current = index * 30;
      if (graphScroll.current) graphScroll.current.scrollTop = scrollTop.current;
    } else {
      revealOnLoad.current = tip;
      if (scopeRefs !== undefined) {
        scopeCheck.current = tip;
        void rpc('historyContains', { root, hash: tip, scope: scopeRefs }).then(inside => {
          if (navigationVersion.current !== version) return;
          scopeCheck.current = undefined;
          if (!inside) { setScopeMode('all'); setScopeNotice('Showing all history to reveal a commit outside the previous scope.'); }
          setHistoryTarget(tip);
        }).catch(error => {
          if (navigationVersion.current === version) { scopeCheck.current = undefined; revealOnLoad.current = undefined; setFailure(error.message); }
        });
      } else setHistoryTarget(tip);
    }
  }
  function changeScope(mode: 'all' | 'current' | 'selected') {
    navigationVersion.current++; scopeCheck.current = undefined; graphFocus.current = undefined; graphStep.current = undefined;
    if (mode === 'selected') setScopedBranches(selectedBranchRefs);
    setScopeMode(mode); setScopeNotice(''); setHistoryTarget(undefined);
    revealOnLoad.current = undefined; scrollTop.current = 0;
    if (graphScroll.current) graphScroll.current.scrollTop = 0;
  }
  const fileDivider = <Split label="File list width" vertical value={width} set={n => {
    setWidth(n);
    remember({ width: n });
  }} />;
  const commitComposer = (commitReview || (local && !integrating)) && (
    <CommitComposer
      review={commitReview && { ...commitReview, submit: (message, description) => respondToCommitReview(message, description),
        cancel: () => respondToCommitReview('', '', true) }}
      root={root}
      head={info?.value?.head ?? null}
      stagedCount={localEntries?.filter(c => c.group === 'staged').length}
      hasStagedEdits={status?.value?.some(c => c.group === 'staged') ?? false}
      amend={amend}
      onAmendChange={toggleAmend}
      conflicts={conflicts.length > 0}
      busy={busy || !status?.value}
      onCommit={operate}
    />
  );
  return (
    <div className="workspace" style={{ '--sidebar-width': sidebarWidth + '%' } as React.CSSProperties}>
      <Sidebar
        {...actions}
        stashes={stashes}
        selectedStash={inspectedStash}
        inspectStash={entry => { setInspector('Changes'); reveal(entry.oid); }}
        newStash={newStash}
        editStash={(action, entry) => {
          const labels = { apply: 'Applying stash…', pop: 'Popping stash…', delete: 'Deleting stash…', rename: 'Renaming stash…' };
          void run(labels[action], 'editStash', { root, action, entry }).then(() => {
            if (action === 'apply' || action === 'pop') setLocal(true);
          }).catch(() => {});
        }}
        createTag={tip => { void run('Creating tag…', 'createTag', { root, tip }).catch(() => {}); }}
        deleteTag={(ref, tip) => { void run('Deleting tag…', 'deleteReference', { root, ref, tip }).catch(() => {}); }}
        addRemote={() => { void run('Adding remote…', 'addRemote', { root }).catch(() => {}); }}
        removeRemote={remote => { void run('Removing remote…', 'removeRemote', { root, remote }).catch(() => {}); }}
        createBranch={createBranch}
        integrationItems={integrationItems}
        comparisonItems={comparisonItems}
        createWorktree={() => { void run('Creating worktree…', 'createWorktree', { root }).catch(() => {}); }}
        openWorktree={path => { void rpc('openWorktree', { root, path }).catch(error => setFailure(error.message)); }}
        deleteWorktree={path => { void run('Deleting worktree…', 'deleteWorktree', { root, path }).catch(() => {}); }}
        openSubmodule={openSubmodule}
        modules={modules}
        branchStates={branchStates}
        root={root}
        revision={revision}
        error={info?.error}
        initialLayout={repositoryLayout}
        saveLayout={saveLayout}
        editBranch={(action, branch, tip) => run(action === 'rename' ? 'Renaming branch…' : action === 'tracking' ? 'Updating tracking reference…' : 'Deleting branch…', 'editLocalBranch', { root, action, branch, tip })}
        applySelection={async (action, branches) => {
          const labels = { fastForward: 'Fast-forwarding branches…', push: 'Pushing branches…', delete: 'Deleting branches…' };
          const result = await run(labels[action], 'selectedBranchAction', { root, action, branches });
          if (result?.error) setFailure(result.error);
          return result?.pins;
        }}
        selectedCommit={local ? info?.value?.head : selectedHash}
        selectedRevisions={selectedKeys}
        chooseRevision={chooseRevision}
        chooseRevisions={chooseRevisions}
        local={local}
        setLocal={setLocal}
        changeCount={changeCount}
      />
      <Split label="Branch tree width" vertical sidebar value={sidebarWidth} set={width => {
        if (width !== sidebarWidth) {
          setSidebarWidth(width);
          saveLayout({ width });
        }
      }}/>
      <main>
        <Toolbar {...actions} root={root} refresh={() => { setPrRevision(n => n + 1); refresh(); }} newStash={local ? newStash : undefined}
          openTerminal={() => { void rpc('openTerminal', { root }).catch(error => setFailure(error.message)); }}
          revealRepository={() => { void rpc('revealRepository', { root }).catch(error => setFailure(error.message)); }}
          fileManagerLabel={document.body.dataset.platform === 'darwin' ? 'Finder' : document.body.dataset.platform === 'win32' ? 'Explorer' : 'File Manager'}
          clean={() => { void run('Cleaning repository…', 'cleanRepository', { root }).catch(() => {}); }} />
        {pendingMergeSetup && !commitReview && <section className="rebase-controls" aria-label="Pull request setup paused">
          <div><strong>PR setup paused</strong><p>Complete the merge in {pendingMergeSetup.path}, then continue preparing {pendingMergeSetup.branch}.</p></div>
          <button className="bulk" disabled={busy} onClick={() => openSubmodule(pendingMergeSetup.path)}>Open submodule</button>
          <button className="bulk" disabled={busy || integrating || !info?.value?.branchTips[pendingMergeSetup.ref]}
            onClick={() => prepareConflicts(pendingMergeSetup.ref, info!.value!.branchTips[pendingMergeSetup.ref])}>Continue PR setup</button>
          <button className="bulk" disabled={busy} onClick={() => {
            void rpc('dismissMergeSetup', { root }).then(() => { rememberMergeSetup(); refresh(); }).catch(error => setFailure(error.message));
          }}>Dismiss</button>
        </section>}
        {integration?.error && <StatusMessage message={integration.error} />}
        {integration?.value && <IntegrationControls state={integration.value} busy={busy} conflicts={status?.value && conflicts.length}
          act={action => {
            const state = integration.value;
            if (!state) return;
            if (state.kind === 'merge') {
              if (action === 'skip') return;
              const label = action === 'abort' ? 'Aborting merge…' : 'Completing merge…';
              void run(label, 'resumeMerge', { root, action, token: state.token }).then(result => {
                if (result?.conflicts) { setLocal(true); setLocalFile(''); }
              }).catch(() => {});
              return;
            }
            const pick = state.kind === 'cherry-pick';
            const labels = pick ? { continue: 'Continuing cherry-pick…', skip: 'Skipping commit…', abort: 'Aborting cherry-pick…' }
              : { continue: 'Continuing rebase…', skip: 'Skipping commit…', abort: 'Aborting rebase…' };
            void run(labels[action], pick ? 'resumeCherryPick' : 'resumeRebase', { root, action, token: state.token }).then(result => {
              if (result?.conflicts) { setLocal(true); setLocalFile(''); }
            }).catch(() => {});
          }} />}
        <StatusMessage message={failure} dismiss={() => setFailure('')} />
        {!local && (
          <>
            <section className="history" style={{ height: height + '%' }} onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'f') {
                event.preventDefault(); event.stopPropagation(); setSearchOpen(true);
                searchInput.current?.focus(); searchInput.current?.select();
              } else if (event.key === 'F3' && searchOpen) {
                event.preventDefault(); event.stopPropagation(); commitSearch.move(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape' && searchOpen) {
                event.preventDefault(); event.stopPropagation(); closeCommitSearch();
              }
            }}>
              <div className="graph-head">
                <div className="graph-controls">
                  <div className="graph-heading">
                    <strong>Commit graph</strong>
                    <select className="history-scope" aria-label="History scope" value={scopeMode}
                      title={scopeRefs?.join('\n') ?? 'Commits from all branches, tags, and stashes'}
                      onChange={event => changeScope(event.target.value as 'all' | 'current' | 'selected')}>
                      <option value="all">All history</option>
                      <option value="current">Current branch</option>
                      <option value="selected" disabled={!selectedBranchRefs.length && scopeMode !== 'selected'}>Selected branches</option>
                    </select>
                    {scopeMode === 'selected' && <button className="bulk" disabled={!selectedBranchRefs.length || JSON.stringify(selectedBranchRefs) === JSON.stringify(scopedBranches)}
                      onClick={() => changeScope('selected')}>Use selected branches</button>}
                    {preview && <small>First-parent history · Loading all refs…</small>}
                  </div>
                  <div className="graph-middle">
                    {historyTarget && <button className="graph-action" onClick={() => {
                      revealOnLoad.current = undefined;
                      scrollTop.current = 0;
                      setRevisionKeys([]);
                      setHash('');
                      setHistoryTarget(undefined);
                    }}>Back to latest</button>}
                  </div>
                  <div className="graph-actions" role="group" aria-label="Commit graph actions">
                    <button className="graph-action graph-icon" ref={searchButton} aria-label="Find commit" title="Find commit (⌘F / Ctrl+F)"
                      aria-expanded={searchOpen} onClick={() => searchOpen ? closeCommitSearch() : setSearchOpen(true)}><SearchIcon /></button>
                    <button className="graph-action graph-icon" aria-label="Commit graph options" title="Commit graph options" aria-haspopup="menu"
                      aria-expanded={menus.menu?.title === 'Commit graph options'}
                      onClick={event => menus.show(event.currentTarget, 'Commit graph options', [
                        (['date', 'topological'] as const).map(value => ({
                          label: value === 'date' ? 'Date order' : 'Topological order',
                          heading: value === 'date' ? 'Commit order' : undefined,
                          checked: order === value,
                          run: () => {
                            scrollTop.current = 0;
                            revealOnLoad.current = historyTarget;
                            if (!revisionKeys.length) setHash(historyTarget ?? '');
                            else revealOnLoad.current = revisions.at(-1)?.oid;
                            setOrder(value);
                          },
                        })),
                        [{ label: 'Show tags', checked: showTags, checkRole: 'menuitemcheckbox', run: () => {
                          setShowTags(!showTags);
                          remember({ showTags: !showTags });
                        } }],
                      ])}><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
                        <circle cx="3" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="13" cy="8" r="1.25" />
                      </svg></button>
                  </div>
                </div>
                <span>Author</span>
                <span>Date</span>
                <span className="commit-sha">SHA</span>
              </div>
              {searchOpen && <CommitSearchBar term={searchTerm} setTerm={setSearchTerm} search={commitSearch}
                close={closeCommitSearch} inputRef={searchInput} />}
              {scopeNotice && <p className="history-scope-notice" role="status">{scopeNotice}</p>}
              <div
                className="history-scroll"
                role="listbox" aria-label="Commit history" aria-multiselectable="true"
                tabIndex={commits?.slice(first, last).some(commit => commit.hash === (focusedCommit ?? selected?.hash)) ? -1 : 0}
                onFocus={event => {
                  if (event.target === event.currentTarget) {
                    const commit = commits?.[Math.min(Math.floor(viewport.top / 30), count - 1)];
                    if (commit) {
                      event.currentTarget.querySelector<HTMLButtonElement>(`[data-commit-hash="${commit.hash}"]`)?.focus({ preventScroll: true });
                    }
                  }
                }}
                ref={graphScroll}
                onScroll={(e) => {
                  if (commits) {
                    scrollTop.current = e.currentTarget.scrollTop;
                    setViewport({ top: scrollTop.current, height: e.currentTarget.clientHeight });
                  }
                }}
              >
                {!commits ? (
                  !history?.error && <p className="empty">Loading history…</p>
                ) : !commits.length ? (
                  <p className="empty">{scopeMode === 'all' ? 'No commits yet.' : 'No commits in this history scope.'}</p>
                ) : (
                  <div
                    style={{
                      paddingTop: first * 30,
                      paddingBottom: (commits.length - last) * 30,
                      minWidth: laneWidth(graph.width) + 340,
                    }}
                  >
                    {commits.slice(first, last).map((c, index) => {
                      const i = index + first;
                      const stash = stashesByHash.get(c.hash);
                      const marked = revisions.length > 1 ? selectedOids.has(c.hash) : selected?.hash === c.hash;
                      return (
                        <button
                          key={c.hash}
                          data-commit-hash={c.hash} role="option" aria-selected={marked}
                          tabIndex={c.hash === (focusedCommit ?? selected?.hash) ? 0 : -1}
                          onFocus={() => setFocusedCommit(c.hash)}
                          className={'commit ' + (marked ? 'selected' : '') + (commitSearch.matches.has(c.hash) ? ' search-match' : '')}
                          {...menus.bindings(c.hash.slice(0, 8), () => [[{ label: 'Inspect commit', run: () => pickCommit(c) },
                            { label: 'New tag…', disabled: busy, run: () => { void run('Creating tag…', 'createTag', { root, tip: c.hash }).catch(() => {}); } }],
                            newBranchItems(c.hash, busy, createBranch), comparisonItems(c.hash), [...cherryPickItems(c), ...integrationItems(c.hash)], commitReferenceMenus(c.hash, {
                            ...actions, comparisonItems, integrationItems,
                            editBranch: (action, branch, tip) => { void run(action === 'rename' ? 'Renaming branch…' : action === 'tracking' ? 'Updating tracking reference…' : 'Deleting branch…',
                              'editLocalBranch', { root, action, branch, tip }).catch(() => {}); },
                            deleteReference: (ref, tip) => { void run('Deleting reference…', 'deleteReference', { root, ref, tip }).catch(() => {}); },
                            checkoutTag: (ref, tip) => { void run('Checking out tag…', 'checkoutTag', { root, ref, tip }).catch(() => {}); },
                          }), [
                            { label: 'Copy commit hash', run: () => copy(c.hash) },
                            { label: 'Copy commit subject', run: () => copy(c.subject) },
                          ]])}
                          onClick={event => pickCommit(c, event)}
                          onKeyDown={(e) => {
                            const target = graphKeyIndex(commits.length, i, e.key, viewport.height);
                            if (target === undefined || e.altKey) return;
                            graphAnchor.current ??= c.hash;
                            e.preventDefault();
                            e.stopPropagation();
                            if (target === i && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && history?.page && history.page.commits.length < historyLimit) {
                              const direction = e.key === 'ArrowDown' ? 1 : -1;
                              if (direction === 1 ? history.page.hasMore : history.page.offset > 0) {
                                graphStep.current = { hash: c.hash, direction, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey };
                                if (direction === 1) loadMore(); else loadNewer();
                              }
                            } else navigateGraph(target, e);
                          }}
                        >
                          <span className="summary">
                            <Graph row={graph.rows[i]} />
                            <span className="commit-text">
                              <GraphRefs branches={branchesByCommit.get(c.hash)} tags={showTags ? tagsByCommit.get(c.hash) : undefined}
                                decorations={c.refs} branchStates={branchStates} stash={stash} />
                              <span className="subject" title={stash?.message || c.subject}>{stash?.message || c.subject}</span>
                            </span>
                          </span>
                          <span className="author">{c.author}</span>
                          <time dateTime={c.date} title={new Date(c.date).toLocaleString()}>
                            <span className="commit-date-short">{c.date.slice(0, 10)}</span>
                            <span className="commit-date-full">{new Date(c.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                          </time>
                          <span className="commit-sha" title={c.hash}>{c.hash.slice(0, 8)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {history?.error && <StatusMessage message={history.error} />}
                {history?.error && scopeMode !== 'all' && <button className="bulk" onClick={() => changeScope('all')}>Show all history</button>}
                {history?.loadingMore && <p className="empty" role="status">Loading {history.loadingMore} commits…</p>}
                {history?.page && (history.page.hasMore || history.page.offset > 0) && history.page.commits.length === historyLimit && (
                  <p className="empty">Showing {count.toLocaleString()} commits.</p>
                )}
              </div>
            </section>
            <Split
              label="Commit graph height"
              value={height}
              set={(n) => {
                setHeight(n);
                remember({ height: n });
              }}
            />
            {pair ? (
              <div className="detail-title" title={pair.map(r => r.oid).join(' → ')}>
                <strong>Comparing {pair[0].label} → {pair[1].label}</strong>
                <div className="comparison-actions">
                  <button className="bulk" onClick={() => chooseRevisions([pair[1].key, pair[0].key], false)}>Swap sides</button>
                  <button className="bulk" onClick={() => chooseRevisions([pair[1].key], false)}>Clear comparison</button>
                </div>
              </div>
            ) : selected && (
              <div className="detail-title">
                <strong>{inspectedStash?.message || selected.subject}</strong>
                <small>{detail}</small>
              </div>
            )}
          </>
        )}
        <div className="details" {...(!local && { role: 'tabpanel', id: 'commit-panel', 'aria-labelledby': tabId(inspector) })}>
          {!local && inspector !== 'Changes' ? (
            !selected ? <p className="empty">Select a commit.</p>
            : inspector === 'Commit' ? <CommitMetadata root={root} commit={selected} reveal={reveal} copy={copy} />
            : <SnapshotBrowser key={selected.hash} root={root} hash={selected.hash} untrackedParent={untrackedParent} width={width} divider={fileDivider}
                menus={menus} copy={copy} reportError={setFailure} submodules={modules?.value} openSubmodule={openSubmodule} openFile={openFile} />
          ) : <>
          <div className="files" style={{ width: width + '%' }}>
            {filesError ? (
              <StatusMessage message={filesError} />
            ) : !entries ? (
              <p className="empty">{local || selected ? 'Loading files…' : 'Select a commit.'}</p>
            ) : local ? (
              <div className="change-panes" style={{ gridTemplateRows: `minmax(0, ${unstagedHeight}fr) auto minmax(0, ${100 - unstagedHeight}fr)` }}>
                <div>
                  {conflicts.length > 0 && group('Conflicts', conflicts)}
                  {group('Unstaged changes', entries.filter(c => c.group === 'unstaged'), 'stage')}
                </div>
                <Split label="Unstaged changes height" value={unstagedHeight} max={84} set={height => {
                  if (height !== unstagedHeight) {
                    setUnstagedHeight(height);
                    saveLayout({ unstagedHeight: height });
                  }
                }} />
                {group('Staged changes', entries.filter(c => c.group === 'staged'), 'unstage')}
              </div>
            ) : (
              pair && !entries.length ? <p className="empty">No file differences between these revisions.</p> : group('Changed files', entries)
            )}
          </div>
          {fileDivider}
          <div className="diff-column">
            {local && file?.group === 'conflict' ? <ConflictPane key={file.path} root={root} path={file.path} state={integration?.value}
              openSubmodule={() => openSubmodule(file.path)}
              save={async (text, token, workingToken) => {
                await run('Saving conflict resolution…', 'saveConflictResolution', { root, path: file.path, text, token, workingToken });
              }}
              revision={worktreeRevision} busy={busy} resolve={(choice, token) => {
                void run('Resolving conflict…', 'resolveConflict', { root, path: file.path, choice, token }).catch(() => {});
              }} open={() => { void rpc('openConflictFile', { root, path: file.path }).catch(error => setFailure(error.message)); }} /> : <Diff
              root={root} revision={local ? worktreeRevision : revision}
              key={[root, base, local ? 'local' : tip, file && fileKey(file)].join('|')}
              change={file}
              options={diffOptions}
              setOptions={options => { setDiffOptions(options); remember({ diffOptions: options }); }}
              showInvisibles={showInvisibles}
              setShowInvisibles={value => { setShowInvisibles(value); remember({ showInvisibles: value }); }}
              preview={patch?.value}
              error={patch?.error}
              open={file && file.status !== 'D' && !modules?.value?.some(module => module.path === file.path)
                ? line => openFile(file.path, line) : undefined}
              menus={menus}
              copy={copy}
            />}
            {commitComposer}
          </div>
          </>}
        </div>
        {!local && <InspectorTabs active={inspector} select={tab => {
          if (pair && tab !== 'Changes') chooseRevisions([pair[1].key]);
          setInspector(tab);
        }} />}
        {!local && inspector !== 'Changes' && commitComposer}
      </main>
      <ActionMenu control={menus} />
    </div>
  );
}

function HeaderStatus({ root, loading, paused }: { root?: string; loading: boolean; paused?: string }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const listener = ({ data }: MessageEvent) => {
      if (data?.event === 'operationStatus' && data.root === root) setRevision(n => n + 1);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [root]);
  const activity = useQuery('operationStatus', root ? { root } : null, revision);
  const working = !!activity?.value || loading;
  const status = activity?.value || (loading ? 'Loading repository…' : paused || '');
  return <div className="header-status">
    <StatusMessage message={activity?.error} />
    {status && <div className={'header-progress' + (paused && !working ? ' warning' : '')} role="status">
      {working && <span className="operation-spinner" aria-hidden="true" />}
      <span title={status}>{status}</span>
    </div>}
    <HeaderMessages />
  </div>;
}

function App() {
  const [revision, setRevision] = useState(0);
  const [listRevision, setListRevision] = useState(0);
  const [worktreeRevision, setWorktreeRevision] = useState(0);
  const [chosen, choose] = useState<string>();
  const [chosenOrder, chooseOrder] = useState<HistoryOrder>();
  const [selectionError, setSelectionError] = useState('');
  const [refreshRequested, setRefreshRequested] = useState(false);
  const [refreshRequest, setRefreshRequest] = useState(0);
  const refreshClickPending = useRef(false);
  const refresh = () => {
    setRevision(n => n + 1);
    setWorktreeRevision(n => n + 1);
    setListRevision(n => n + 1);
  };
  const repos = useQuery('repos', {}, listRevision);
  const roots = repos?.value?.roots ?? [];
  const preferred = chosen ?? repos?.value?.preferred;
  const root = preferred && roots.includes(preferred) ? preferred : roots[0];
  const loading = useRepositoryLoading(root);
  useEffect(() => {
    const listener = ({ data }: MessageEvent) => {
      if (data?.event !== 'refresh') return;
      if (data.all || !Array.isArray(data.roots)) { refresh(); return; }
      if (data.list) setListRevision(n => n + 1);
      const refsMayHaveChanged = data.roots.includes(root);
      if (refsMayHaveChanged) setRevision(n => n + 1);
      if (refsMayHaveChanged || data.worktree) setWorktreeRevision(n => n + 1);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [root]);
  const integration = useQuery('integrationState', root ? { root } : null, revision);
  const savedLayout = useQuery('repositoryLayout', root ? { root } : null, 0);
  const refreshing = refreshRequested || loading || !repos || (!!root && !savedLayout);
  function requestRefresh() {
    if (refreshing || refreshClickPending.current) return;
    refreshClickPending.current = true;
    setSelectionError('');
    setRefreshRequest(n => n + 1);
    setRefreshRequested(true);
    refresh();
  }
  useEffect(() => {
    refreshClickPending.current = false;
    setRefreshRequested(false);
  }, [listRevision]);
  return (
    <>
      <header>
        <div className="header-repo">
          <strong>Hunkmunk</strong>
          <div className="divider" />
          {roots.length > 1 ? (
            <select
              aria-label="Repository"
              title={root}
              value={root}
              onChange={(e) => {
                const selected = e.target.value;
                choose(selected);
                setSelectionError('');
                void rpc('selectRepository', { root: selected }).catch(error => setSelectionError(error.message));
              }}
            >
              {roots.map((path) => (
                <option value={path} key={path}>
                  {path}
                </option>
              ))}
            </select>
          ) : root && <span title={root}>{basename(root)}</span>}
        </div>
        <HeaderStatus paused={integration?.value && ({ merge: 'Merge paused', rebase: 'Rebase paused', 'cherry-pick': 'Cherry-pick paused' }[integration.value.kind]) || undefined} root={root} loading={refreshing} />
        <div className="header-actions">
          <button className="header-icon" title="Operation log" aria-label="Operation log"
            onClick={() => void rpc('openOperationLog', {}).catch(error => setSelectionError(error.message))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h10v11H3zM5.5 5h5M5.5 8h5M5.5 11h3" /></svg>
          </button>
          <button className={'header-icon' + (refreshing ? ' refreshing' : '')} title={refreshing ? 'Refreshing…' : 'Refresh'}
            aria-label={refreshing ? 'Refreshing' : 'Refresh'} aria-busy={refreshing} disabled={refreshing} onClick={requestRefresh}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 6a5.2 5.2 0 1 0 .2 3M13 2.5V6H9.5" /></svg>
          </button>
          <button className="header-icon" title="Maximize editor (hide sidebars and bottom panel)" aria-label="Maximize editor"
            onClick={() => void rpc('maximizeEditor', {}).catch(error => setSelectionError(error.message))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg>
          </button>
        </div>
      </header>
      <StatusMessage message={selectionError} dismiss={() => setSelectionError('')} />
      {repos?.error || savedLayout?.error ? (
        <StatusMessage message={repos?.error || savedLayout?.error} />
      ) : root && savedLayout?.value ? (
        <Repo integration={integration} worktreeRevision={worktreeRevision} repositoryLayout={savedLayout.value} key={root} root={root} revision={revision} refresh={refresh} refreshRequest={refreshRequest}
          order={chosenOrder ?? repos?.value?.historyOrder ?? 'date'} setOrder={order => {
            chooseOrder(order);
            void rpc('setHistoryOrder', { root, order }).catch(error => setSelectionError(error.message));
          }} />
      ) : (
        <p className="empty">
          {root ? 'Loading repository…' : repos ? 'Open a workspace folder containing a Git repository.' : 'Finding repositories…'}
        </p>
      )}
    </>
  );
}
createRoot(document.getElementById('root')!).render(<StatusMessages><App /></StatusMessages>);
