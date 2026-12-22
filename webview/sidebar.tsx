import { StatusMessage } from './statusMessages';
import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { branchOrders, type BatchBranchAction, type BranchOrder, type Operation, type RepositoryInfo, type SelectedBranch, type LayoutChange, type RepositoryLayout, type StashAction, type StashEntry, type Submodule } from '../src/types';
import { branchDestination, branchUpstreamLabel, checkoutAndPullLabel, pushLabel, pullLabel } from './branchMenuLabels';
import { localBranchActions, remotePullRequestAction, type ActionPermission } from './branchActions';
import { buildBranchTree, type BranchNode } from './branchTree';
import { filterPageSize, filterSidebar, indexStashes, indexSubmodules, indexWorktrees, stashTreeLabel } from './sidebarFilter';
import { BranchStateIcon, canSelectMergedBranch, MissingUpstream, TrackingCounts, type BranchStatus } from './branchStatus';
import { useQuery } from './rpc';
import { PathTree } from './pathTree';
import type { Menus, MenuItem } from './menu';
import { submoduleActions, type OpenSubmodule } from './submoduleActions';
import { newBranchItems } from './referenceMenus';
import type { RemoteBranchActions, RemoteWebsite } from '../src/types';
import { revisionSelection } from './revisionSelection';
import { useTreeNavigation, visibleTreeRows } from './treeNavigation';
import type { CurrentPullRequest } from '../src/currentPullRequest';

export type Actions = {
  info?: RepositoryInfo;
  menus: Menus;
  busy: boolean;
  execute: (op: Operation) => void;
  pullRequest: (branch: string, remote?: string, push?: boolean, remoteBranch?: boolean) => void;
  remoteWebsites?: Record<string, RemoteWebsite>;
  remoteActions?: Record<string, RemoteBranchActions>;
  branchStates: Map<string, BranchStatus>;
  openRemote: (remote: string) => void;
  currentPR?: CurrentPullRequest | null;
  openCurrentPR?: () => void;
  copy: (text: string) => void;
};

function available(item: MenuItem, permission: ActionPermission, busy: boolean): MenuItem {
  return { ...item, disabled: busy || !permission.enabled,
    disabledReason: busy ? 'Another Git operation is running.' : permission.reason };
}

function fetchAllAction(execute: Actions['execute'], disabled: boolean): MenuItem {
  return { label: 'Fetch All Remotes', run: () => execute({ kind: 'fetchAll' }), disabled };
}

function upstreamRemote(info?: RepositoryInfo) {
  return info?.remotes
    .filter((r) => info.upstream?.startsWith(r + '/'))
    .sort((a, b) => b.length - a.length)[0];
}

