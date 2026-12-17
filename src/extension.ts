import { addRemote, removeRemote, remoteNameError, createTag, tagNameError, checkoutTag, deleteReference, referenceForDeletion } from './referenceActions';
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import * as git from './git';
import { resetBranch, type ResetMode } from './branchTarget';
import { OperationLog } from './operationLog';
import { CommitMessageRequests } from './commitMessageRequests';
import { compareSubmodule, comparisonWorktree, fetchSubmoduleComparison, submoduleFileDiff, submoduleSelection } from './submoduleComparison';
import type { ComparisonSelection, DiffOptions, SubmoduleRange } from './types';
import { branchRemote, mergeResolutionBranch, prepareMergeResolution } from './resolveMerge';
import { clearPendingMergeSetup, lookupMergePullRequest, pullRequestBaseRef, readPendingMergeSetup } from './mergePullRequest';
import { hideApplication } from './nativeApplication';
import { openBranchPullRequest } from './pullRequests';
import { remoteWebsite, remoteWebsites } from './remoteWebsites';
import { conflictVersions, integrationState, resumeCherryPick, resumeMerge, startCherryPick, startMerge, resolveConflict, saveConflictResolution, resumeRebase, startRebase } from './rebase';
import { applyBranchSelection } from './branchSelection';
import { createStash, editStash, listStashes } from './stashes';
import { searchCommitPage } from './commitSearch';
import { canonicalRepositoryPath } from './repositoryPaths';
import { lookupCurrentPullRequest, openCurrentPullRequest } from './currentPullRequest';
import { commitDetails, snapshotEntries, snapshotPaths, snapshotPreview } from './commitInspector';
import { discard, formerSubmodulePaths, prepareDiscard } from './discard';
import { cleanRepository, prepareClean, type CleanMode } from './clean';
import { Repositories } from './repositories';
import { columns, PanelPlacement, type Layout } from './panelPlacement';
import { isInside, moduleParent, openableSubmodule, submodules } from './submodules';
import { availableWorktreeBranches, createWorktree, deleteWorktree, openableWorktree, worktreeFolderError, worktreeForDeletion, worktrees } from './worktrees';
import { branchActivity, branchDeletionStatus, createLocalBranch, editLocalBranch, localBranchStatus, operate, remoteBranchActions, repositoryInfo, type ConfirmForcePush, type ConfirmSubmodulePush, type BranchEdit } from './operations';
import { branchOrders, unmergedDeleteTarget, type BranchOrder, type Change, type Operation, type RepositoryLayout } from './types';

function historyOrder(value: unknown) {
  if (value === undefined || value === 'date') return 'date';
  if (value === 'topological') return value;
  throw new Error('Choose a valid commit history order.');
}

