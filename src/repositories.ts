import * as vscode from 'vscode';
import { execFile } from 'node:child_process';
import { join, normalize } from 'node:path';
import { promisify } from 'node:util';
import { isInside, moduleParent } from './submodules';
import { repositoryPathKey } from './repositoryPaths';

const exec = promisify(execFile);

// The built-in Git extension also discovers nested repositories and watches
// the index and refs, including metadata stored outside a linked worktree.
interface Repository {
  rootUri: vscode.Uri;
  state: { onDidChange: vscode.Event<void>; submodules?: readonly { path: string }[] };
}

interface GitApi {
  repositories: Repository[];
  onDidOpenRepository: vscode.Event<Repository>;
  onDidCloseRepository: vscode.Event<Repository>;
}

interface GitExports { getAPI(version: 1): GitApi }

export class Repositories implements vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  private subscriptions = new Map<Repository, vscode.Disposable>();
  private api?: GitApi;
  private rootPaths = new Map<string, string>();

  async initialize(listChanged: () => void, stateChanged: (root: string) => void) {
    if (!vscode.workspace.isTrusted) return;
    const extension = vscode.extensions.getExtension<GitExports>('vscode.git');
    if (!extension) return;
    const git = await extension.activate();
    this.api = git.getAPI(1);
    const observe = (repo: Repository) => {
      this.subscriptions.get(repo)?.dispose();
      this.subscriptions.set(repo, repo.state.onDidChange(() => {
        const root = normalize(repo.rootUri.fsPath);
        stateChanged(this.rootPaths.get(repositoryPathKey(root)) ?? root);
      }));
    };
    this.api.repositories.forEach(observe);
    this.disposables.push(this.api.onDidOpenRepository(repo => { observe(repo); listChanged(); }),
      this.api.onDidCloseRepository(repo => {
        this.subscriptions.get(repo)?.dispose();
        this.subscriptions.delete(repo);
        listChanged();
      }));
  }

  async roots(): Promise<string[]> {
    // Workspace roots take priority over submodules reported by Git discovery.
    const roots = new Map<string, string>();
    const add = (root: string) => {
      const normalized = normalize(root);
      const key = repositoryPathKey(normalized);
      if (!roots.has(key)) roots.set(key, normalized);
    };
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== 'file') continue;
      try {
        const { stdout } = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: folder.uri.fsPath });
        add(stdout.replace(/\r?\n$/, ''));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Git could not be started. Install Git and make sure it is on PATH.');
        if (!String(err).includes('not a git repository')) throw err;
      }
    }
    const discovered = (this.api?.repositories ?? []).filter(repo => repo.rootUri.scheme === 'file');
    const knownModules = new Set(discovered.flatMap(repo =>
      (repo.state.submodules ?? []).map(module => repositoryPathKey(join(repo.rootUri.fsPath, module.path)))));
    for (const root of discovered.map(repo => normalize(repo.rootUri.fsPath)).sort()) add(root);
    const all = [...roots.values()];
    const primary = await Promise.all(all.map(async root => {
      if (!all.some(other => isInside(other, root))) return true;
      if (knownModules.has(repositoryPathKey(root))) return false;
      // Git discovery can publish the child before its parent's state is ready.
      return moduleParent(root).then(parent => !parent, () => false);
    }));
    const result = all.filter((_, i) => primary[i]);
    this.rootPaths = new Map(result.map(root => [repositoryPathKey(root), root]));
    return result;
  }

  dispose() {
    this.disposables.forEach(item => item.dispose());
    this.subscriptions.forEach(item => item.dispose());
  }
}
