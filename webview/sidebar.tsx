import React, { useMemo, useState } from 'react';
import type { Operation, RepositoryInfo, SidebarChange, SidebarLayout } from '../src/types';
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
}: Actions & { root: string; refresh: () => void }) {
  const remotes = info?.remotes ?? [];
  const branch = info?.branch;
  const fetchItems: MenuItem[] = remotes.map((remote) => ({
    label: 'Fetch ' + remote,
    run: () => execute({ kind: 'fetch', remote }),
    disabled: busy,
  }));
  if (remotes.length > 1) fetchItems.unshift(fetchAllAction(execute, busy));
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
    ...fetchItems,
    pullItem,
    ...pushItems,
    { label: 'Refresh repository', run: refresh },
    { label: 'Copy repository path', run: () => copy(root) },
  ];
  const button = (text: string, items: MenuItem[]) => (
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
        else menus.show(e.currentTarget, text, items);
      }}
    >
      {text}
      {items.length > 1 ? ' ▾' : ''}
    </button>
  );
  return (
    <div
      className="repo-tools"
      role="toolbar"
      aria-label="Repository actions"
      {...menus.bindings(root, context)}
    >
      <strong title={branch || 'Detached HEAD'}>{info ? branch || 'Detached HEAD' : 'Repository'}</strong>
      {info?.upstream && <span title="Tracking branch">{info.upstream}</span>}
      {button('Fetch', fetchItems)}
      {button('Pull', [pullItem])}
      {button('Push', pushItems)}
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

// Keep the full Git name on leaves. Only the displayed label is shortened.
interface BranchFolder {
  folders: Map<string, BranchFolder>;
  branches: { label: string; name: string }[];
}

function branchTree(names: string[]): BranchFolder {
  const root: BranchFolder = { folders: new Map(), branches: [] };
  for (const name of names) {
    const parts = name.split('/');
    const label = parts.pop()!;
    let parent = root;
    for (const segment of parts) {
      let child = parent.folders.get(segment);
      if (!child) {
        child = { folders: new Map(), branches: [] };
        parent.folders.set(segment, child);
      }
      parent = child;
    }
    parent.branches.push({ label, name });
  }
  return root;
}

export function Sidebar({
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
  local,
  setLocal,
  changeCount,
}: Actions & {
  error?: string;
  initialLayout: SidebarLayout;
  saveLayout: (change: SidebarChange) => void;
  history: (hash: string) => void;
  selectedCommit?: string | null;
  local: boolean;
  setLocal: (local: boolean) => void;
  changeCount: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openNodes, setOpenNodes] = useState(() => new Set(initialLayout.expanded));
  const [pins, setPins] = useState(() => new Set(initialLayout.pinnedBranches));
  const localBranches = info?.localBranches;
  const locals = useMemo(() => {
    const pinned: string[] = [];
    const unpinned: string[] = [];
    for (const branch of localBranches ?? []) {
      if (pins.has(branch)) pinned.push(branch);
      else unpinned.push(branch);
    }
    return { pinned, tree: branchTree(unpinned) };
  }, [localBranches, pins]);
  function togglePin(branch: string) {
    const next = new Set(pins);
    if (next.has(branch)) next.delete(branch);
    else next.add(branch);
    setPins(next);
    saveLayout({ pinnedBranches: [...next] });
  }
  function toggleNode(event: React.MouseEvent, key: string) {
    event.preventDefault();
    const next = new Set(openNodes);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpenNodes(next);
    saveLayout({ expanded: [...next] });
  }
  const currentRemote = upstreamRemote(info);
  const tips = useMemo(() => new Set([
    ...(info?.localBranches.map(branch => info.branchTips['refs/heads/' + branch]) ?? []),
    ...(info?.remoteBranches.map(({ remote, branch }) => info.branchTips['refs/remotes/' + remote + '/' + branch]) ?? []),
  ]), [info]);
  const head = info?.head;
  const activeCommit = selectedCommit ?? head;
  const showHead = head && (!tips.has(head) || (activeCommit && !tips.has(activeCommit)));
  function branchRow(branch: string, label: string, remote?: string) {
    const ref = remote ? remote + '/' + branch : branch;
    const current = !remote && branch === info?.branch;
    const pinned = !remote && pins.has(branch);
    const hash = info!.branchTips[(remote ? 'refs/remotes/' : 'refs/heads/') + ref];
    const matchesCommit = hash === activeCommit;
    const reveal = () => history(hash);
    const items: MenuItem[] = [
      { label: 'Show commit in graph', run: reveal },
      { label: 'Copy branch name', run: () => copy(ref) },
    ];
    if (remote && info) {
      const tracking = info.localBranches.filter(
        (localName) =>
          Object.hasOwn(info.localUpstreams, localName) && info.localUpstreams[localName] === ref,
      );
      for (const localName of tracking) {
        const checkedOut = localName === info.branch;
        items.push(
          {
            label: 'Check out ' + localName + ' (tracks ' + ref + ')',
            disabled: busy || checkedOut,
            run: () => execute({ kind: 'checkout', branch: localName }),
          },
          {
            label: 'Push ' + localName + ' to ' + ref,
            disabled: busy,
            run: () => execute({ kind: 'push', branch: localName }),
          },
        );
        if (checkedOut)
          items.push({
            label: 'Pull ' + ref + ' into ' + localName,
            disabled: busy,
            run: () => execute({ kind: 'pull', branch: localName }),
          });
      }
      if (!tracking.includes(branch))
        items.push({
          label: 'Create ' + branch + ' tracking ' + ref,
          disabled: busy || info.localBranches.includes(branch),
          run: () => execute({ kind: 'checkout', branch, remote }),
        });
    } else {
      items.unshift({
        label: 'Check out ' + branch,
        disabled: busy || current,
        run: () => execute({ kind: 'checkout', branch }),
      });
    }
    if (!remote && info) {
      items.push({ label: pinned ? 'Unpin branch' : 'Pin branch', run: () => togglePin(branch) });
      const upstream = Object.hasOwn(info.localUpstreams, branch) ? info.localUpstreams[branch] : null;
      if (current && upstream)
        items.push({
          label: 'Pull ' + upstream + ' into ' + branch,
          run: () => execute({ kind: 'pull', branch }),
          disabled: busy,
        });
      if (upstream)
        items.push({
          label: 'Push ' + branch + ' to ' + upstream,
          run: () => execute({ kind: 'push', branch }),
          disabled: busy,
        });
      else
        for (const destination of info.remotes)
          items.push({
            label: 'Publish ' + branch + ' to ' + destination,
            run: () => execute({ kind: 'push', branch, remote: destination }),
            disabled: busy,
          });
    }
    return (
      <button
        key={ref}
        className={'branch-row' + (current ? ' current' : '') + (matchesCommit ? ' selected' : '')}
        aria-pressed={matchesCommit}
        title={ref + (current ? ' (current branch)' : '')}
        {...menus.bindings(ref, items)}
        onClick={reveal}
      >
        <span aria-hidden="true">{current ? '●' : '⑂'}</span>
        <span>{label}</span>
        {pinned && <small>Pinned</small>}
        {current && <small>HEAD</small>}
      </button>
    );
  }
  function renderFolder(folder: BranchFolder, parentKey: string, remote?: string): React.ReactNode {
    return (
      <>
        {Array.from(folder.folders, ([segment, child]) => {
          const key = parentKey + '/' + segment;
          return (
            <details key={segment} open={openNodes.has(key)}>
              <summary onClick={e => toggleNode(e, key)}>{segment}</summary>
              {openNodes.has(key) && <div className="tree-children">{renderFolder(child, key, remote)}</div>}
            </details>
          );
        })}
        {folder.branches.map(({ name, label }) => branchRow(name, label, remote))}
      </>
    );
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
            <details className="tree-section" open={openNodes.has('locals')}>
              <summary onClick={e => toggleNode(e, 'locals')}>Local branches</summary>
              <div className="tree-children">
                {openNodes.has('locals') && <>
                  {locals.pinned.map(branch => branchRow(branch, branch))}
                  {renderFolder(locals.tree, 'locals')}
                </>}
                {!info.localBranches.length && <p className="empty">No local branches</p>}
              </div>
            </details>
            <details className="tree-section" open={openNodes.has('remotes')}>
              <summary
                {...menus.bindings('Remotes', [fetchAllAction(execute, busy || !info.remotes.length)])}
                onClick={e => toggleNode(e, 'remotes')}
              >Remotes</summary>
              <div className="tree-children">
                {openNodes.has('remotes') && info.remotes.map((remote) => {
                  const key = 'remotes/' + encodeURIComponent(remote);
                  const branches = info.remoteBranches.filter((b) => b.remote === remote);
                  const items: MenuItem[] = [
                    { label: 'Fetch ' + remote, run: () => execute({ kind: 'fetch', remote }), disabled: busy },
                    { label: 'Copy remote name', run: () => copy(remote) },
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
                    <details key={remote} open={openNodes.has(key)}>
                      <summary {...menus.bindings(remote, items)} onClick={e => toggleNode(e, key)}>{remote}</summary>
                      <div className="tree-children">
                        {openNodes.has(key) && renderFolder(branchTree(branches.map((b) => b.branch)), key, remote)}
                        {!branches.length && <small className="remote-empty">No remote branches</small>}
                      </div>
                    </details>
                  );
                })}
                {!info.remotes.length && <p className="empty">No remotes configured</p>}
              </div>
            </details>
          </>
        )}
      </div>
    </aside>
  );
}
