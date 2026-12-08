import * as vscode from 'vscode';

export interface Layout { groups?: Layout[]; orientation?: number; size?: number }
interface Placement { column: number; floating: boolean; layout?: Layout }

export function columns(layout: Layout): number {
  return layout.groups?.length ? layout.groups.reduce((n, child) => n + columns(child), 0) : 1;
}

export class PanelPlacement {
  private readonly live = new Map<string, vscode.TabGroup>();
  private readonly windowKinds = new WeakMap<vscode.TabGroup, boolean>();
  private mainColumns?: number;

  constructor(private readonly state: vscode.Memento) {}

  private key(root?: string) { return 'panelPlacement:' + (root ?? ''); }

  followsActive(root?: string) { return this.state.get(this.key(root)) === 'active'; }

  // getEditorLayout describes the focused window; viewColumn counts across windows,
  // starting with the groups in the main window.
  async observe(view: vscode.WebviewPanel, root: string | undefined, current: () => boolean) {
    const groups = vscode.window.tabGroups;
    const group = groups.activeTabGroup;
    const column = view.viewColumn;
    if (!view.active || !column || column !== group.viewColumn) return;
    const layout = await vscode.commands.executeCommand<Layout>('vscode.getEditorLayout');
    if (!layout || !current() || groups.activeTabGroup !== group || !view.active || view.viewColumn !== column) return;
    const count = columns(layout);
    const key = this.key(root);
    const saved = this.state.get<Placement | 'active'>(key);
    let floating = false;
    if (column > 1 && groups.all.length > count) {
      const previous = saved && saved !== 'active' && saved.column === column && saved.floating;
      floating = column > count || (this.windowKinds.get(group) ??
        (this.mainColumns === undefined ? !!previous : column > this.mainColumns));
    }
    this.windowKinds.set(group, floating);
    if (!floating) this.mainColumns = count;
    this.live.set(key, group);
    const next: Placement = { column, floating, ...(!floating && count > 1 ? { layout } : {}) };
    if (JSON.stringify(next) !== JSON.stringify(this.state.get(key))) await this.state.update(key, next);
  }

  async destination(root: string | undefined, fallback: vscode.ViewColumn): Promise<{ column: vscode.ViewColumn; newWindow: boolean }> {
    const groups = vscode.window.tabGroups;
    const key = this.key(root);
    const live = this.live.get(key);
    if (live && groups.all.includes(live)) return { column: live.viewColumn, newWindow: false };
    const saved = this.state.get<Placement | 'active'>(key);
    if (saved === 'active') return { column: fallback, newWindow: false };
    if (!saved) return { column: fallback, newWindow: !root && this.state.get('separateWindow', false) };
    if (saved.floating) return { column: fallback, newWindow: true };

    // Recreate a closed split with its orientation and proportions when doing
    // so only adds the missing group to the single remaining editor.
    if (groups.all.length === 1 && saved.layout && columns(saved.layout) === 2) {
      await vscode.commands.executeCommand('vscode.setEditorLayout', saved.layout);
    }
    return { column: saved.column, newWindow: false };
  }

  async rememberNewWindow(root?: string) {
    const key = this.key(root);
    this.live.delete(key);
    await this.state.update(key, { floating: true, column: vscode.window.tabGroups.activeTabGroup.viewColumn });
  }

  async reset(root?: string) {
    const key = this.key(root);
    this.live.delete(key);
    await this.state.update(key, 'active');
    if (!root) await this.state.update('separateWindow', false);
  }
}
