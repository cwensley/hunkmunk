import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as git from './git';
import { Repositories } from './repositories';
import { branchActivity, branchDeletionStatus, editLocalBranch, localBranchStatus, operate, repositoryInfo, type BranchEdit } from './operations';
import { branchOrders, unmergedDeleteTarget, type BranchOrder, type Change, type Operation, type SidebarLayout } from './types';

function historyOrder(value: unknown) {
  if (value === undefined || value === 'date') return 'date';
  if (value === 'topological') return value;
  throw new Error('Choose a valid commit history order.');
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function commitHash(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) throw new Error('Select a valid commit.');
  return value;
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0') &&
    !path.isAbsolute(value) && !value.split(process.platform === 'win32' ? /[\\/]/ : '/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git');
}

function changeValue(value: unknown): Change {
  if (!record(value) || !validPath(value.path) || (value.oldPath !== undefined && !validPath(value.oldPath)) ||
    typeof value.status !== 'string' || !['commit','unstaged','staged','conflict'].includes(String(value.group))) {
    throw new Error('Select a changed file.');
  }
  return { path: value.path, status: value.status, oldPath: value.oldPath, group: value.group as Change['group'] };
}

function operationValue(value: unknown): Operation {
  if (!record(value)) throw new Error('Choose a Git action.');
  function name(value: unknown): string {
    if (typeof value !== 'string' || !value || value.startsWith('-') || value.includes('\0')) {
      throw new Error('Choose a valid branch or remote.');
    }
    return value;
  }
  switch (value.kind) {
    case 'fetchAll': return { kind: 'fetchAll' };
    case 'fetch': return { kind: 'fetch', remote: name(value.remote) };
    case 'pull': return { kind: 'pull', branch: value.branch === undefined ? undefined : name(value.branch) };
    case 'push': return {
      kind: 'push',
      branch: value.branch === undefined ? undefined : name(value.branch),
      remote: value.remote === undefined ? undefined : name(value.remote)
    };
    case 'checkout': return { kind: 'checkout', branch: name(value.branch), remote: value.remote === undefined ? undefined : name(value.remote) };
    case 'amend':
    case 'commit': {
      if (value.kind === 'amend' && value.message === undefined) {
        return { kind: 'amend', head: commitHash(value.head) };
      }
      if (typeof value.message !== 'string' || !value.message.trim() || value.message.includes('\0')) {
        throw new Error('Enter a commit message.');
      }
      return value.kind === 'amend'
        ? { kind: 'amend', head: commitHash(value.head), message: value.message }
        : { kind: 'commit', message: value.message };
    }
    default: throw new Error('Unknown Git action.');
  }
}