export function Toolbar({
  info,
  menus,
  busy,
  execute,
  pullRequest,
  remoteWebsites,
  remoteActions,
  branchStates,
  openRemote,
  currentPR,
  openCurrentPR,
  copy,
  root,
  refresh,
  newStash,
  clean,
  openTerminal,
  revealRepository,
  fileManagerLabel,
}: Actions & {
  root: string; refresh: () => void; clean: () => void; newStash?: MenuItem;
  openTerminal: () => void; revealRepository: () => void; fileManagerLabel: string;
}) {
  const remotes = info?.remotes ?? [];
  const branch = info?.branch;
  const upstream = branch ? branchUpstreamLabel(info, branch) ?? info?.upstream : info?.upstream;
  const pushUpstream = branch ? branchUpstreamLabel(info, branch, true) ?? upstream : upstream;
  const permission = localBranchActions(info, branch, branch ? branchStates.get('refs/heads/' + branch)?.snapshot : undefined, remoteActions, remoteWebsites);
  const remoteFetches: MenuItem[] = remotes.map((remote) => ({
    label: 'Fetch ' + remote,
    run: () => execute({ kind: 'fetch', remote }),
    disabled: busy,
  }));
  const primaryFetch = remotes.length > 1 ? [fetchAllAction(execute, busy)] : remoteFetches;
  const otherFetches = remotes.length > 1 ? remoteFetches : [];
  const websites = Object.entries(remoteWebsites ?? {}).filter(([remote]) => remotes.includes(remote));
  const websiteItems: MenuItem[] = websites.map(([remote, website]) => ({
    label: `${remote} — Open on ${website.provider}`, run: () => openRemote(remote),
  }));
  const prLinks: MenuItem[] = currentPR && currentPR.branch === branch && openCurrentPR
    ? [{ label: `View PR #${currentPR.number} on GitHub`, run: openCurrentPR }] : [];
  const localItems: MenuItem[] = [
    { label: 'Terminal', run: openTerminal },
    { label: fileManagerLabel, run: revealRepository },
  ];
  const pullItem = available({
    label: pullLabel(branch ?? 'current branch', upstream ?? 'upstream', remotes),
    run: () => branch && execute({ kind: 'pull', branch }),
  }, permission.pull, busy);
  const pushItems: MenuItem[] = !branch ? [] : info?.upstream
    ? [
        available({
          label: pushLabel('Push', branch ?? '', pushUpstream ?? info.upstream, remotes),
          run: () => branch && execute({ kind: 'push', branch }),
        }, permission.push, busy),
        ...(permission.forcePush.enabled ? [available({
          label: pushLabel('Force push', branch ?? '', pushUpstream ?? info.upstream, remotes),
          run: () => branch && execute({ kind: 'push', branch, force: true }),
        }, permission.forcePush, busy)] : []),
      ]
    : remotes.map((remote) => available({
        label: 'Publish ' + branch + ' to ' + remote,
        run: () => branch && execute({ kind: 'push', branch, remote }),
      }, permission.publish(remote), busy));
  const prItems: MenuItem[] = branch ? info?.upstream
    ? [available({ label: 'Push and create PR…', run: () => pullRequest(branch, undefined, true) }, permission.pushAndCreatePullRequest, busy),
      available({ label: 'Create PR…', run: () => pullRequest(branch) }, permission.createPullRequest, busy)]
    : remotes.map(remote => available({ label: `Publish to ${remote} and create PR…`,
      run: () => pullRequest(branch, remote, true) }, permission.publishAndCreatePullRequest(remote), busy)) : [];
  const context = [
    prLinks,
    websiteItems,
    localItems,
    [...primaryFetch, pullItem, ...pushItems],
    otherFetches,
    prItems,
    [{ label: 'Clean repository…', run: clean, disabled: busy || !info?.head }],
    [{ label: 'Refresh repository', run: refresh }, { label: 'Copy repository path', run: () => copy(root) }],
  ];
  const button = (text: string, groups: MenuItem[][]) => {
    const items = groups.flat();
    return (
      <button
        disabled={!items.length || items.every((i) => i.disabled)}
        title={
          items.length && items.every(item => item.disabled) && items.some(item => item.disabledReason)
            ? items.find(item => item.disabledReason)?.disabledReason
            : !items.length
            ? 'No configured remote'
            : items.length === 1
              ? items[0].label
              : text === 'Open in' ? 'Open repository in…' : text + ' to select a remote'
        }
        onClick={(e) => {
          if (items.length === 1) items[0].run();
          else menus.show(e.currentTarget, text, groups);
        }}
      >
        {text}
        {items.length > 1 ? ' ▾' : ''}
      </button>
    );
  };
  return (
    <div
      className="repo-tools"
      role="toolbar"
      aria-label="Repository actions"
      {...menus.bindings(root, context)}
    >
      <strong title={branch || 'Detached HEAD'}>{info ? branch || 'Detached HEAD' : 'Repository'}</strong>
      {info?.upstream && <span title="Tracking branch">{info.upstream}</span>}
      {button('Open in', [prLinks, websiteItems, localItems])}
      {newStash && button(newStash.label, [[newStash]])}
      {button('Fetch', [primaryFetch, otherFetches])}
      {button('Pull', [[pullItem]])}
      {button('Push', [pushItems, prItems])}
      <button
        title="Repository actions"
        aria-label="Repository actions"
        aria-haspopup="menu"
        onClick={(e) => menus.show(e.currentTarget, root, context)}
      >
        ⋯
      </button>
    </div>
  );
}

// Shown while the pointer is over its section heading; the heading's context menu offers the same action.
function SectionAdd({ item }: { item: MenuItem }) {
  return <button tabIndex={-1} className="section-add" aria-label={item.label.replace(/…$/, '')}
    title={item.disabled && item.disabledReason ? item.disabledReason : item.label} disabled={item.disabled} onClick={item.run}>+</button>;
}