async function promptForWorktree(root: string) {
  const title = `Create worktree for ${path.basename(root)}`;
  const branches = await availableWorktreeBranches(root);
  const choice = await vscode.window.showQuickPick([
    { label: 'Create a new branch…', description: 'Start at the current commit', branch: undefined },
    ...branches.map(branch => ({ label: branch, branch })),
  ], { title, placeHolder: 'Create a new branch or select an available local branch' });
  if (!choice) return;
  const branch = choice.branch ?? await vscode.window.showInputBox({
    title, prompt: 'Name of the new branch to create at HEAD',
    validateInput: value => git.branchNameError(root, value),
  });
  if (!branch) return;
  const name = path.basename(root) + '-' + branch.replace(/[\\/<>:"|?*]/g, '-');
  const folder = await vscode.window.showInputBox({
    title, prompt: `Worktree folder for ${branch}. Press Enter to create it.`,
    value: path.join(path.dirname(root), name), validateInput: worktreeFolderError,
  });
  if (folder) return { folder, branch, mode: choice.branch === undefined ? 'new' as const : 'existing' as const };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function commitHash(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) throw new Error('Select a valid commit.');
  return value;
}

function stashEntry(value: unknown) {
  if (!record(value) || typeof value.index !== 'number' || !Number.isSafeInteger(value.index) || value.index < 0 ||
    typeof value.message !== 'string') throw new Error('Choose a stash.');
  return { index: value.index, oid: commitHash(value.oid), message: value.message };
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0') &&
    !path.isAbsolute(value) && !value.split(process.platform === 'win32' ? /[\\/]/ : '/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git');
}

function submoduleRangeValue(value: unknown, depth = 0): SubmoduleRange {
  if (depth > 16) throw new Error('Submodule nesting is too deep.');
  if (!record(value) || !validPath(value.path) || (value.oldPath !== undefined && !validPath(value.oldPath))) throw new Error('Select a submodule comparison.');
  return { path: value.path, oldPath: value.oldPath as string | undefined,
    parent: value.parent === undefined ? undefined : submoduleRangeValue(value.parent, depth + 1),
    before: value.before === undefined ? undefined : commitHash(value.before),
    after: value.after === undefined ? undefined : commitHash(value.after),
    beforeRevision: value.beforeRevision === undefined ? undefined : commitHash(value.beforeRevision),
    afterRevision: value.afterRevision === undefined ? undefined : commitHash(value.afterRevision),
    working: value.working === true, conflict: value.conflict === true };
}

function diffOptionsValue(value: unknown): DiffOptions | undefined {
  if (value === undefined) return undefined;
  if (!record(value) || !Number.isInteger(value.contextLines) || typeof value.contextLines !== 'number' || value.contextLines < 0 || value.contextLines > 2147483647 ||
      typeof value.wholeFile !== 'boolean' || typeof value.ignoreWhitespace !== 'boolean') throw new Error('Invalid diff options.');
  return { contextLines: value.contextLines, wholeFile: value.wholeFile, ignoreWhitespace: value.ignoreWhitespace };
}

function historyScopeValue(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 1000 || value.some(ref => typeof ref !== 'string')) throw new Error('Select branches for the history scope.');
  return value;
}

function changeValue(value: unknown): Change {
  if (!record(value) || !validPath(value.path) || (value.oldPath !== undefined && !validPath(value.oldPath)) ||
    typeof value.status !== 'string' || !['commit','unstaged','staged','conflict'].includes(String(value.group))) {
    throw new Error('Select a changed file.');
  }
  return { path: value.path, status: value.status, oldPath: value.oldPath, group: value.group as Change['group'],
    ...(value.untrackedDirectory === true ? { untrackedDirectory: true } : {}) };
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
      remote: value.remote === undefined ? undefined : name(value.remote),
      force: value.force === true,
    };
    case 'checkout': return { kind: 'checkout', branch: name(value.branch), remote: value.remote === undefined ? undefined : name(value.remote),
      ...(value.pull === true ? { pull: true } : {}) };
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
  const output = vscode.window.createOutputChannel('Hunkmunk Operations');
  const activity = new vscode.EventEmitter<string>();
  context.subscriptions.push(output, activity);
  const operations = new OperationLog(line => output.appendLine(line), root => activity.fire(root));
  const panels = new Map<string | undefined, vscode.WebviewPanel>();
  const comparisonSelections = new Map<string, ComparisonSelection>();
  const activePanel = () => [...panels.values()].find(view => view.active);
  const placement = new PanelPlacement(context.workspaceState);
  const moving = new WeakSet<vscode.WebviewPanel>();
  const followActiveAt = new WeakMap<vscode.WebviewPanel, vscode.TabGroup>();
  const groups = vscode.window.tabGroups;
  let recentGroups = [groups.activeTabGroup];
  context.subscriptions.push(groups.onDidChangeTabGroups(() => {
    const active = groups.activeTabGroup;
    recentGroups = [active, ...recentGroups.filter(group => group !== active && groups.all.includes(group))];
  }));
  const viewType = 'hunkmunk.repository';
  const assets = vscode.Uri.joinPath(context.extensionUri, 'dist');
  const options = { enableScripts: true, localResourceRoots: [assets] };

  let timer: NodeJS.Timeout | undefined;
  let all = false;
  let list = false;
  let worktree = false;
  const changedRoots = new Set<string>();
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const message = { event: 'refresh', all, list, worktree, roots: [...changedRoots] };
      for (const view of panels.values()) void view.webview.postMessage(message);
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
  context.subscriptions.push(watcher, watcher.onDidCreate(fileChanged), watcher.onDidChange(fileChanged), watcher.onDidDelete(fileChanged),
    vscode.window.onDidChangeWindowState(state => { if (state.focused) refresh(); }),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    { dispose: () => { clearTimeout(timer); void ready.then(() => repositories.dispose()); } });

  function attach(view: vscode.WebviewPanel, moduleRoot?: string) {
    panels.set(moduleRoot, view);
    view.iconPath = vscode.Uri.joinPath(context.extensionUri, 'docs', 'assets', 'hunkmunk.png');
    view.webview.options = options;
    const webview = view.webview;
    let closed = false;
    const commitSearches = new Map<string, AbortController>();
    const commitMessages = new CommitMessageRequests();
    let allowed = new Set<string>();
    let observation = 0;
    let firstLocation = true;
    const rememberPlacement = () => {
      const version = ++observation;
      const group = groups.activeTabGroup;
      if (closed || moving.has(view) || !view.active || group.viewColumn !== view.viewColumn ||
          group.activeTab?.label !== view.title || !(group.activeTab.input instanceof vscode.TabInputWebview)) return;
      if (firstLocation && placement.followsActive(moduleRoot)) followActiveAt.set(view, group);
      firstLocation = false;
      if (followActiveAt.get(view) === group) return;
      followActiveAt.delete(view);
      void placement.observe(view, moduleRoot, () => !closed && !moving.has(view) && version === observation)
        .catch(error => console.warn('Hunkmunk panel placement:', error));
    };
    const viewState = view.onDidChangeViewState(rememberPlacement);
    const groupState = groups.onDidChangeTabGroups(rememberPlacement);
    const tabState = groups.onDidChangeTabs(rememberPlacement);
    rememberPlacement();
    async function dispatch(method: string, params: Record<string, unknown>) {
      if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace to access Git.');
      if (method === 'openOperationLog') { output.show(true); return; }
      if (method === 'maximizeEditor') {
        for (const command of ['workbench.action.closeSidebar', 'workbench.action.closeAuxiliaryBar', 'workbench.action.closePanel']) {
          await vscode.commands.executeCommand(command);
        }
        return;
      }
      if (method === 'layoutChanged') { rememberPlacement(); return; }
      if (method === 'repos') {
        let roots = await repositories.roots();
        if (!roots.length) {
          await ready;
          roots = await repositories.roots();
        }
        if (moduleRoot) {
          allowed.clear();
          let ancestor = moduleRoot;
          while (!canonicalRepositoryPath(roots, ancestor)) {
            if (!roots.some(root => isInside(root, ancestor))) throw new Error('This submodule is outside the open repositories.');
            const parent = await moduleParent(ancestor);
            if (!parent || !isInside(parent, ancestor)) throw new Error('This submodule is no longer registered.');
            ancestor = parent;
          }
          roots = [moduleRoot];
        }
        allowed = new Set(roots);
        return { roots, preferred: canonicalRepositoryPath(roots, moduleRoot ?? context.workspaceState.get<string>('selectedRepository')),
          historyOrder: historyOrder(context.workspaceState.get('historyOrder')) };
      }
      const root = params.root;
      if (typeof root !== 'string' || !allowed.has(root)) throw new Error('Open a repository in this workspace.');
      const confirmForcePush: ConfirmForcePush = async ({ branch, remote, destination, rejected }) => {
        const answer = await vscode.window.showWarningMessage(
          `Force push “${branch}” to “${remote}/${destination.replace(/^refs\/heads\//, '')}”?`,
          { modal: true, detail: (rejected ? 'The normal push was rejected because the remote history differs.\n\n' : '') +
            'Force pushing rewrites remote history and can remove commits others rely on. Only continue if you intend to replace the remote branch with this local branch.\n\n' +
            'Hunkmunk uses --force-with-lease and will refuse if the remote has changed since your last fetch.' },
          'Force Push');
        return answer === 'Force Push' && !closed && allowed.has(root) && vscode.workspace.isTrusted;
      };
      const confirmSubmodulePush: ConfirmSubmodulePush = async ({ paths, remote, destination }) => {
        if (closed || !allowed.has(root) || !vscode.workspace.isTrusted) return undefined;
        const choice = await new Promise<'push' | 'skip' | undefined>(resolve => {
          const picker = vscode.window.createQuickPick<vscode.QuickPickItem & { choice: 'push' | 'skip' }>();
          picker.title = `Push submodules before ${remote}/${destination.replace(/^refs\/heads\//, '')}?`;
          picker.placeholder = 'Unpushed submodule commits: ' + paths.join(', ') + '. Esc to cancel the push.';
          picker.items = [
            { label: 'Yes — push submodules first', description: 'Push required submodule commits, then this branch', choice: 'push' },
            { label: 'No — push this branch only', description: 'Leave submodule commits unpublished', choice: 'skip' },
          ];
          picker.activeItems = [picker.items[0]];
          let finished = false;
          const finish = (value?: 'push' | 'skip') => {
            if (finished) return;
            finished = true;
            picker.dispose();
            resolve(value);
          };
          picker.onDidAccept(() => finish((picker.selectedItems[0] ?? picker.activeItems[0])?.choice));
          picker.onDidHide(() => finish());
          picker.show();
        });
        return !closed && allowed.has(root) && vscode.workspace.isTrusted ? choice : undefined;
      };
      switch (method) {
        case 'integrationState': return integrationState(root);
        case 'pendingMergeSetup': {
          const saved = await readPendingMergeSetup(root);
          const path = saved?.path ?? saved?.pr.submodules[0]?.path;
          return saved && path ? { ref: 'refs/heads/' + saved.branch, path, branch: saved.branch } : null;
        }
        case 'dismissMergeSetup': return clearPendingMergeSetup(root);
        case 'pendingCommitMessage': return commitMessages.current(root);
        case 'respondCommitMessage': {
          if (typeof params.id !== 'string') throw new Error('Choose the pending commit.');
          if (params.cancel === true) commitMessages.respond(root, params.id, undefined);
          else {
            if (typeof params.message !== 'string' || typeof params.description !== 'string' ||
                params.message.includes('\0') || params.description.includes('\0')) throw new Error('Enter a valid commit message and description.');
            commitMessages.respond(root, params.id, { message: params.message, description: params.description });
          }
          return;
        }
        case 'prepareMergeResolution': {
          const { ref } = params;
          const tip = commitHash(params.tip);
          if (typeof ref !== 'string' || !/^refs\/(heads|remotes)\/.+/.test(ref) || ref.includes('\0')) throw new Error('Select a branch.');
          const info = await repositoryInfo(root);
          if (info.branchTips[ref] !== tip) throw new Error('The selected branch moved. Refresh and try again.');
          const plan = mergeResolutionBranch(info, ref);
          const headRef = ref.startsWith('refs/remotes/') ? ref : info.localUpstreams[plan.branch] ?? ref;
          const headRemote = branchRemote(info, headRef);
          const headBranch = headRemote ? headRef.slice(('refs/remotes/' + headRemote + '/').length) : plan.branch;
          const pending = await readPendingMergeSetup(root, plan.branch);
          const pr = pending?.pr ?? await lookupMergePullRequest(root, headBranch);
          if (closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          const baseRef = pending?.source ?? (pr && await pullRequestBaseRef(root, info, pr));
          const preferred = info.branch && info.branch !== plan.branch
            ? info.localUpstreams[info.branch] ?? 'refs/heads/' + info.branch : undefined;
          const choices = Object.entries(info.branchTips).filter(([name]) => name !== ref && /^refs\/(heads|remotes)\//.test(name))
            .sort(([a], [b]) => a === preferred ? -1 : b === preferred ? 1 : a.localeCompare(b))
            .map(([name, hash]) => ({ label: name.replace(/^refs\/(heads|remotes)\//, ''),
              description: name.startsWith('refs/heads/') ? 'Local branch' : 'Remote branch', ref: name, detail: hash.slice(0, 10) }));
          if (!baseRef && !choices.length) throw new Error('No other branch is available to merge. Fetch your remote branches first.');
          const source = baseRef ? { label: baseRef.replace(/^refs\/remotes\//, ''), ref: baseRef } : await vscode.window.showQuickPick(choices,
            { title: `Resolve merge conflicts on ${plan.branch}`, placeHolder: 'Choose the branch to merge in (gh PR information is unavailable)' });
          if (!source) return null;
          const sourceName = source.label;
          const submoduleSteps = pr?.submodules.map(module => `• ${module.path}: merge ${module.source} into ${module.branch}`).join('\n');
          const answer = await vscode.window.showWarningMessage(`Prepare ${plan.branch} to resolve merge conflicts?`, { modal: true,
            detail: (pr ? `PR #${pr.number}: ${pr.url}\n\n` : '') +
              `Fetch the involved remotes, ${plan.create ? 'create a tracking branch and switch to' : 'switch to'} ${plan.branch}, and fast-forward its upstream if needed.\n\n` +
              (submoduleSteps ? `Prepare these submodule merges first:\n${submoduleSteps}\n\nPause inside any conflicted submodule. After those merges are complete, commit only their updated references in the parent.\n\n` : '') +
              `Update clean submodules, then merge ${sourceName} into ${plan.branch}. Conflicts will open in Local Changes. Existing submodule edits are preserved. This does not push any branches.` }, 'Switch and Merge');
          if (answer !== 'Switch and Merge' || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          let requestedId: string | undefined;
          let reviewError: string | undefined;
          let reviewCancelled = false;
          try {
            return await prepareMergeResolution(root, ref, tip, source.ref,
              vscode.workspace.getConfiguration('hunkmunk', vscode.Uri.file(root)).get<boolean>('autoStash', false),
              () => !closed && allowed.has(root) && vscode.workspace.isTrusted, pr,
              async details => {
                const pending = commitMessages.create(root, details);
                requestedId = pending.request.id;
                await webview.postMessage({ event: 'commitMessageRequest', root, request: pending.request });
                const chosen = await pending.result;
                reviewCancelled = chosen === undefined;
                return chosen;
              });
          } catch (error) {
            reviewError = error instanceof Error ? error.message : String(error);
            throw error;
          } finally {
            if (requestedId) {
              commitMessages.finish(root, requestedId);
              if (!closed) await webview.postMessage({ event: 'commitMessageFinished', root, id: requestedId, error: reviewError, cancelled: reviewCancelled });
            }
          }
        }
        case 'resetBranch':
        case 'startMerge':
        case 'startRebase': {
          const target = commitHash(params.target), head = commitHash(params.head);
          const { branch, ref } = params;
          if (typeof branch !== 'string' || !branch || (ref !== undefined && (typeof ref !== 'string' ||
              !/^refs\/(heads|remotes)\/.+/.test(ref) || ref.includes('\0')))) throw new Error('Select a target branch or commit.');
          const name = typeof ref === 'string' ? ref.replace(/^refs\/(heads|remotes)\//, '') : target.slice(0, 10);
          if (method === 'resetBranch') {
            const choices: (vscode.QuickPickItem & { mode: ResetMode })[] = [
              { mode: 'mixed', label: 'Mixed', description: 'Reset staging to the target and keep working files.' },
              { mode: 'soft', label: 'Soft', description: 'Keep the current staging and working files.' },
              { mode: 'hard', label: 'Hard', description: 'Replace staging and tracked working files with the target.' },
            ];
            const title = `Reset ${branch} to ${name}` + (ref ? ` (${target.slice(0, 10)})` : '');
            const choice = await vscode.window.showQuickPick(choices, { title,
              placeHolder: 'Choose how to reset the checked-out branch' });
            if (!choice) return null;
            if (choice.mode === 'hard') {
              const answer = await vscode.window.showWarningMessage(`Hard reset ${branch} to ${name}?`, { modal: true,
                detail: `${root}\n${head.slice(0, 10)} → ${target.slice(0, 10)}\n\nGit will replace staging and tracked files with the target, discarding local edits. Untracked files or directories in the way can also be removed.` }, 'Hard Reset');
              if (answer !== 'Hard Reset') return null;
            }
            if (closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
            await resetBranch(root, branch, head, target, ref, choice.mode);
            return;
          }
          const merge = method === 'startMerge';
          const button = merge ? 'Merge' : 'Rebase';
          const title = merge ? `Merge ${name} into ${branch}?` : `Rebase ${branch} onto ${name}?`;
          const detail = merge ? `Git will fast-forward ${branch} when possible or create a merge commit with ${target.slice(0, 10)}.`
            : `Git will replay commits from ${branch} onto ${target.slice(0, 10)}. Replayed commits receive new hashes.`;
          const answer = await vscode.window.showWarningMessage(title, { modal: true, detail }, button);
          if (answer !== button || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          const start = merge ? startMerge : startRebase;
          return start(root, branch, head, target, ref,
            vscode.workspace.getConfiguration('hunkmunk', vscode.Uri.file(root)).get<boolean>('autoStash', false));
        }
        case 'cherryPick': {
          const head = commitHash(params.head);
          const { branch } = params;
          if (typeof branch !== 'string' || !branch || !Array.isArray(params.commits) || !params.commits.length) throw new Error('Select the commits to cherry-pick.');
          const commits = [...new Set(params.commits.map(commitHash))];
          const what = commits.length === 1 ? commits[0].slice(0, 10) : `${commits.length} commits`;
          const choices: (vscode.QuickPickItem & { noCommit: boolean })[] = [
            { noCommit: false, label: 'Commit', description: commits.length === 1 ? 'Create a new commit on the branch.' : 'Create a new commit for each one.' },
            { noCommit: true, label: 'No commit', description: '--no-commit: apply the changes to staging and leave them uncommitted.' },
          ];
          const choice = await vscode.window.showQuickPick(choices, { title: `Cherry-pick ${what} onto ${branch}`,
            placeHolder: 'Choose whether to commit the cherry-picked changes' });
          if (!choice || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          const result = await startCherryPick(root, branch, head, commits, choice.noCommit);
          if (result.stopped) {
            const skipped = result.unapplied?.length ? ` ${result.unapplied.length} later ${result.unapplied.length === 1 ? 'commit was' : 'commits were'} not applied: ${result.unapplied.map(hash => hash.slice(0, 10)).join(', ')}.` : '';
            void vscode.window.showWarningMessage(`Cherry-picking ${result.stopped.slice(0, 10)} left conflicts to resolve in Local Changes.${skipped}`);
          }
          return result;
        }
        case 'resumeCherryPick': {
          const { action, token } = params;
          if (typeof token !== 'string' || (action !== 'continue' && action !== 'skip' && action !== 'abort')) throw new Error('Select a cherry-pick action.');
          if (action !== 'continue') {
            const button = action === 'skip' ? 'Skip Commit' : 'Abort Cherry-pick';
            const detail = action === 'skip' ? 'Git will drop the commit being cherry-picked and its conflict resolutions.'
              : 'Git will restore the branch to where it was before the cherry-pick and discard its resolutions.';
            if (await vscode.window.showWarningMessage(button + '?', { modal: true, detail }, button) !== button ||
                closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          }
          return resumeCherryPick(root, action, token);
        }
        case 'resumeMerge': {
          const { action, token } = params;
          if (typeof token !== 'string' || (action !== 'continue' && action !== 'abort')) throw new Error('Select a merge action.');
          if (action === 'abort') {
            const answer = await vscode.window.showWarningMessage('Abort merge?', { modal: true,
              detail: 'Git will discard the merge resolutions and attempt to restore your worktree to its pre-merge state.' }, 'Abort Merge');
            if (answer !== 'Abort Merge' || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          }
          return resumeMerge(root, action, token);
        }
        case 'resumeRebase': {
          const { action, token } = params;
          if (typeof token !== 'string' || (action !== 'continue' && action !== 'skip' && action !== 'abort')) throw new Error('Select a rebase action.');
          if (action !== 'continue') {
            const button = action === 'skip' ? 'Skip Commit' : 'Abort Rebase';
            const detail = action === 'skip' ? 'Git will drop the commit being replayed and its conflict resolutions.'
              : 'Git will restore the original branch tip and discard resolutions made during this rebase.';
            if (await vscode.window.showWarningMessage(button + '?', { modal: true, detail }, button) !== button ||
                closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          }
          return resumeRebase(root, action, token);
        }
        case 'conflictVersions':
          if (!validPath(params.path)) throw new Error('Select a conflicted file.');
          return conflictVersions(root, params.path);
        case 'openConflictFile': {
          if (!validPath(params.path)) throw new Error('Select a conflicted file.');
          const file = path.join(root, params.path);
          if (!await git.git(root, ['ls-files', '-u', '-z', '--', params.path]) ||
            !(await lstat(file)).isFile() || !isInside(await realpath(root), await realpath(file))) {
            throw new Error('Choose an existing conflicted file in this worktree.');
          }
          await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
          return;
        }
        case 'openFile': {
          const line = typeof params.line === 'number' ? params.line : undefined;
          if (!validPath(params.path) || (params.line !== undefined && (line === undefined || !Number.isSafeInteger(line) || line < 1))) {
            throw new Error('Select a file.');
          }
          const file = path.join(root, params.path);
          const real = await realpath(file).catch(() => undefined);
          if (!real || !(await lstat(real)).isFile() || !isInside(await realpath(root), real)) {
            throw new Error(`“${params.path}” does not exist in the working tree.`);
          }
          // vscode.open also handles images and other files without a text editor.
          await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file),
            { preview: true, ...(line && { selection: new vscode.Range(line - 1, 0, line - 1, 0) }) });
          return;
        }
        case 'saveConflictResolution':
        case 'resolveConflict': {
          const { path, choice, token } = params;
          const saving = method === 'saveConflictResolution';
          if (!validPath(path) || typeof token !== 'string' || (!saving && choice !== 'current' && choice !== 'incoming' && choice !== 'edited')) {
            throw new Error('Select a conflicted file and a resolution.');
          }
          const uri = vscode.Uri.joinPath(vscode.Uri.file(root), path);
          if (vscode.workspace.textDocuments.some(doc => doc.isDirty && doc.uri.toString() === uri.toString())) {
            throw new Error('Save or revert the open file before resolving its conflict.');
          }
          if (saving) {
            if (typeof params.workingToken !== 'string' || typeof params.text !== 'string') throw new Error('Choose a file resolution.');
            return saveConflictResolution(root, path, token, params.workingToken, params.text);
          }
          if (choice !== 'current' && choice !== 'incoming' && choice !== 'edited') throw new Error('Choose a conflict resolution.');
          return resolveConflict(root, path, choice, token);
        }
        case 'operationStatus': return operations.current(root);
        case 'stashes': return listStashes(root);
        case 'createStash': {
          const name = await vscode.window.showInputBox({ title: 'Stash changes in ' + path.basename(root),
            prompt: 'Save staged, unstaged, and untracked files in this worktree.',
            placeHolder: 'Stash message (optional)' });
          if (name === undefined || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await createStash(root, name);
          refresh();
          return;
        }
        case 'editStash': {
          const entry = stashEntry(params.entry);
          const action = params.action;
          const selector = `stash@{${entry.index}}`;
          let name: string | undefined;
          if (action === 'rename') {
            name = await vscode.window.showInputBox({ title: 'Rename ' + selector,
              prompt: 'The renamed stash will move to the top of the Git stash list.', value: entry.message,
              validateInput: value => !value.trim() ? 'Enter a stash name.' : undefined });
            if (name === undefined) return null;
          } else if (action === 'delete') {
            const answer = await vscode.window.showWarningMessage(`Delete ${selector}?`,
              { modal: true, detail: `${entry.message}\n${root}\n\nGit will drop these saved changes without applying them.` }, 'Delete Stash');
            if (answer !== 'Delete Stash') return null;
          } else if (action !== 'apply' && action !== 'pop') throw new Error('Choose a stash action.');
          if (closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          try {
            await editStash(root, action, entry, name);
          } finally {
            refresh();
          }
          return;
        }
        case 'worktrees': return worktrees(root);
        case 'createWorktree': {
          const input = await promptForWorktree(root);
          if (input && !closed && allowed.has(root) && vscode.workspace.isTrusted) {
            await createWorktree(root, input.folder, input.branch, input.mode);
            refresh();
          } else return null;
          return;
        }
        case 'deleteWorktree': {
          if (typeof params.path !== 'string') throw new Error('Select a worktree.');
          const entry = await worktreeForDeletion(root, params.path);
          const detail = [
            entry.path,
            entry.prunable ? 'The folder is missing. Git will remove its worktree registration.'
              : 'Git will delete the worktree folder, including ignored files inside it.',
            entry.detachedHead ? `Detached HEAD at ${entry.detachedHead}. Create a branch first if you want to keep commits reachable only from this worktree.`
              : `Git will keep the local branch ${entry.revision}.`,
          ].join('\n\n');
          const button = 'Delete Worktree';
          const answer = await vscode.window.showWarningMessage(`Delete worktree “${entry.name}”?`, { modal: true, detail }, button);
          if (answer === button && !closed && allowed.has(root) && vscode.workspace.isTrusted) {
            await deleteWorktree(root, entry);
            refresh();
          } else return null;
          return;
        }
        case 'openWorktree': {
          if (typeof params.path !== 'string') throw new Error('Select a worktree.');
          const folder = await openableWorktree(root, params.path);
          if (!closed && allowed.has(root) && vscode.workspace.isTrusted) {
            await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true });
          }
          return;
        }
        case 'submodules': return submodules(root);
        case 'pendingComparison': {
          const selected = comparisonSelections.get(root) ?? null;
          comparisonSelections.delete(root);
          return selected;
        }
        case 'submoduleComparison': return compareSubmodule(root, submoduleRangeValue(params.range));
        case 'fetchSubmoduleComparison': return fetchSubmoduleComparison(root, submoduleRangeValue(params.range));
        case 'submoduleFileDiff': return submoduleFileDiff(root, submoduleRangeValue(params.range), changeValue(params.change), diffOptionsValue(params.options));
        case 'openSubmoduleComparison': {
          const range = submoduleRangeValue(params.range);
          const child = await comparisonWorktree(root, range);
          if (!closed && allowed.has(root) && vscode.workspace.isTrusted) {
            const hash = params.commit === undefined ? undefined : commitHash(params.commit);
            comparisonSelections.set(child, hash ? { revisions: [hash], focus: hash } : submoduleSelection(range));
            await openRemembered(child, view.viewColumn);
            await panels.get(child)?.webview.postMessage({ event: 'comparisonRequested', root: child });
          }
          return;
        }
        case 'openSubmodule': {
          if (!validPath(params.path)) throw new Error('Select a submodule.');
          const child = await openableSubmodule(root, params.path);
          if (!closed && allowed.has(root) && vscode.workspace.isTrusted) {
            if (params.newWindow === true) {
              await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(child), { forceNewWindow: true });
            } else await openRemembered(child, view.viewColumn);
          }
          return;
        }
        case 'selectRepository': return context.workspaceState.update('selectedRepository', root);
        case 'setHistoryOrder': return context.workspaceState.update('historyOrder', historyOrder(params.order));
        case 'repositoryLayout': return {
          unstagedHeight: context.workspaceState.get<number>('unstagedHeight', 50),
          branchOrder: context.workspaceState.get<BranchOrder>('branchOrder', 'alphabetical'),
          expanded: context.workspaceState.get<string[]>('tree:' + root, ['locals', 'remotes', 'submodules']),
          pinnedBranches: context.workspaceState.get<string[]>('pinnedBranches:' + root, []),
          width: context.workspaceState.get<number>('sidebarWidth', 18),
        } satisfies RepositoryLayout;
        case 'saveLayout': {
          if (typeof params.unstagedHeight === 'number' && Number.isFinite(params.unstagedHeight) && params.unstagedHeight >= 16 && params.unstagedHeight <= 84) {
            return context.workspaceState.update('unstagedHeight', params.unstagedHeight);
          }
          if (typeof params.branchOrder === 'string' && Object.hasOwn(branchOrders, params.branchOrder)) {
            return context.workspaceState.update('branchOrder', params.branchOrder);
          }
          if (Array.isArray(params.pinnedBranches) && params.pinnedBranches.every(branch => typeof branch === 'string')) {
            return context.workspaceState.update('pinnedBranches:' + root, params.pinnedBranches);
          }
          if (Array.isArray(params.expanded) && params.expanded.every(node => typeof node === 'string')) {
            return context.workspaceState.update('tree:' + root, params.expanded);
          }
          if (typeof params.width === 'number' && Number.isFinite(params.width) && params.width >= 12 && params.width <= 50) {
            return context.workspaceState.update('sidebarWidth', params.width);
          }
          throw new Error('Invalid layout preference.');
        }
        case 'commitDetails': return commitDetails(root, commitHash(params.hash));
        case 'snapshotEntries': {
          if (params.path !== '' && !validPath(params.path)) throw new Error('Select a commit folder.');
          return snapshotEntries(root, commitHash(params.hash), params.path,
            params.untrackedParent === undefined ? undefined : commitHash(params.untrackedParent));
        }
        case 'copySnapshotPaths': {
          const paths = await snapshotPaths(root, commitHash(params.hash),
            params.untrackedParent === undefined ? undefined : commitHash(params.untrackedParent));
          return vscode.env.clipboard.writeText(paths.join('\n'));
        }
        case 'snapshotPreview': {
          if (!validPath(params.path)) throw new Error('Select a commit file.');
          return snapshotPreview(root, commitHash(params.hash), params.path);
        }
        case 'findCommits': {
          if (typeof params.term !== 'string' || params.term.length > 4096) throw new Error('Enter a commit search query.');
          if (params.offset !== undefined && typeof params.offset !== 'number') throw new Error('Invalid commit search offset.');
          commitSearches.get(root)?.abort();
          const controller = new AbortController();
          commitSearches.set(root, controller);
          try {
            return await searchCommitPage(root, params.term, controller.signal, {
              order: historyOrder(params.order), scope: historyScopeValue(params.scope), offset: params.offset,
            });
          } finally {
            if (commitSearches.get(root) === controller) commitSearches.delete(root);
          }
        }
        case 'comparisonRef': {
          const info = await repositoryInfo(root);
          const refs = { ...info.branchTips, ...Object.fromEntries(Object.entries(info.tags).map(([name, hash]) => ['refs/tags/' + name, hash])) };
          const current = info.branch ? 'refs/heads/' + info.branch : undefined;
          const choices = Object.entries(refs).filter(([ref]) => ref !== params.target)
            .sort(([a], [b]) => a === current ? -1 : b === current ? 1 : a.localeCompare(b))
            .map(([ref, hash]) => ({ label: ref.replace(/^refs\/(heads|remotes|tags)\//, ''), ref,
              description: ref.startsWith('refs/heads/') ? 'Local branch' : ref.startsWith('refs/tags/') ? 'Tag' : 'Remote branch', detail: hash.slice(0, 10) }));
          if (!info.branch && info.head) choices.unshift({ label: 'HEAD', ref: info.head, description: 'Detached HEAD', detail: info.head.slice(0, 10) });
          const picked = await vscode.window.showQuickPick(choices, { title: 'Compare against…', placeHolder: 'Choose the base branch or tag' });
          return !closed && allowed.has(root) ? picked?.ref ?? null : null;
        }
        case 'historyContains': return git.historyContains(root, commitHash(params.hash), historyScopeValue(params.scope) ?? []);
        case 'recentHistory': return git.recentHistory(root);
        case 'history': {
          const limit = params.limit;
          if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new Error('Invalid history limit.');
          if (params.offset !== undefined && typeof params.offset !== 'number') throw new Error('Invalid history offset.');
          return git.history(root, limit, params.target === undefined ? undefined : commitHash(params.target), params.offset, historyOrder(params.order), historyScopeValue(params.scope));
        }
        case 'info': return repositoryInfo(root);
        case 'remoteWebsites': return remoteWebsites(root);
        case 'currentPullRequest': {
          if (typeof params.branch !== 'string') throw new Error('Choose a local branch.');
          return await lookupCurrentPullRequest(root, params.branch) ?? null;
        }
        case 'openCurrentPullRequest': {
          if (typeof params.branch !== 'string' || typeof params.url !== 'string' || typeof params.number !== 'number') throw new Error('Choose a pull request.');
          return openCurrentPullRequest(root, { branch: params.branch, number: params.number, url: params.url },
            async url => !closed && allowed.has(root) && vscode.workspace.isTrusted && await vscode.env.openExternal(vscode.Uri.parse(url)));
        }
        case 'remoteBranchActions': return remoteBranchActions(root);
        case 'openTerminal': {
          if (!closed) vscode.window.createTerminal({ name: 'Hunkmunk · ' + path.basename(root), cwd: root }).show();
          return;
        }
        case 'revealRepository': {
          if (!closed) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(root));
          return;
        }
        case 'openRemoteWebsite': {
          if (typeof params.remote !== 'string') throw new Error('Select a remote.');
          const website = await remoteWebsite(root, params.remote);
          if (!closed && allowed.has(root) && vscode.workspace.isTrusted &&
              !await vscode.env.openExternal(vscode.Uri.parse(website.url))) {
            throw new Error('Could not open the remote repository in your browser.');
          }
          return;
        }
        case 'localBranchStatus': return localBranchStatus(root, params.head === null ? null : commitHash(params.head));
        case 'branchActivity': {
          if (params.order !== 'recent' && params.order !== 'commit') throw new Error('Invalid branch activity order.');
          return branchActivity(root, params.order);
        }
        case 'lastCommitMessage': return git.lastCommitMessage(root);
        case 'amendStaged': return git.amendStaged(root, commitHash(params.head));
        case 'operate': return operate(root, operationValue(params.op),
          vscode.workspace.getConfiguration('hunkmunk', vscode.Uri.file(root)).get<boolean>('autoStash', false),
          confirmForcePush, confirmSubmodulePush);
        case 'branchPullRequest': {
          if (typeof params.branch !== 'string' || (params.remote !== undefined && typeof params.remote !== 'string')) {
            throw new Error('Select a branch and remote.');
          }
          return openBranchPullRequest(root, { branch: params.branch, remote: params.remote,
            push: params.push === true, remoteBranch: params.remoteBranch === true },
          async url => !closed && allowed.has(root) && vscode.workspace.isTrusted && await vscode.env.openExternal(vscode.Uri.parse(url)), confirmForcePush, confirmSubmodulePush);
        }
        case 'selectedBranchAction': {
          const action = params.action;
          if ((action !== 'delete' && action !== 'fastForward' && action !== 'push') ||
            !Array.isArray(params.branches) || !params.branches.length) throw new Error('Choose branches and a branch action.');
          const names = new Set<string>();
          const branches = params.branches.map((entry: unknown) => {
            if (!record(entry) || typeof entry.name !== 'string' || !entry.name || entry.name.includes('\0') ||
              names.has(entry.name) || typeof entry.upstream !== 'string') throw new Error('Choose distinct local branches.');
            names.add(entry.name);
            return { name: entry.name, tip: commitHash(entry.tip), upstream: entry.upstream };
          });
          const result = await applyBranchSelection(root, action, branches, async (lines, force) => {
            const button = force ? 'Force Delete' : 'Delete';
            const answer = await vscode.window.showWarningMessage(`Delete ${lines.length} local ${lines.length === 1 ? 'branch' : 'branches'}?`,
              { modal: true, detail: lines.join('\n') + '\n\n' + root }, button);
            return answer === button;
          }, () => !closed && allowed.has(root) && vscode.workspace.isTrusted, confirmSubmodulePush);
          if (!result) return null;
          let pins: string[] | undefined;
          if (action === 'delete' && result.completed.length) {
            const key = 'pinnedBranches:' + root;
            const deleted = new Set(result.completed);
            pins = context.workspaceState.get<string[]>(key, []).filter(name => !deleted.has(name));
            await context.workspaceState.update(key, pins);
          }
          if (result.completed.length) refresh();
          const error = result.errors.length
            ? [`Completed ${result.completed.length} of ${branches.length} branches.`, ...result.errors].join('\n') : undefined;
          return { pins, error };
        }
        case 'createLocalBranch': {
          const tip = commitHash(params.tip);
          const checkout = params.checkout === true;
          const name = await vscode.window.showInputBox({
            title: 'New local branch',
            prompt: `Create a branch at ${tip.slice(0, 10)}${checkout ? ' and check it out' : ''}`,
            placeHolder: 'Branch name',
            validateInput: value => git.branchNameError(root, value),
          });
          if (!name || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await createLocalBranch(root, name, tip);
          try {
            if (checkout) await operate(root, { kind: 'checkout', branch: name },
              vscode.workspace.getConfiguration('hunkmunk', vscode.Uri.file(root)).get<boolean>('autoStash', false),
              confirmForcePush, confirmSubmodulePush);
          } finally {
            refresh();
          }
          return;
        }
        case 'createTag': {
          const tip = commitHash(params.tip);
          const name = await vscode.window.showInputBox({ title: 'New tag',
            prompt: `Create a local tag at ${tip.slice(0, 10)}`, placeHolder: 'Tag name',
            validateInput: value => tagNameError(root, value) });
          if (name === undefined || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await createTag(root, name, tip);
          refresh();
          return;
        }
        case 'addRemote': {
          const name = await vscode.window.showInputBox({ title: 'Add remote', placeHolder: 'Remote name (for example, origin)',
            validateInput: value => remoteNameError(root, value) });
          if (name === undefined || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          const url = await vscode.window.showInputBox({ title: `Add remote “${name}”`, prompt: 'Remote URL or repository path',
            placeHolder: 'https://example.com/owner/repository.git',
            validateInput: value => !value.trim() || /[\0\r\n]/.test(value) ? 'Enter a remote URL or repository path.' : undefined });
          if (url === undefined || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await addRemote(root, name, url.trim());
          refresh();
          return;
        }
        case 'removeRemote': {
          if (typeof params.remote !== 'string' || !(await repositoryInfo(root)).remotes.includes(params.remote)) {
            throw new Error('Choose an existing remote.');
          }
          const answer = await vscode.window.showWarningMessage(`Remove remote “${params.remote}”?`,
            { modal: true, detail: `This removes the remote configuration and its remote-tracking branches from ${root}. Local branches and the remote repository are kept.` }, 'Remove');
          if (answer !== 'Remove' || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await removeRemote(root, params.remote);
          refresh();
          return;
        }
        case 'checkoutTag': {
          if (typeof params.ref !== 'string') throw new Error('Choose a tag.');
          return checkoutTag(root, params.ref, commitHash(params.tip),
            vscode.workspace.getConfiguration('hunkmunk', vscode.Uri.file(root)).get<boolean>('autoStash', false));
        }
        case 'deleteReference': {
          if (typeof params.ref !== 'string') throw new Error('Choose a reference.');
          const target = await referenceForDeletion(root, params.ref, commitHash(params.tip));
          const label = target.remote ? 'remote branch' : 'local tag';
          const answer = await vscode.window.showWarningMessage(`Delete ${label} “${target.ref.replace(/^refs\/(remotes|tags)\//, '')}”?`,
            { modal: true, detail: target.remote
              ? `This deletes the branch from ${target.remote.remote}. Local branches are kept. Deletion will fail if the remote branch changed since your last fetch.`
              : `This deletes the tag in ${root}. Tags on remotes are kept.` }, 'Delete');
          if (answer !== 'Delete' || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await deleteReference(root, target);
          return;
        }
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
          } else if (params.action === 'tracking') {
            const info = await repositoryInfo(root);
            if (info.branchTips['refs/heads/' + branch] !== tip) throw new Error('The branch tip changed. Review it and try again.');
            const current = Object.hasOwn(info.localUpstreams, branch) ? info.localUpstreams[branch] : undefined;
            const direct = info.directUpstreams?.[branch];
            const choices: { label: string; description: string; upstream: string | null }[] = [
              ...info.remoteBranches.map(({ remote, branch: name }) => ({ label: `${remote}/${name}`, description: 'Remote branch', upstream: `refs/remotes/${remote}/${name}` })),
              ...info.localBranches.filter(name => name !== branch).map(name => ({ label: name, description: 'Local branch', upstream: `refs/heads/${name}` })),
            ];
            for (const choice of choices) if (choice.upstream === current) choice.description += ' · Current tracking branch';
            choices.sort((a, b) => a.upstream === current ? -1 : b.upstream === current ? 1 : 0);
            if (current || direct) choices.push({ label: 'Remove tracking reference', description: 'Leave this branch without an upstream', upstream: null });
            const picked = await vscode.window.showQuickPick(choices, {
              title: `Tracking reference for ${branch}`,
              placeHolder: current ? `Current: ${current.replace(/^refs\/(heads|remotes)\//, '')}`
                : direct ? `Current: ${direct.remote} · ${direct.remoteRef.slice('refs/heads/'.length)}` : 'Choose a branch to track (fetch to update remote branches)',
              matchOnDescription: true,
            });
            if (!picked || picked.upstream === current) return null;
            edit = { kind: 'tracking', upstream: picked.upstream };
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
          if (edit.kind !== 'tracking' && pins.delete(branch)) {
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
        case 'files': return git.files(root, commitHash(params.hash), params.stash === true,
          params.base === undefined ? undefined : commitHash(params.base));
        case 'diff':
        case 'diffPreview': {
          const change = changeValue(params.change);
          const hash = change.group === 'commit' || (change.group === 'staged' && params.hash !== undefined)
            ? commitHash(params.hash) : undefined;
          const options = diffOptionsValue(params.options);
          return (method === 'diffPreview' ? git.diffPreview : git.diff)(root, change, hash, params.untrackedParent === undefined ? undefined : commitHash(params.untrackedParent),
            params.base === undefined ? undefined : commitHash(params.base), options);
        }
        case 'cleanRepository': {
          const choice = await vscode.window.showQuickPick([
            { label: 'Clean repository only', description: 'Keep registered submodule working trees', mode: 'repository' as CleanMode },
            { label: 'Also clean submodules', description: 'Reset and clean initialized submodules recursively', mode: 'submodules' as CleanMode },
            { label: 'Also clean and initialize submodules', description: 'Recursively initialize and reset submodules; may download missing commits', mode: 'initialize' as CleanMode },
          ], { title: 'Clean repository', placeHolder: 'Choose how to handle submodules' });
          if (!choice || closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          const plan = await prepareClean(root, choice.mode);
          const detail = [root, choice.label,
            'Reset staged and tracked files to HEAD. Permanently delete all untracked and ignored files and directories, including build output, local configuration, and untracked nested repositories. Files are not moved to Trash.',
            choice.mode === 'repository'
              ? 'Submodules registered at HEAD keep their working trees.'
              : 'Also discard staged and unstaged edits, untracked files, and ignored files in initialized submodules, recursively. Submodules are checked out detached at the commits recorded by their parents.',
            choice.mode === 'initialize' ? 'Missing submodules will also be initialized recursively. This may access remotes.' : '',
            'Branches and stashes are kept. This operation cannot be undone by Hunkmunk.',
          ].filter(Boolean).join('\n\n');
          if (await vscode.window.showWarningMessage('Fully clean this repository?', { modal: true, detail }, 'Clean Repository') !== 'Clean Repository' ||
              closed || !allowed.has(root) || !vscode.workspace.isTrusted) return null;
          await cleanRepository(root, choice.mode, plan);
          return;
        }
        case 'discard': {
          if (!Array.isArray(params.changes) || !params.changes.length) throw new Error('Select unstaged changes to discard.');
          const changes = params.changes.map(changeValue);
          if (changes.some(item => item.group !== 'unstaged')) throw new Error('Only unstaged changes can be discarded.');
          const plan = await prepareDiscard(root, changes);
          const preview = changes.slice(0, 10).map(item => item.path);
          if (changes.length > preview.length) preview.push(`… and ${changes.length - preview.length} more`);
          const details = ['Tracked files will be restored to their staged versions. Selected new files will be deleted.'];
          const former = formerSubmodulePaths(plan);
          if (former.length) {
            details.push('These former submodule directories will be moved to Trash, including local edits, untracked files and ignored files. Their saved Git history stays in the parent repository.',
              ...former.map(dir => path.relative(root, dir)));
          }
          if (plan.modules.length) {
            details.push('This also discards unstaged edits and deletes untracked, non-ignored files inside the selected submodules, including changed nested submodules.',
              'Submodules at a different commit will be detached at the commit staged in their parent. A submodule with staged edits must stay at its current commit.');
            for (const module of plan.modules) details.push(`${module.path} → ${module.target.slice(0, 12)}`);
          }
          const answer = await vscode.window.showWarningMessage(
            `Discard unstaged changes to ${changes.length === 1 ? changes[0].path : changes.length + ' items'}?`,
            { modal: true, detail: [...details, root, ...preview].join('\n') }, 'Discard Changes');
          if (answer === 'Discard Changes' && !closed && allowed.has(root) && vscode.workspace.isTrusted) {
            await discard(root, changes, plan, dir => vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true }));
          } else return null;
          return;
        }
        case 'stage':
        case 'unstage': return git.mutate(root, method, Array.isArray(params.change) ? params.change.map(changeValue) : params.change === undefined ? undefined : changeValue(params.change),
          params.amendHead === undefined ? undefined : commitHash(params.amendHead));
        default: throw new Error('Unknown Hunkmunk command.');
      }
    }
    const activityListener = activity.event(root => {
      if (allowed.has(root)) void webview.postMessage({ event: 'operationStatus', root });
    });
    const listener = webview.onDidReceiveMessage(async (message: unknown) => {
      if (!record(message) || !Number.isSafeInteger(message.id) || typeof message.method !== 'string' || !record(message.params)) return;
      try {
        const { method, params, operation } = message;
        const root = params.root;
        if (typeof root === 'string' && typeof operation === 'string' && commitMessages.current(root)) {
          throw new Error('Finish reviewing the pending commit before starting another operation.');
        }
        const task = () => dispatch(method, params);
        const result = typeof operation === 'string' && typeof root === 'string' && allowed.has(root) && vscode.workspace.isTrusted
          ? await operations.run(root, operation.slice(0, 200), task) : await task();
        if (!closed) await webview.postMessage({ id: message.id, result: result ?? null });
      } catch (error) {
        if (!closed) await webview.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
      }
    });
    view.onDidDispose(() => {
      closed = true;
      for (const search of commitSearches.values()) search.abort();
      commitMessages.dispose();
      if (panels.get(moduleRoot) === view) panels.delete(moduleRoot);
      listener.dispose();
      activityListener.dispose();
      viewState.dispose();
      groupState.dispose();
      tabState.dispose();
    });
    const nonce = randomBytes(18).toString('hex');
    const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(assets, name));
    webview.html = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${asset('webview.css')}"><title>Hunkmunk</title></head>
<body data-platform="${process.platform}" data-module-root="${encodeURIComponent(moduleRoot ?? '')}"><div id="root"></div><script nonce="${nonce}" src="${asset('webview.js')}"></script></body></html>`;
  }

  function openPanel(moduleRoot?: string, column = vscode.ViewColumn.Active): vscode.WebviewPanel | undefined {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showInformationMessage('Trust this workspace to open Hunkmunk.');
      return;
    }
    const panel = panels.get(moduleRoot);
    if (panel) {
      panel.reveal(panel.viewColumn);
      return panel;
    }
    const title = moduleRoot ? 'Hunkmunk · ' + path.basename(moduleRoot) : 'Hunkmunk';
    const created = vscode.window.createWebviewPanel(viewType, title, column, {
      ...options, retainContextWhenHidden: true
    });
    attach(created, moduleRoot);
    return created;
  }

  const opening = new Map<string | undefined, Promise<void>>();
  function openRemembered(root?: string, fallback = vscode.ViewColumn.Active) {
    const pending = opening.get(root);
    if (pending) return pending;
    const work = (async () => {
      const existing = panels.get(root);
      if (existing) { existing.reveal(existing.viewColumn); return; }
      if (!vscode.workspace.isTrusted) {
        void vscode.window.showInformationMessage('Trust this workspace to open Hunkmunk.');
        return;
      }
      const { column, newWindow } = await placement.destination(root, fallback);
      const view = openPanel(root, column);
      if (view && newWindow) await moveToWindow(view, root);
    })().finally(() => opening.delete(root));
    opening.set(root, work);
    return work;
  }

  async function moveToWindow(view: vscode.WebviewPanel, root?: string) {
    // The move command operates on the active editor. Wait for the workbench
    // to acknowledge this panel before issuing it.
    const isTargetActive = () => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return panels.get(root) === view && view.active && tab?.label === view.title && tab.input instanceof vscode.TabInputWebview &&
        tab.input.viewType === 'mainThreadWebview-' + viewType;
    };
    for (let i = 0; i < 40 && !isTargetActive(); i++) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    if (!isTargetActive()) {
      void vscode.window.showWarningMessage('Focus the Hunkmunk tab and run the separate-window command again.');
      return;
    }
    moving.add(view);
    try {
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
      await placement.rememberNewWindow(root);
    } finally {
      moving.delete(view);
    }
    followActiveAt.delete(view);
    if (panels.get(root) === view) await placement.observe(view, root, () => panels.get(root) === view && !moving.has(view));
  }

  context.subscriptions.push(
    { dispose: () => { for (const view of panels.values()) view.dispose(); } },
    vscode.window.registerWebviewPanelSerializer(viewType, {
      async deserializeWebviewPanel(restored, state: unknown) {
        // Reuse the actual editor restored by VS Code. Creating a replacement
        // would detach it from the restored floating window and its bounds.
        const root = record(state) && typeof state.moduleRoot === 'string' && path.isAbsolute(state.moduleRoot) ? state.moduleRoot : undefined;
        if (panels.has(root)) restored.dispose();
        else attach(restored, root);
      }
    }),
    vscode.commands.registerCommand('hunkmunk.openRepository', () => openRemembered()),
    vscode.commands.registerCommand('hunkmunk.hideApplication', async () => {
      if (vscode.env.remoteName || process.platform !== 'darwin') return;
      try {
        await hideApplication();
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }),
    vscode.commands.registerCommand('hunkmunk.openSeparate', async () => {
      const view = activePanel() ?? openPanel();
      if (view) await moveToWindow(view, [...panels].find(([, panel]) => panel === view)?.[0]);
    }),
    vscode.commands.registerCommand('hunkmunk.resetWindowPreference', async () => {
      const view = activePanel() ?? panels.get(undefined);
      const root = [...panels].find(([, panel]) => panel === view)?.[0];
      if (!view) return placement.reset(root);
      moving.add(view);
      try {
        await placement.reset(root);
        // The first column belongs to the main window. Query its layout there:
        // getEditorLayout describes only the window containing the focused group.
        const previous = [groups.activeTabGroup, ...recentGroups];
        await vscode.commands.executeCommand('workbench.action.switchToMainWindow');
        await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
        for (let i = 0; groups.activeTabGroup.viewColumn !== vscode.ViewColumn.One && i < 40; i++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        const layout = await vscode.commands.executeCommand<Layout>('vscode.getEditorLayout');
        const mainColumns = columns(layout);
        const destination = previous.find(group => groups.all.includes(group) && group.viewColumn <= mainColumns);
        if (panels.get(root) === view) {
          const group = destination ?? groups.activeTabGroup;
          followActiveAt.set(view, group);
          view.reveal(group.viewColumn);
        }
      } finally {
        moving.delete(view);
      }
    })
  );
}