export function activate(context: vscode.ExtensionContext) {
  let panel: vscode.WebviewPanel | undefined;
  const groups = vscode.window.tabGroups;
  let recentGroups = [groups.activeTabGroup];
  context.subscriptions.push(groups.onDidChangeTabGroups(() => {
    const active = groups.activeTabGroup;
    recentGroups = [active, ...recentGroups.filter(group => group !== active && groups.all.includes(group))];
  }));
  const viewType = 'hunkmunk.repository';
  const assets = vscode.Uri.joinPath(context.extensionUri, 'dist');
  const options = { enableScripts: true, localResourceRoots: [assets] };

  function attach(view: vscode.WebviewPanel) {
    panel = view;
    view.webview.options = options;
    const webview = view.webview;
    let timer: NodeJS.Timeout | undefined;
    let closed = false;
    let allowed = new Set<string>();
    let all = false;
    let list = false;
    let worktree = false;
    const changedRoots = new Set<string>();
    const schedule = () => {
      if (closed) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void webview.postMessage({ event: 'refresh', all, list, worktree, roots: [...changedRoots] });
        all = list = worktree = false;
        changedRoots.clear();
      }, 180);
    };
    const refresh = () => { all = true; schedule(); };
    const listChanged = () => { list = true; schedule(); };
    const repositories = new Repositories();
    const ready = repositories.initialize(listChanged, root => {
      changedRoots.add(root);
      schedule();
    }).then(listChanged).catch(error => console.warn('Hunkmunk repository discovery:', error));
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const fileChanged = (uri: vscode.Uri) => {
      if (!uri.path.split('/').includes('.git')) {
        worktree = true;
        schedule();
      }
    };
    const listeners = [watcher, watcher.onDidCreate(fileChanged), watcher.onDidChange(fileChanged), watcher.onDidDelete(fileChanged),
      vscode.window.onDidChangeWindowState(state => { if (state.focused) refresh(); }),
      vscode.workspace.onDidChangeWorkspaceFolders(refresh)];
    async function dispatch(method: string, params: Record<string, unknown>) {
      if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace to access Git.');
      if (method === 'repos') {
        let roots = await repositories.roots();
        if (!roots.length) {
          await ready;
          roots = await repositories.roots();
        }
        allowed = new Set(roots);
        return { roots, preferred: context.workspaceState.get<string>('selectedRepository'), historyOrder: historyOrder(context.workspaceState.get('historyOrder')) };
      }
      const root = params.root;
      if (typeof root !== 'string' || !allowed.has(root)) throw new Error('Open a repository in this workspace.');
      switch (method) {
        case 'selectRepository': return context.workspaceState.update('selectedRepository', root);
        case 'setHistoryOrder': return context.workspaceState.update('historyOrder', historyOrder(params.order));
        case 'sidebarLayout': return {
          branchOrder: context.workspaceState.get<BranchOrder>('branchOrder', 'alphabetical'),
          expanded: context.workspaceState.get<string[]>('tree:' + root, ['locals', 'remotes']),
          pinnedBranches: context.workspaceState.get<string[]>('pinnedBranches:' + root, []),
          width: context.workspaceState.get<number>('sidebarWidth', 18),
        } satisfies SidebarLayout;
        case 'saveSidebar': {
          if (typeof params.branchOrder === 'string' && Object.hasOwn(branchOrders, params.branchOrder)) {
            return context.workspaceState.update('branchOrder', params.branchOrder);
          }
          if (Array.isArray(params.pinnedBranches) && params.pinnedBranches.every(branch => typeof branch === 'string')) {
            return context.workspaceState.update('pinnedBranches:' + root, params.pinnedBranches);
          }
          if (Array.isArray(params.expanded) && params.expanded.every(node => typeof node === 'string')) {
            return context.workspaceState.update('tree:' + root, params.expanded);
          }
          if (typeof params.width === 'number' && Number.isInteger(params.width) && params.width >= 12 && params.width <= 50) {
            return context.workspaceState.update('sidebarWidth', params.width);
          }
          throw new Error('Invalid sidebar preference.');
        }
        case 'recentHistory': return git.recentHistory(root);
        case 'history': {
          const limit = params.limit;
          if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('Invalid history limit.');
          if (params.offset !== undefined && typeof params.offset !== 'number') throw new Error('Invalid history offset.');
          return git.history(root, limit, params.target === undefined ? undefined : commitHash(params.target), params.offset, historyOrder(params.order));
        }
        case 'info': return repositoryInfo(root);
        case 'localBranchStatus': return localBranchStatus(root, params.head === null ? null : commitHash(params.head));
        case 'branchActivity': {
          if (params.order !== 'recent' && params.order !== 'commit') throw new Error('Invalid branch activity order.');
          return branchActivity(root, params.order);
        }
        case 'lastCommitMessage': return git.lastCommitMessage(root);
        case 'amendStaged': return git.amendStaged(root, commitHash(params.head));
        case 'operate': return operate(root, operationValue(params.op));
        case 'editLocalBranch': {
          const branch = params.branch;
          if (typeof branch !== 'string' || !branch || branch.includes('\0')) throw new Error('Choose a local branch.');
          const tip = commitHash(params.tip);
          let edit: BranchEdit;
          if (params.action === 'rename') {
            const newName = await vscode.window.showInputBox({
              title: `Rename local branch in ${path.basename(root)}`,
              prompt: `New name for ${branch}`,
              value: branch,
              validateInput: value => !value || value.startsWith('-') ? 'Enter a valid branch name.' : undefined,
            });
            if (newName === undefined || newName === branch) return null;
            edit = { kind: 'rename', newName };
          } else if (params.action === 'delete') {
            const status = await branchDeletionStatus(root, branch, tip);
            const target = unmergedDeleteTarget(status);
            const button = target ? 'Force Delete Branch' : 'Delete Branch';
            const message = target && !status.mergedIntoRemoteDefault ? `Force delete unmerged local branch “${branch}”?` : `Delete local branch “${branch}”?`;
            const details: string[] = [];
            if (status.mergedIntoRemoteDefault) details.push(`The fetched remote default branch ${status.mergedIntoRemoteDefault} contains this branch’s tip.`);
            if (target) details.push(status.mergedIntoRemoteDefault
              ? `Git requires force deletion because this branch is not fully merged into ${target}.`
              : `This branch is not fully merged into ${target}. Deleting it may lose commits reachable only from this branch.`);
            details.push(`${root}\nBranch tip: ${tip.slice(0, 8)}`);
            const answer = await vscode.window.showWarningMessage(message,
              { modal: true, detail: details.join('\n\n') }, button);
            if (answer !== button) return null;
            edit = { kind: 'delete', force: !!target, confirmedRemoteDefault: status.mergedIntoRemoteDefault };
          } else throw new Error('Choose a branch action.');
          if (closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await editLocalBranch(root, branch, tip, edit);
          const key = 'pinnedBranches:' + root;
          const pins = new Set(context.workspaceState.get<string[]>(key, []));
          if (pins.delete(branch)) {
            if (edit.kind === 'rename') pins.add(edit.newName);
            await context.workspaceState.update(key, [...pins]);
          }
          return [...pins];
        }
        case 'copy': {
          if (typeof params.text !== 'string') throw new Error('Choose text to copy.');
          return vscode.env.clipboard.writeText(params.text);
        }
        case 'status': return git.status(root);
        case 'files': return git.files(root, commitHash(params.hash));
        case 'diff': {
          const change = changeValue(params.change);
          const hash = change.group === 'commit' || (change.group === 'staged' && params.hash !== undefined)
            ? commitHash(params.hash) : undefined;
          return git.diff(root, change, hash);
        }
        case 'stage':
        case 'unstage': return git.mutate(root, method, params.change === undefined ? undefined : changeValue(params.change),
          params.amendHead === undefined ? undefined : commitHash(params.amendHead));
        default: throw new Error('Unknown Hunkmunk command.');
      }
    }
    listeners.push(webview.onDidReceiveMessage(async (message: unknown) => {
      if (!record(message) || !Number.isSafeInteger(message.id) || typeof message.method !== 'string' || !record(message.params)) return;
      try {
        const result = await dispatch(message.method, message.params);
        if (!closed) await webview.postMessage({ id: message.id, result: result ?? null });
      } catch (error) {
        if (!closed) await webview.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
      }
    }));
    view.onDidDispose(() => {
      closed = true;
      if (panel === view) panel = undefined;
      clearTimeout(timer);
      listeners.forEach(item => item.dispose());
      void ready.then(() => repositories.dispose());
    });
    const nonce = randomBytes(18).toString('hex');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(assets, name));
    webview.html = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${asset('webview.css')}"><title>Hunkmunk</title></head>