export function Sidebar({
  stashes, newStash, editStash, inspectStash, selectedStash,
  createBranch, createTag, deleteTag, addRemote, removeRemote,
  integrationItems,
  comparisonItems,
  createWorktree,
  openWorktree,
  deleteWorktree,
  openSubmodule,
  modules,
  branchStates,
  root,
  revision,
  info,
  error,
  menus,
  busy,
  execute,
  pullRequest,
  remoteWebsites,
  remoteActions,
  openRemote,
  copy,
  selectedCommit, selectedRevisions, chooseRevision, chooseRevisions,
  initialLayout,
  saveLayout,
  editBranch,
  applySelection,
  local,
  setLocal,
  changeCount,
}: Actions & {
  stashes?: { value?: StashEntry[]; error?: string };
  newStash: MenuItem;
  editStash: (action: StashAction, entry: StashEntry) => void;
  inspectStash: (entry: StashEntry) => void;
  selectedStash?: StashEntry;
  root: string;
  createBranch: (tip: string, checkout?: boolean) => void;
  createTag: (tip: string) => void;
  deleteTag: (ref: string, tip: string) => void;
  addRemote: () => void;
  removeRemote: (remote: string) => void;
  integrationItems: (target: string, ref?: string) => MenuItem[];
  comparisonItems: (target: string, ref?: string) => MenuItem[];
  createWorktree: () => void;
  openWorktree: (path: string) => void;
  deleteWorktree: (path: string) => void;
  openSubmodule: OpenSubmodule;
  modules?: { value?: Submodule[]; error?: string };
  branchStates: Map<string, BranchStatus>;
  revision: number;
  error?: string;
  initialLayout: RepositoryLayout;
  saveLayout: (change: LayoutChange) => void;
  editBranch: (action: 'rename' | 'delete' | 'tracking', branch: string, tip: string) => Promise<string[] | null>;
  applySelection: (action: BatchBranchAction, branches: SelectedBranch[]) => Promise<string[] | undefined>;
  selectedCommit?: string | null;
  selectedRevisions: ReadonlySet<string>;
  chooseRevision: (key: string, additive: boolean) => void;
  chooseRevisions: (keys: string[]) => void;
  local: boolean;
  setLocal: (local: boolean) => void;
  changeCount: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openNodes, setOpenNodes] = useState(() => new Set(initialLayout.expanded));
  // Existing saved layouts predate Worktrees, so remember its collapsed state.
  const [search, setSearch] = useState({ query: '', limit: filterPageSize, collapsed: new Set<string>() });
  const { query, limit } = search;
  function changeFilter(text: string) {
    const next = text.trim().toLowerCase();
    startTransition(() => setSearch(previous => previous.query === next ? previous
      : { query: next, limit: filterPageSize, collapsed: new Set() }));
  }
  const selectionAnchor = useRef<string | undefined>(undefined);
  useEffect(() => { if (!selectedRevisions.size) selectionAnchor.current = undefined; }, [selectedRevisions.size]);
  const navigation = useTreeNavigation((event, row, allowRange) => selectRevision(event, row, allowRange), () => {
    if (navigation.root.current) chooseRevisions(visibleTreeRows(navigation.root.current).flatMap(row => row.dataset.revisionKey ? [row.dataset.revisionKey] : []));
  }, () => chooseRevisions([]));
  function selectRevision(event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>, row: HTMLElement, allowRange = true) {
    const target = row.dataset.revisionKey;
    if (!target || !navigation.root.current) return;
    row.focus({ preventScroll: true });
    const visible = visibleTreeRows(navigation.root.current).flatMap(row => row.dataset.revisionKey ? [row.dataset.revisionKey] : []);
    selectionAnchor.current ??= (event.target as HTMLElement).closest<HTMLElement>('[data-revision-key]')?.dataset.revisionKey;
    const next = revisionSelection([...selectedRevisions], visible, selectionAnchor.current, target, allowRange && event.shiftKey, allowRange && (event.ctrlKey || event.metaKey));
    selectionAnchor.current = next.anchor;
    if (event.shiftKey || event.ctrlKey || event.metaKey) event.preventDefault();
    chooseRevisions(next.keys);
  }
  function nodeOpen(key: string) {
    if (query) return !search.collapsed.has(key);
    return key === 'worktrees:collapsed' ? !openNodes.has(key) : openNodes.has(key);
  }
  const showWorktrees = nodeOpen('worktrees:collapsed');
  const worktrees = useQuery('worktrees', { root }, revision);
  const [pins, setPins] = useState(() => new Set(initialLayout.pinnedBranches));
  const [order, setOrder] = useState(initialLayout.branchOrder);
  const activity = useQuery('branchActivity', order === 'commit' || (order === 'recent' && info?.head)
    ? { root, order } : null, revision);
  const sortedTree = useMemo(() => buildBranchTree(info, pins, order, activity?.value), [info, pins, order, activity?.value]);
  const worktreeIndex = useMemo(() => indexWorktrees(worktrees?.value), [worktrees?.value]);
  const submoduleIndex = useMemo(() => indexSubmodules(modules?.value), [modules?.value]);
  const stashIndex = useMemo(() => indexStashes(stashes?.value), [stashes?.value]);
  const results = useMemo(() => query ? filterSidebar(sortedTree, worktreeIndex, submoduleIndex, stashIndex, query, limit) : undefined,
    [sortedTree, worktreeIndex, submoduleIndex, stashIndex, query, limit]);
  const tree = results ?? sortedTree;
  const visibleWorktrees = results?.worktrees ?? worktrees?.value;
  const visibleModules = results?.submodules ?? modules?.value;
  const visibleStashes = results?.stashes ?? stashes?.value;
  const localNames = useMemo(() => new Set(info?.localBranches), [info]);
  const selection = useMemo(() => new Set([...selectedRevisions].filter(key => key.startsWith('refs/heads/'))
    .map(key => key.slice('refs/heads/'.length))), [selectedRevisions]);
  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const name of selection) {
      if (name === info?.branch || pins.has(name)) continue;
      for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) {
        const key = 'locals/' + name.slice(0, i);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }, [selection, pins, info?.branch]);
  const selectionTitle = `${selection.size} selected branches`;
  function selectionMenu(): MenuItem[][] {
    const targets: Record<BatchBranchAction, SelectedBranch[]> = { fastForward: [], push: [], delete: [] };
    for (const name of selection) {
      const state = branchStates.get('refs/heads/' + name)?.snapshot;
      if (!state) continue;
      const target = { name, tip: state.tip, upstream: state.upstream };
      if (state.sync) targets[state.sync].push(target);
      if (!state.checkedOut && name !== info?.branch) targets.delete.push(target);
    }
    function actionItems(action: BatchBranchAction, label: string): MenuItem[] {
      const branches = targets[action];
      if (!branches.length) return [];
      const count = branches.length === selection.size ? branches.length : `${branches.length} of ${selection.size}`;
      return [{ label: `${label} (${count})${action === 'delete' ? '…' : ''}`, disabled: busy, run: () => {
        void applySelection(action, branches).then(updated => {
          if (updated) setPins(new Set(updated));
        }).catch(() => {}); // The repository view displays errors.
      } }];
    }
    return [
      [...actionItems('fastForward', 'Fast-forward to upstream'), ...actionItems('push', 'Push to upstream')],
      [{ label: 'Copy selected branch names', run: () => copy([...selection].join('\n')) },
        { label: 'Clear selection', run: () => chooseRevisions([]) }],
      actionItems('delete', 'Delete local branches'),
    ];
  }
  function localBranchMenu(): MenuItem[][] {
    const merged = (info?.localBranches ?? []).filter(name =>
      canSelectMergedBranch(branchStates.get('refs/heads/' + name)) &&
      (!query || query === 'local branches' || name.toLowerCase().includes(query)));
    const selectionItems: MenuItem[] = [
      { label: `Select merged branches (${merged.length})`, disabled: !merged.length, run: () => {
        chooseRevisions(merged.map(name => 'refs/heads/' + name));
        if (!nodeOpen('locals')) flipNode('locals');
      } },
    ];
    if (selection.size === 1) selectionItems.push(
      { label: 'Copy selected branch names', run: () => copy([...selection].join('\n')) },
      { label: 'Clear selection', run: () => chooseRevisions([]) },
    );
    const sorting = (Object.keys(branchOrders) as BranchOrder[]).map(key => ({
      label: branchOrders[key], heading: key === 'alphabetical' ? 'Sort branches' : undefined,
      checked: order === key, run: () => { setOrder(key); saveLayout({ branchOrder: key }); },
    }));
    return [
      newBranchItems(info?.head, busy, createBranch),
      selectionItems,
      ...(selection.size > 1 ? selectionMenu() : []),
      sorting,
    ];
  }
  function togglePin(branch: string) {
    const next = new Set(pins);
    if (next.has(branch)) next.delete(branch);
    else next.add(branch);
    setPins(next);
    saveLayout({ pinnedBranches: [...next] });
  }
  function toggleNode(event: React.MouseEvent, key: string) {
    event.preventDefault();
    flipNode(key);
  }
  function flipNode(key: string) {
    const next = new Set(query ? search.collapsed : openNodes);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    if (query) {
      setSearch({ ...search, collapsed: next });
      return;
    }
    setOpenNodes(next);
    saveLayout({ expanded: [...next] });
  }
  const currentRemote = useMemo(() => upstreamRemote(info), [info]);
  const trackingBranches = useMemo(() => {
    const byUpstream = new Map<string, string[]>();
    for (const [name, upstream] of Object.entries(info?.localUpstreams ?? {})) {
      const names = byUpstream.get(upstream);
      if (names) names.push(name);
      else byUpstream.set(upstream, [name]);
    }
    return byUpstream;
  }, [info]);
  const head = info?.head;
  const activeCommit = selectedCommit ?? head;
  const showHead = head && !info?.branch &&
    (!query || 'head'.includes(query) || head.includes(query));
  const showLocals = !query || !!(tree.leading.length || tree.locals.length);
  const showRemotes = !query || !!tree.remotes.length;
  const showTags = !query || !!tree.tags.length;
  const createWorktreeItem: MenuItem = { label: 'Create Worktree…', run: createWorktree, disabled: busy };
  const addRemoteItem: MenuItem = { label: 'Add remote…', disabled: busy, run: addRemote };
  const newTagItem: MenuItem = { label: 'New tag…', disabled: busy || !info?.head, run: () => { if (info?.head) createTag(info.head); } };
  const showWorktreeSection = !query || !worktrees?.value || !!visibleWorktrees?.length;
  const showStashes = !query || query === 'stashes' || !!visibleStashes?.length;
  const noMatches = query && info && worktrees?.value && modules?.value && !showWorktreeSection &&
    !showLocals && !showRemotes && !showTags && !showHead && !visibleModules?.length && !showStashes && !!stashes;
  function branchRow(branch: string, label: string, remote?: string) {
    const ref = remote ? remote + '/' + branch : branch;
    const current = !remote && branch === info?.branch;
    const worktree = !remote ? worktrees?.value?.find(entry => !entry.detachedHead && entry.revision === branch) : undefined;
    const state = !remote ? branchStates.get('refs/heads/' + branch) : undefined;
    const permission = localBranchActions(info, branch, state?.snapshot, remoteActions, remoteWebsites);
    const pinned = !remote && pins.has(branch);
    const key = (remote ? 'refs/remotes/' : 'refs/heads/') + ref;
    const hash = info!.branchTips[key];
    const matchesCommit = hash === activeCommit;
    const marked = selectedRevisions.has(key);
    const reveal = () => chooseRevision(key, false);
    const tracking = remote ? trackingBranches.get('refs/remotes/' + ref) ?? [] : [];
    const checkoutLocal = (name: string, pullFrom?: string): MenuItem => ({
      label: pullFrom ? checkoutAndPullLabel(name, pullFrom, info?.remotes ?? [])
        : remote ? 'Check out ' + name + ' (tracks ' + branchDestination(name, ref, info?.remotes ?? []) + ')' : 'Check out',
      disabled: busy || name === info?.branch || branchStates.get('refs/heads/' + name)?.kind === 'occupied',
      disabledReason: busy ? 'Another Git operation is running.' : name === info?.branch ? 'This branch is already checked out.'
        : 'This branch is checked out in another worktree. Open that worktree instead.',
      run: () => execute(pullFrom ? { kind: 'checkout', branch: name, pull: true } : { kind: 'checkout', branch: name }),
    });
    const localUpstream = !remote && !current ? branchUpstreamLabel(info, branch) : undefined;
    const checkouts = remote ? tracking.map(name => checkoutLocal(name)) : [checkoutLocal(branch)];
    // Menu only: double-clicking a branch should still just check it out.
    const checkoutItems = localUpstream ? [...checkouts, checkoutLocal(branch, localUpstream)] : checkouts;
    const createTracking: MenuItem = {
      label: 'Create ' + branch + ' tracking ' + branchDestination(branch, ref, info?.remotes ?? []),
      run: () => execute({ kind: 'checkout', branch, remote }),
      disabled: busy || (!!remote && localNames.has(branch)),
    };
    function menuItems(): MenuItem[][] {
      if (!remote && marked && selection.size > 1) return selectionMenu();
      if (!marked && selection.size) { selectionAnchor.current = key; chooseRevisions([key]); }

      const inspect = [
        ...comparisonItems(hash, key),
        { label: 'Show commit in graph', run: reveal },
        { label: 'Copy branch name', run: () => copy(ref) },
      ];
      const sync: MenuItem[] = [];
      const integrate = integrationItems(hash, key);
      if (remote) {
        const pr = [available({ label: 'Create PR…', run: () => pullRequest(branch, remote, false, true) },
          remotePullRequestAction(info!, remote, branch, remoteActions, remoteWebsites), busy)];
        const switches = [...checkouts];
        if (!tracking.includes(branch)) switches.push(createTracking);
        const currentLocal = info?.branch;
        const tracksCurrent = !!currentLocal && tracking.includes(currentLocal);
        if (tracksCurrent) {
          const actions = localBranchActions(info, currentLocal, branchStates.get('refs/heads/' + currentLocal)?.snapshot, remoteActions, remoteWebsites);
          sync.push(available({ label: pullLabel(currentLocal!, ref, info?.remotes ?? []),
            run: () => execute({ kind: 'pull', branch: currentLocal }) }, actions.pull, busy));
        }
        for (const localName of tracking) {
          const actions = localBranchActions(info, localName, branchStates.get('refs/heads/' + localName)?.snapshot, remoteActions, remoteWebsites);
          sync.push(available({ label: pushLabel('Push', localName, ref, info?.remotes ?? []),
            run: () => execute({ kind: 'push', branch: localName }) }, actions.push, busy));
          if (actions.forcePush.enabled) sync.push(available({ label: pushLabel('Force push', localName, ref, info?.remotes ?? []),
            run: () => execute({ kind: 'push', branch: localName, force: true }) }, actions.forcePush, busy));
        }
        const create = newBranchItems(hash, busy, createBranch);
        return tracksCurrent ? [sync, pr, integrate, switches, create, inspect] : [switches, create, integrate, sync, pr, inspect];
      }

      const upstream = branchUpstreamLabel(info, branch);
      const pushUpstream = branchUpstreamLabel(info, branch, true);
      const snapshot = state?.snapshot;
      if (snapshot?.sync === 'fastForward') {
        const target = { name: branch, tip: snapshot.tip, upstream: snapshot.upstream };
        sync.push({ label: 'Fast-forward to ' + branchDestination(branch, snapshot.upstream, info?.remotes ?? []), disabled: busy,
          run: () => { void applySelection('fastForward', [target]).catch(() => {}); } });
      }
      if (upstream) {
        if (current) sync.push(available({ label: pullLabel(branch, upstream, info?.remotes ?? [], true),
          run: () => execute({ kind: 'pull', branch }) }, permission.pull, busy));
        sync.push(available({ label: pushLabel('Push', branch, pushUpstream ?? upstream, info?.remotes ?? [], true),
          run: () => execute({ kind: 'push', branch }) }, permission.push, busy));
        if (permission.forcePush.enabled) sync.push(available({ label: pushLabel('Force push', branch, pushUpstream ?? upstream, info?.remotes ?? [], true),
          run: () => execute({ kind: 'push', branch, force: true }) }, permission.forcePush, busy));
        sync.push(available({ label: 'Push and create PR…', run: () => pullRequest(branch, undefined, true) }, permission.pushAndCreatePullRequest, busy),
          available({ label: 'Create PR…', run: () => pullRequest(branch) }, permission.createPullRequest, busy));
      } else {
        for (const destination of info?.remotes ?? []) {
          sync.push(available({ label: 'Publish to ' + destination,
            run: () => execute({ kind: 'push', branch, remote: destination }) }, permission.publish(destination), busy));
          sync.push(available({ label: 'Publish to ' + destination + ' and create PR…',
            run: () => pullRequest(branch, destination, true) }, permission.publishAndCreatePullRequest(destination), busy));
        }
      }
      const edit = (action: 'rename' | 'delete' | 'tracking') => {
        void editBranch(action, branch, hash).then(updated => {
          if (updated) setPins(new Set(updated));
        }).catch(() => {}); // The repository view displays Git errors.
      };
      return [
        current ? [...sync, ...checkouts] : [...checkoutItems, ...sync],
        newBranchItems(hash, busy, createBranch),
        integrate,
        inspect,
        [{ label: pinned ? 'Unpin branch' : 'Pin branch', disabled: busy, run: () => togglePin(branch) },
          { label: upstream ? 'Change tracking reference…' : 'Set tracking reference…', run: () => edit('tracking'), disabled: busy },
          { label: 'Rename branch…', run: () => edit('rename'), disabled: busy }],
        [{ label: 'Delete branch…', run: () => edit('delete'), disabled: busy || current || state?.kind === 'occupied' }],
      ];
    }
    return (
      <button
        key={ref}
        {...navigation.row(key, label)} data-revision-key={key}
        className={'branch-row' + (current ? ' current' : '') + (matchesCommit && !marked ? ' related-branch' : '') + (marked ? ' selected marked-branch' : '')}
        aria-selected={marked} aria-current={current ? 'true' : undefined}
        title={[ref, state?.description, state?.missing, worktree && (worktree.prunable
          ? 'Worktree folder is unavailable' : 'Double-click to open in a new VS Code window')].filter(Boolean).join('\n')}
        {...menus.bindings(!remote && marked && selection.size > 1 ? selectionTitle : ref, menuItems)}
        onClick={event => {
          if (event.detail < 2) selectRevision(event, event.currentTarget);
        }}
        onDoubleClick={event => {
          if (event.ctrlKey || event.metaKey) return;
          if (worktree) {
            if (!worktree.prunable) openWorktree(worktree.path);
            return;
          }
          if (busy) return;
          if (checkouts.length > 1) menus.show(event.currentTarget, ref, [checkouts]);
          else if (!checkouts.length) createTracking.run();
          else if (!checkouts[0].disabled) checkouts[0].run();
        }}
      >
        {state ? <BranchStateIcon status={state} /> : <span aria-hidden="true">⑂</span>}
        <span className={state?.kind === 'unmerged' ? 'state-unmerged' : undefined}>{label}</span>
        <MissingUpstream message={state?.missing} />
        {state && <TrackingCounts state={state.snapshot} />}
        {pinned && <small>Pinned</small>}
        {current && <small>HEAD</small>}
      </button>
    );
  }
  function renderBranches(nodes: BranchNode[], parentKey: string, remote?: string): React.ReactNode {
    return nodes.map(node => {
      if (!node.children) return branchRow(node.name, node.label, remote);
      const key = parentKey + '/' + node.label;
      return (
        <details key={key} open={nodeOpen(key)}>
          <summary {...navigation.row(key, node.label, nodeOpen(key))} onClick={e => toggleNode(e, key)}>{node.label}{(folderCounts.get(key) ?? 0) > 1 && <small> · {folderCounts.get(key)} selected</small>}</summary>
          {nodeOpen(key) && <div className="tree-children">{renderBranches(node.children, key, remote)}</div>}
        </details>
      );
    });
  }

  function renderTags(nodes: BranchNode[], parentKey = 'tags'): React.ReactNode {
    return nodes.map(node => {
      const key = parentKey + '/' + node.label;
      if (node.children) return <details key={key} open={nodeOpen(key)}>
        <summary {...navigation.row(key, node.label, nodeOpen(key))} onClick={event => toggleNode(event, key)}>{node.label}</summary>
        {nodeOpen(key) && <div className="tree-children">{renderTags(node.children, key)}</div>}
      </details>;
      const ref = 'refs/tags/' + node.name;
      const hash = info!.tags[node.name];
      const selected = selectedRevisions.has(ref);
      return <button key={ref} {...navigation.row(ref, node.label)} data-revision-key={ref}
        className={'branch-row' + (selected ? ' selected' : hash === activeCommit ? ' related-branch' : '')} aria-selected={selected}
        title={ref + '\n' + hash} onClick={event => selectRevision(event, event.currentTarget)}
        {...menus.bindings(ref, [
          [{ label: 'Show commit in graph', run: () => chooseRevision(ref, false) }],
          newBranchItems(hash, busy, createBranch),
          comparisonItems(hash, ref),
          [{ label: 'Delete local tag…', disabled: busy, run: () => deleteTag(ref, hash) }],
          [{ label: 'Copy tag name', run: () => copy(node.name) }, { label: 'Copy commit hash', run: () => copy(hash) }],
        ])}>
        <span aria-hidden="true">◇</span><span>{node.label}</span>
      </button>;
    });
  }

  const visibleRefs = new Set<string>();
  function collect(nodes: BranchNode[], parentKey: string, prefix: string) {
    for (const node of nodes) {
      if (!node.children) visibleRefs.add(prefix + node.name);
      else if (nodeOpen(parentKey + '/' + node.label)) collect(node.children, parentKey + '/' + node.label, prefix);
    }
  }
  if (nodeOpen('locals')) { collect(tree.leading, 'locals', 'refs/heads/'); collect(tree.locals, 'locals', 'refs/heads/'); }
  if (nodeOpen('remotes')) for (const remote of tree.remotes) {
    const key = 'remotes/' + encodeURIComponent(remote.name);
    if (nodeOpen(key)) collect(remote.children, key, 'refs/remotes/' + remote.name + '/');
  }
  if (nodeOpen('tags')) collect(tree.tags, 'tags', 'refs/tags/');
  const selectedRefs = [...selectedRevisions].filter(ref => ref.startsWith('refs/'));
  const hiddenSelections = selectedRefs.filter(ref => !visibleRefs.has(ref)).length;

  return (
    <aside className={expanded ? 'expanded' : ''}>
      <nav aria-label="Repository views">
        <button aria-pressed={!local} className={!local ? 'active' : ''} onClick={() => setLocal(false)}>
          History
        </button>
        <button aria-pressed={local} className={local ? 'active' : ''} onClick={() => setLocal(true)}>
          Local Changes <small>{changeCount}</small>
        </button>
        <button className="sidebar-toggle" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          Branches ▾
        </button>
      </nav>
      <div className="refs">
        <input className="tree-filter" type="search" aria-label="Filter repository tree" placeholder="Filter tree…"
          onChange={e => changeFilter(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Escape' && e.currentTarget.value) {
              e.preventDefault();
              e.currentTarget.value = '';
              changeFilter('');
            }
            if (e.key === 'ArrowDown') { e.preventDefault(); navigation.focusFirst(); }
          }} />
        {(selectedRefs.length > 1 || hiddenSelections > 0) && <div className="tree-selection-summary" role="status">
          <span>{selectedRefs.length} selected{hiddenSelections > 0 ? ` · ${hiddenSelections} hidden` : ''}</span>
          <button onClick={() => chooseRevisions([])}>Clear</button>
        </div>}
        <div role="tree" aria-label="Repository history" aria-multiselectable="true" ref={navigation.root} {...navigation.handlers}>
        {showWorktreeSection && <div className="section-group"><details className="tree-section" open={showWorktrees}>
          <summary {...navigation.row('worktrees:collapsed', 'Worktrees', showWorktrees)} {...menus.bindings('Worktrees', [[createWorktreeItem]])}
            onClick={e => toggleNode(e, 'worktrees:collapsed')}>Worktrees</summary>
          {showWorktrees && <div className="tree-children">
            {worktrees?.error ? <StatusMessage message={worktrees.error} /> : !worktrees?.value || !visibleWorktrees
              ? <p className="empty">Loading worktrees…</p>
              : visibleWorktrees.map(entry => {
                const open = () => { if (!entry.prunable) openWorktree(entry.path); };
                return <button key={entry.path} {...navigation.row('worktree:' + entry.path, entry.name)} className={'worktree-row' + (entry.current ? ' current' : '')}
                  title={entry.path + '\n' + entry.revision + (entry.prunable ? '\nWorktree folder is unavailable' : '\nDouble-click to open in a new VS Code window')}
                  {...menus.bindings(entry.name, [
                    [{ label: 'Open in New Window', disabled: entry.prunable, run: open }],
                    [{ label: 'Delete Worktree…', disabled: busy || entry.main || entry.current || entry.locked, run: () => deleteWorktree(entry.path) }],
                  ])}
                  onDoubleClick={open} onClick={e => { if (e.detail === 0) open(); }}>
                  <span>{entry.name}</span>
                  <small>{[entry.current && 'Current', entry.main && 'Main', entry.locked && 'Locked', entry.prunable && 'Unavailable', entry.revision].filter(Boolean).join(' · ')}</small>
                </button>;
              })}
          </div>}
        </details><SectionAdd item={createWorktreeItem} /></div>}
        {noMatches && <p className="empty" role="status">No matching items</p>}
        {activity?.error && <StatusMessage message={activity.error} />}
        {error ? (
          <StatusMessage message={error} />
        ) : !info ? (
          <p className="empty">Loading branches…</p>
        ) : (
          <>
            {showHead && (
              <button {...navigation.row(head, 'HEAD')} data-revision-key={head} className={'branch-row' + (selectedRevisions.has(head) ? ' selected' : '')}
                aria-selected={selectedRevisions.has(head)} title={'Show HEAD at ' + head}
                onClick={event => selectRevision(event, event.currentTarget)}>
                <span aria-hidden="true">●</span><span>HEAD</span><small>{head.slice(0, 8)}</small>
              </button>
            )}
            {showLocals && <div className="section-group"><details className="tree-section" open={nodeOpen('locals')}>
              <summary {...navigation.row('locals', 'Local branches', nodeOpen('locals'))} {...menus.bindings(selection.size > 1 ? selectionTitle : 'Local branches', localBranchMenu)} onClick={e => toggleNode(e, 'locals')}>
                Local branches{selection.size > 1 && <small> · {selection.size} selected</small>}
              </summary>
              <div className="tree-children">
                {nodeOpen('locals') && <>
                  {renderBranches(tree.leading, 'locals')}
                  {renderBranches(tree.locals, 'locals')}
                </>}
                {!info.localBranches.length && <p className="empty">No local branches</p>}
              </div>
            </details><SectionAdd item={newBranchItems(info.head, busy, createBranch)[1]} /></div>}
            {showRemotes && <div className="section-group"><details className="tree-section" open={nodeOpen('remotes')}>
              <summary
                {...navigation.row('remotes', 'Remotes', nodeOpen('remotes'))}
                {...menus.bindings('Remotes', [[addRemoteItem], [fetchAllAction(execute, busy || !info.remotes.length)]])}
                onClick={e => toggleNode(e, 'remotes')}
              >Remotes</summary>
              <div className="tree-children">
                {nodeOpen('remotes') && tree.remotes.map(({ name: remote, children }) => {
                  const key = 'remotes/' + encodeURIComponent(remote);
                  const website = Object.hasOwn(remoteWebsites ?? {}, remote) ? remoteWebsites![remote] : undefined;
                  const openWebsite: MenuItem[] = website
                    ? [{ label: 'Open on ' + website.provider, run: () => openRemote(remote) }] : [];
                  const items: MenuItem[] = [
                    { label: 'Fetch ' + remote, run: () => execute({ kind: 'fetch', remote }), disabled: busy },
                  ];
                  const currentActions = localBranchActions(info, info.branch, info.branch ? branchStates.get('refs/heads/' + info.branch)?.snapshot : undefined, remoteActions, remoteWebsites);
                  if (info.branch && (!info.upstream || currentRemote === remote))
                    items.push(available({
                      label: info.upstream
                        ? pushLabel('Push', info.branch, info.localUpstreams[info.branch] ?? info.upstream, info.remotes)
                        : 'Publish ' + info.branch + ' to ' + remote,
                      run: () =>
                        info.branch &&
                        execute({
                          kind: 'push',
                          branch: info.branch,
                          remote: info.upstream ? undefined : remote,
                        }),
                    }, info.upstream ? currentActions.push : currentActions.publish(remote), busy));
                  return (
                    <details key={remote} open={nodeOpen(key)}>
                      <summary {...navigation.row(key, remote, nodeOpen(key))} {...menus.bindings(remote, [openWebsite, items, [{ label: 'Copy remote name', run: () => copy(remote) }],
                        [{ label: 'Remove remote…', disabled: busy, run: () => removeRemote(remote) }]])}
                        onClick={e => toggleNode(e, key)}>
                        <span className="remote-heading">
                          <span className="remote-name" title={remote}>{remote}</span>
                        </span>
                      </summary>
                      <div className="tree-children">
                        {nodeOpen(key) && renderBranches(children, key, remote)}
                        {!children.length && <small className="remote-empty">No remote branches</small>}
                      </div>
                    </details>
                  );
                })}
                {!info.remotes.length && <p className="empty">No remotes configured</p>}
              </div>
            </details><SectionAdd item={addRemoteItem} /></div>}
            {showTags && <div className="section-group"><details className="tree-section" open={nodeOpen('tags')}>
              <summary {...navigation.row('tags', 'Tags', nodeOpen('tags'))}
                {...menus.bindings('Tags', [[newTagItem]])} onClick={event => toggleNode(event, 'tags')}>Tags<small> · {Object.keys(info.tags).length}</small></summary>
              {nodeOpen('tags') && <div className="tree-children">
                {renderTags(tree.tags)}
                {!Object.keys(info.tags).length && <p className="empty">No tags</p>}
              </div>}
            </details><SectionAdd item={newTagItem} /></div>}
            {showStashes && <div className="section-group"><details className="tree-section" open={nodeOpen('stashes')}>
              <summary {...navigation.row('stashes', 'Stashes', nodeOpen('stashes'))} onClick={e => toggleNode(e, 'stashes')}
                {...menus.bindings('Stashes', [[newStash]])}>
                Stashes{stashes?.value && <small> · {stashes.value.length}</small>}
              </summary>
              {nodeOpen('stashes') && <div className="tree-children">
                {stashes?.error ? <StatusMessage message={stashes.error} /> : !visibleStashes ? <p className="empty">Loading stashes…</p>
                  : !visibleStashes.length ? <p className="empty">No stashes</p>
                  : visibleStashes.map(entry => {
                    const ref = `stash@{${entry.index}}`;
                    const inspect = () => inspectStash(entry);
                    const selected = selectedStash?.index === entry.index && selectedStash.oid === entry.oid;
                    return <button key={ref} {...navigation.row(ref, stashTreeLabel(entry.message))} className={'stash-row' + (selected ? ' selected' : '')} aria-selected={selected}
                      title={ref + ' · ' + entry.message} onClick={inspect}
                      {...menus.bindings(ref, [
                        [{ label: 'Apply stash', run: () => editStash('apply', entry), disabled: busy },
                          { label: 'Pop stash', run: () => editStash('pop', entry), disabled: busy }],
                        [{ label: 'Inspect stash', run: inspect }, { label: 'Copy stash reference', run: () => copy(ref) }],
                        [{ label: 'Rename stash…', run: () => editStash('rename', entry), disabled: busy }],
                        [{ label: 'Delete stash…', run: () => editStash('delete', entry), disabled: busy }],
                      ])}>{stashTreeLabel(entry.message)}</button>;
                  })}
              </div>}
            </details>
<SectionAdd item={newStash} /></div>}
            {modules?.error && <StatusMessage message={modules.error} />}
            {!!visibleModules?.length && <details className="tree-section" open={nodeOpen('submodules')}>
              <summary {...navigation.row('submodules', 'Submodules', nodeOpen('submodules'))} onClick={e => toggleNode(e, 'submodules')}>Submodules</summary>
              {nodeOpen('submodules') && <div className="tree-children">
                <PathTree entries={visibleModules} renderFolder={(name, path, contents) => {
                  const key = 'submodules/' + path;
                  return <details key={key} open={nodeOpen(key)}>
                    <summary {...navigation.row(key, name, nodeOpen(key))} title={path} onClick={e => toggleNode(e, key)}>{name}</summary>
                    {nodeOpen(key) && <div className="tree-children">{contents()}</div>}
                  </details>;
                }}>{(module, name) => <button key={module.path} {...navigation.row('submodule:' + module.path, name)}
                  disabled={!module.initialized}
                  {...menus.bindings(module.path, [submoduleActions(module, openSubmodule)])}
                  title={module.initialized ? 'Double-click to open ' + module.path : module.path + ' (uninitialized)'}
                  onDoubleClick={() => openSubmodule(module.path)}
                  onClick={e => { if (e.detail === 0) openSubmodule(module.path); }}>
                  {name}{!module.initialized && <small> (uninitialized)</small>}
                </button>}</PathTree>
              </div>}
            </details>}
          </>
        )}
        </div>
        {results?.more && <button className="more-matches"
          onClick={() => setSearch({ ...search, limit: limit + filterPageSize })}>Show more matches</button>}
      </div>
    </aside>
  );
}
