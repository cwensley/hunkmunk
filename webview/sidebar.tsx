import React, { startTransition, useMemo, useState } from 'react';
import { branchOrders, type BatchBranchAction, type BranchOrder, type Operation, type RepositoryInfo, type SelectedBranch, type LayoutChange, type RepositoryLayout, type StashAction, type StashEntry, type Submodule } from '../src/types';
import { buildBranchTree, type BranchNode } from './branchTree';
import { filterPageSize, filterSidebar, indexStashes, indexSubmodules, indexWorktrees, stashTreeLabel } from './sidebarFilter';
import { BranchStateIcon, canSelectMergedBranch, MissingUpstream, TrackingCounts, type BranchStatus } from './branchStatus';
import { useQuery } from './rpc';
import { PathTree } from './pathTree';
import type { Menus, MenuItem } from './menu';

export type Actions = {
  info?: RepositoryInfo;
  menus: Menus;
  busy: boolean;
  execute: (op: Operation) => void;
  copy: (text: string) => void;
};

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
  copy,
  root,
  refresh,
  newStash,
}: Actions & { root: string; refresh: () => void; newStash?: MenuItem }) {
  const remotes = info?.remotes ?? [];
  const branch = info?.branch;
  const remoteFetches: MenuItem[] = remotes.map((remote) => ({
    label: 'Fetch ' + remote,
    run: () => execute({ kind: 'fetch', remote }),
    disabled: busy,
  }));
  const primaryFetch = remotes.length > 1 ? [fetchAllAction(execute, busy)] : remoteFetches;
  const otherFetches = remotes.length > 1 ? remoteFetches : [];
  const pullItem = {
    label: 'Pull ' + (info?.upstream ?? 'upstream') + ' into ' + (branch ?? 'current branch'),
    run: () => branch && execute({ kind: 'pull', branch }),
    disabled: busy || !branch || !info?.upstream,
  };
  const pushItems = info?.upstream
    ? [
        {
          label: 'Push ' + branch + ' to ' + info.upstream,
          run: () => branch && execute({ kind: 'push', branch }),
          disabled: busy || !branch,
        },
      ]
    : remotes.map((remote) => ({
        label: 'Publish ' + branch + ' to ' + remote,
        run: () => branch && execute({ kind: 'push', branch, remote }),
        disabled: busy || !branch,
      }));
  const context = [
    [...primaryFetch, pullItem, ...pushItems],
    otherFetches,
    [{ label: 'Refresh repository', run: refresh }, { label: 'Copy repository path', run: () => copy(root) }],
  ];
  const button = (text: string, groups: MenuItem[][]) => {
    const items = groups.flat();
    return (
      <button
        disabled={!items.length || items.every((i) => i.disabled)}
        title={
          !items.length
            ? 'No configured remote'
            : items.length === 1
              ? items[0].label
              : text + ' to select a remote'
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
      {newStash && button(newStash.label, [[newStash]])}
      {button('Fetch', [primaryFetch, otherFetches])}
      {button('Pull', [[pullItem]])}
      {button('Push', [pushItems])}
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

export function Sidebar({
  stashes, newStash, editStash, inspectStash, selectedStash,
  createBranch,
  integrationItems,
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
  copy,
  history,
  selectedCommit,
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
  createBranch: (tip: string) => void;
  integrationItems: (target: string, ref?: string) => MenuItem[];
  createWorktree: () => void;
  openWorktree: (path: string) => void;
  deleteWorktree: (path: string) => void;
  openSubmodule: (path: string) => void;
  modules?: { value?: Submodule[]; error?: string };
  branchStates: Map<string, BranchStatus>;
  revision: number;
  error?: string;
  initialLayout: RepositoryLayout;
  saveLayout: (change: LayoutChange) => void;
  editBranch: (action: 'rename' | 'delete', branch: string, tip: string) => Promise<string[] | null>;
  applySelection: (action: BatchBranchAction, branches: SelectedBranch[]) => Promise<string[] | undefined>;
  history: (hash: string) => void;
  selectedCommit?: string | null;
  local: boolean;
  setLocal: (local: boolean) => void;
  changeCount: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openNodes, setOpenNodes] = useState(() => new Set(initialLayout.expanded));
  const [branchSelection, setBranchSelection] = useState<ReadonlySet<string>>(() => new Set());
  // Existing saved layouts predate Worktrees, so remember its collapsed state.
  const [search, setSearch] = useState({ query: '', limit: filterPageSize, collapsed: new Set<string>() });
  const { query, limit } = search;
  function changeFilter(text: string) {
    const next = text.trim().toLowerCase();
    if (branchSelection.size) setBranchSelection(new Set());
    startTransition(() => setSearch(previous => previous.query === next ? previous
      : { query: next, limit: filterPageSize, collapsed: new Set() }));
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
  const selection = useMemo(() => new Set([...branchSelection].filter(name => localNames.has(name))), [branchSelection, localNames]);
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
        { label: 'Clear selection', run: () => setBranchSelection(new Set()) }],
      actionItems('delete', 'Delete local branches'),
    ];
  }
  function localBranchMenu(): MenuItem[][] {
    if (selection.size > 1) return selectionMenu();
    const merged = (info?.localBranches ?? []).filter(name =>
      canSelectMergedBranch(branchStates.get('refs/heads/' + name)) &&
      (!query || query === 'local branches' || name.toLowerCase().includes(query)));
    const selectionItems: MenuItem[] = [
      { label: `Select merged branches (${merged.length})`, disabled: !merged.length, run: () => {
        setBranchSelection(new Set(merged));
        if (!nodeOpen('locals')) flipNode('locals');
      } },
    ];
    if (selection.size) selectionItems.push(
      { label: 'Copy selected branch names', run: () => copy([...selection].join('\n')) },
      { label: 'Clear selection', run: () => setBranchSelection(new Set()) },
    );
    const sorting = (Object.keys(branchOrders) as BranchOrder[]).map(key => ({
      label: branchOrders[key], heading: key === 'alphabetical' ? 'Sort branches' : undefined,
      checked: order === key, run: () => { setOrder(key); saveLayout({ branchOrder: key }); },
    }));
    return [
      [{ label: 'New branch…', disabled: busy || !info?.head, run: () => { if (info?.head) createBranch(info.head); } }],
      selectionItems,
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
  const tips = useMemo(() => new Set([
    ...(info?.localBranches.map(branch => info.branchTips['refs/heads/' + branch]) ?? []),
    ...(info?.remoteBranches.map(({ remote, branch }) => info.branchTips['refs/remotes/' + remote + '/' + branch]) ?? []),
  ]), [info]);
  const head = info?.head;
  const activeCommit = selectedCommit ?? head;
  const showHead = head && (!tips.has(head) || (activeCommit && !tips.has(activeCommit))) &&
    (!query || 'head'.includes(query) || head.includes(query));
  const showLocals = !query || !!(tree.leading.length || tree.locals.length);
  const showRemotes = !query || !!tree.remotes.length;
  const showWorktreeSection = !query || !worktrees?.value || !!visibleWorktrees?.length;
  const showStashes = !query || query === 'stashes' || !!visibleStashes?.length;
  const noMatches = query && info && worktrees?.value && modules?.value && !showWorktreeSection &&
    !showLocals && !showRemotes && !showHead && !visibleModules?.length && !showStashes && !!stashes;
  function branchRow(branch: string, label: string, remote?: string) {
    const ref = remote ? remote + '/' + branch : branch;
    const current = !remote && branch === info?.branch;
    const state = !remote ? branchStates.get('refs/heads/' + branch) : undefined;
    const pinned = !remote && pins.has(branch);
    const hash = info!.branchTips[(remote ? 'refs/remotes/' : 'refs/heads/') + ref];
    const matchesCommit = hash === activeCommit;
    const marked = !remote && selection.has(branch);
    const reveal = () => history(hash);
    const tracking = remote ? trackingBranches.get('refs/remotes/' + ref) ?? [] : [];
    const checkoutLocal = (name: string): MenuItem => ({
      label: 'Check out ' + name + (remote ? ' (tracks ' + ref + ')' : ''),
      disabled: busy || name === info?.branch,
      run: () => execute({ kind: 'checkout', branch: name }),
    });
    const checkouts = remote ? tracking.map(checkoutLocal) : [checkoutLocal(branch)];
    const createTracking: MenuItem = {
      label: 'Create ' + branch + ' tracking ' + ref,
      run: () => execute({ kind: 'checkout', branch, remote }),
      disabled: busy || (!!remote && localNames.has(branch)),
    };
    function menuItems(): MenuItem[][] {
      if (marked && selection.size > 1) return selectionMenu();
      if (!marked && selection.size) setBranchSelection(new Set());

      const inspect = [
        { label: 'Show commit in graph', run: reveal },
        { label: 'Copy branch name', run: () => copy(ref) },
      ];
      const sync: MenuItem[] = [];
      const integrate = integrationItems(hash, (remote ? 'refs/remotes/' : 'refs/heads/') + ref);
      if (remote) {
        const switches = [...checkouts];
        if (!tracking.includes(branch)) switches.push(createTracking);
        const currentLocal = info?.branch;
        const tracksCurrent = !!currentLocal && tracking.includes(currentLocal);
        if (tracksCurrent) {
          sync.push({ label: 'Pull ' + ref + ' into ' + currentLocal, disabled: busy,
            run: () => execute({ kind: 'pull', branch: currentLocal }) });
        }
        for (const localName of tracking) {
          sync.push({ label: 'Push ' + localName + ' to ' + ref, disabled: busy,
            run: () => execute({ kind: 'push', branch: localName }) });
        }
        return tracksCurrent ? [sync, integrate, switches, inspect] : [switches, integrate, sync, inspect];
      }

      const upstream = info && Object.hasOwn(info.localUpstreams, branch)
        ? info.localUpstreams[branch].replace(/^refs\/(remotes|heads)\//, '') : null;
      const snapshot = state?.snapshot;
      if (snapshot?.sync === 'fastForward') {
        const target = { name: branch, tip: snapshot.tip, upstream: snapshot.upstream };
        sync.push({ label: 'Fast-forward to ' + upstream, disabled: busy,
          run: () => { void applySelection('fastForward', [target]).catch(() => {}); } });
      }
      if (upstream) {
        if (current) sync.push({ label: 'Pull ' + upstream + ' into ' + branch, disabled: busy,
          run: () => execute({ kind: 'pull', branch }) });
        sync.push({ label: 'Push ' + branch + ' to ' + upstream, disabled: busy,
          run: () => execute({ kind: 'push', branch }) });
      } else {
        for (const destination of info?.remotes ?? []) {
          sync.push({ label: 'Publish ' + branch + ' to ' + destination, disabled: busy,
            run: () => execute({ kind: 'push', branch, remote: destination }) });
        }
      }
      const edit = (action: 'rename' | 'delete') => {
        void editBranch(action, branch, hash).then(updated => {
          if (updated) setPins(new Set(updated));
        }).catch(() => {}); // The repository view displays Git errors.
      };
      return [
        current ? [...sync, ...checkouts] : [...checkouts, ...sync],
        integrate,
        inspect,
        [{ label: pinned ? 'Unpin branch' : 'Pin branch', disabled: busy, run: () => togglePin(branch) },
          { label: 'Rename branch…', run: () => edit('rename'), disabled: busy }],
        [{ label: 'Delete branch…', run: () => edit('delete'), disabled: busy || current || state?.kind === 'occupied' }],
      ];
    }
    return (
      <button
        key={ref}
        className={'branch-row' + (current ? ' current' : '') + (matchesCommit ? ' selected' : '') + (marked ? ' marked-branch' : '')}
        aria-pressed={!remote && selection.size ? marked : matchesCommit}
        title={[ref, state?.description, state?.missing].filter(Boolean).join('\n')}
        {...menus.bindings(marked && selection.size > 1 ? selectionTitle : ref, menuItems)}
        onClick={event => {
          if (!remote && (event.metaKey || event.ctrlKey)) {
            const next = new Set(selection);
            if (marked) next.delete(branch); else next.add(branch);
            setBranchSelection(next);
          } else if (event.detail < 2) {
            if (selection.size) setBranchSelection(new Set());
            reveal();
          }
        }}
        onDoubleClick={event => {
          if (busy || event.ctrlKey || event.metaKey) return;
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
          <summary onClick={e => toggleNode(e, key)}>{node.label}{folderCounts.has(key) && <small> · {folderCounts.get(key)} selected</small>}</summary>
          {nodeOpen(key) && <div className="tree-children">{renderBranches(node.children, key, remote)}</div>}
        </details>
      );
    });
  }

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
          }} />
        {showWorktreeSection && <details className="tree-section" open={showWorktrees}>
          <summary {...menus.bindings('Worktrees', [[{ label: 'Create Worktree…', run: createWorktree, disabled: busy }]])}
            onClick={e => toggleNode(e, 'worktrees:collapsed')}>Worktrees</summary>
          {showWorktrees && <div className="tree-children">
            {worktrees?.error ? <p role="alert">{worktrees.error}</p> : !worktrees?.value || !visibleWorktrees
              ? <p className="empty">Loading worktrees…</p>
              : visibleWorktrees.map(entry => {
                const open = () => { if (!entry.prunable) openWorktree(entry.path); };
                return <button key={entry.path} className={'worktree-row' + (entry.current ? ' current' : '')}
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
        </details>}
        {noMatches && <p className="empty" role="status">No matching items</p>}
        {activity?.error && <p role="alert">{activity.error}</p>}
        {error ? (
          <p role="alert">{error}</p>
        ) : !info ? (
          <p className="empty">Loading branches…</p>
        ) : (
          <>
            {showHead && (
              <button className={'branch-row' + (head === activeCommit ? ' selected' : '')}
                aria-pressed={head === activeCommit} title={'Show HEAD at ' + head}
                onClick={() => history(head)}>
                <span aria-hidden="true">●</span><span>HEAD</span><small>{head.slice(0, 8)}</small>
              </button>
            )}
            {showLocals && <details className="tree-section" open={nodeOpen('locals')}>
              <summary {...menus.bindings(selection.size > 1 ? selectionTitle : 'Local branches', localBranchMenu)} onClick={e => toggleNode(e, 'locals')}>
                Local branches{selection.size > 0 && <small> · {selection.size} selected</small>}
              </summary>
              <div className="tree-children">
                {nodeOpen('locals') && <>
                  {renderBranches(tree.leading, 'locals')}
                  {renderBranches(tree.locals, 'locals')}
                </>}
                {!info.localBranches.length && <p className="empty">No local branches</p>}
              </div>
            </details>}
            {showRemotes && <details className="tree-section" open={nodeOpen('remotes')}>
              <summary
                {...menus.bindings('Remotes', [[fetchAllAction(execute, busy || !info.remotes.length)]])}
                onClick={e => toggleNode(e, 'remotes')}
              >Remotes</summary>
              <div className="tree-children">
                {nodeOpen('remotes') && tree.remotes.map(({ name: remote, children }) => {
                  const key = 'remotes/' + encodeURIComponent(remote);
                  const items: MenuItem[] = [
                    { label: 'Fetch ' + remote, run: () => execute({ kind: 'fetch', remote }), disabled: busy },
                  ];
                  if (info.branch && (!info.upstream || currentRemote === remote))
                    items.push({
                      label: info.upstream
                        ? 'Push ' + info.branch + ' to ' + info.upstream
                        : 'Publish ' + info.branch + ' to ' + remote,
                      run: () =>
                        info.branch &&
                        execute({
                          kind: 'push',
                          branch: info.branch,
                          remote: info.upstream ? undefined : remote,
                        }),
                      disabled: busy,
                    });
                  return (
                    <details key={remote} open={nodeOpen(key)}>
                      <summary {...menus.bindings(remote, [items, [{ label: 'Copy remote name', run: () => copy(remote) }]])} onClick={e => toggleNode(e, key)}>{remote}</summary>
                      <div className="tree-children">
                        {nodeOpen(key) && renderBranches(children, key, remote)}
                        {!children.length && <small className="remote-empty">No remote branches</small>}
                      </div>
                    </details>
                  );
                })}
                {!info.remotes.length && <p className="empty">No remotes configured</p>}
              </div>
            </details>}
            {showStashes && <div className="stash-section"><details className="tree-section" open={nodeOpen('stashes')}>
              <summary onClick={e => toggleNode(e, 'stashes')}
                {...menus.bindings('Stashes', [[newStash]])}>
                Stashes{stashes?.value && <small> · {stashes.value.length}</small>}
              </summary>
              {nodeOpen('stashes') && <div className="tree-children">
                {stashes?.error ? <p role="alert">{stashes.error}</p> : !visibleStashes ? <p className="empty">Loading stashes…</p>
                  : !visibleStashes.length ? <p className="empty">No stashes</p>
                  : visibleStashes.map(entry => {
                    const ref = `stash@{${entry.index}}`;
                    const inspect = () => inspectStash(entry);
                    const selected = selectedStash?.index === entry.index && selectedStash.oid === entry.oid;
                    return <button key={ref} className={'stash-row' + (selected ? ' selected' : '')} aria-pressed={selected}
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
              <button className="new-stash" aria-label="New stash" title={newStash.label}
                disabled={newStash.disabled} onClick={newStash.run}>+</button>
            </div>}
            {modules?.error && <p role="alert">{modules.error}</p>}
            {!!visibleModules?.length && <details className="tree-section" open={nodeOpen('submodules')}>
              <summary onClick={e => toggleNode(e, 'submodules')}>Submodules</summary>
              {nodeOpen('submodules') && <div className="tree-children">
                <PathTree entries={visibleModules} renderFolder={(name, path, contents) => {
                  const key = 'submodules/' + path;
                  return <details key={key} open={nodeOpen(key)}>
                    <summary title={path} onClick={e => toggleNode(e, key)}>{name}</summary>
                    {nodeOpen(key) && <div className="tree-children">{contents()}</div>}
                  </details>;
                }}>{(module, name) => <button key={module.path}
                  disabled={!module.initialized}
                  title={module.initialized ? 'Double-click to open ' + module.path : module.path + ' (uninitialized)'}
                  onDoubleClick={() => openSubmodule(module.path)}
                  onClick={e => { if (e.detail === 0) openSubmodule(module.path); }}>
                  {name}{!module.initialized && <small> (uninitialized)</small>}
                </button>}</PathTree>
              </div>}
            </details>}
          </>
        )}
        {results?.more && <button className="more-matches"
          onClick={() => setSearch({ ...search, limit: limit + filterPageSize })}>Show more matches</button>}
      </div>
    </aside>
  );
}