<body><div id="root"></div><script nonce="${nonce}" src="${asset('webview.js')}"></script></body></html>`;
  }

  function openPanel(): vscode.WebviewPanel | undefined {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showInformationMessage('Trust this workspace to open Hunkmunk.');
      return;
    }
    if (panel) {
      panel.reveal(panel.viewColumn);
      return panel;
    }
    const created = vscode.window.createWebviewPanel(viewType, 'Hunkmunk', vscode.ViewColumn.Active, {
      ...options, retainContextWhenHidden: true
    });
    attach(created);
    return created;
  }

  async function open(separate: boolean, moveExisting = false) {
    const existing = panel;
    const view = openPanel();
    if (!view || !separate || (existing && !moveExisting)) return;

    // The move command operates on the active editor. Wait for the workbench
    // to acknowledge this panel before issuing it.
    const isTargetActive = () => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return panel === view && view.active && tab?.input instanceof vscode.TabInputWebview &&
        tab.input.viewType === 'mainThreadWebview-' + viewType;
    };
    for (let i = 0; i < 40 && panel === view && !isTargetActive(); i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    if (!isTargetActive()) {
      if (panel === view) void vscode.window.showWarningMessage('Focus the Hunkmunk tab and run the separate-window command again.');
      return;
    }
    await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    await context.workspaceState.update('separateWindow', true);
  }

  context.subscriptions.push(
    { dispose: () => panel?.dispose() },
    vscode.window.registerWebviewPanelSerializer(viewType, {
      async deserializeWebviewPanel(restored) {
        // Reuse the actual editor restored by VS Code. Creating a replacement
        // would detach it from the restored floating window and its bounds.
        if (panel && panel !== restored) panel.dispose();
        attach(restored);
      }
    }),
    vscode.commands.registerCommand('hunkmunk.openRepository', () =>
      open(context.workspaceState.get('separateWindow', false))),
    vscode.commands.registerCommand('hunkmunk.openSeparate', () => open(true, true)),
    vscode.commands.registerCommand('hunkmunk.resetWindowPreference', async () => {
      await context.workspaceState.update('separateWindow', false);
      const view = panel;
      if (!view) return;
      // The first column belongs to the main window. Query its layout there:
      // getEditorLayout describes only the window containing the focused group.
      const previous = [groups.activeTabGroup, ...recentGroups];
      await vscode.commands.executeCommand('workbench.action.switchToMainWindow');
      await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
      for (let i = 0; groups.activeTabGroup.viewColumn !== vscode.ViewColumn.One && i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      interface Layout { groups?: Layout[] }
      const layout = await vscode.commands.executeCommand<Layout>('vscode.getEditorLayout');
      const countLeaves = (node: Layout): number =>
        node.groups?.length ? node.groups.reduce((sum, child) => sum + countLeaves(child), 0) : 1;
      const mainColumns = countLeaves(layout);
      const destination = previous.find(group => groups.all.includes(group) && group.viewColumn <= mainColumns);
      if (panel === view) view.reveal(destination?.viewColumn ?? vscode.ViewColumn.One);
    })
  );
}
