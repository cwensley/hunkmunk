import * as vscode from 'vscode';
import { searchCommits } from './commitSearch';

interface Item extends vscode.QuickPickItem { hash?: string; more?: boolean }
const pageSize = 50;

export function pickCommit(root: string, panelClosed: AbortSignal): Promise<string | undefined> {
  const picker = vscode.window.createQuickPick<Item>();
  picker.title = 'Find commit';
  picker.placeholder = 'Enter a SHA prefix, author name or email, or message text';
  let search: AbortController | undefined;
  let matches: ReturnType<typeof searchCommits> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let items: Item[] = [];
  let loading = false;

  function cancelSearch() {
    clearTimeout(timer);
    search?.abort();
    void matches?.return(undefined).catch(() => {});
    matches = undefined;
    loading = false;
  }

  async function loadPage() {
    const iterator = matches;
    const signal = search?.signal;
    if (!iterator || !signal || signal.aborted || loading) return;
    loading = picker.busy = true;
    let lastPaint = 0;
    try {
      for (let i = 0; i < pageSize; i++) {
        const next = await iterator.next();
        if (signal.aborted) return;
        if (next.done) {
          picker.items = items.length ? items.slice() : [{ label: 'No matching commits', alwaysShow: true }];
          return;
        }
        const { hash, author, date, subject } = next.value;
        items.push({ hash, label: subject || '(No subject)', description: hash.slice(0, 10) + ' · ' + author + ' · ' + date, alwaysShow: true });
        if (Date.now() - lastPaint > 100) {
          picker.items = items.slice();
          lastPaint = Date.now();
        }
      }
      picker.items = [...items, { label: 'Search for more matches…', more: true, alwaysShow: true }];
    } catch (error) {
      if (!signal.aborted) picker.items = [...items, { label: 'Search failed', detail: (error as Error).message, alwaysShow: true }];
    } finally {
      if (!signal.aborted) loading = picker.busy = false;
    }
  }

  return new Promise(resolve => {
    let selected: string | undefined;
    const hide = () => picker.hide();
    const listeners = [
      picker.onDidChangeValue(text => {
        cancelSearch();
        items = [];
        picker.items = [];
        picker.busy = !!text.trim();
        if (!picker.busy) return;
        search = new AbortController();
        matches = searchCommits(root, text, search.signal);
        timer = setTimeout(() => { void loadPage(); }, 200);
      }),
      picker.onDidAccept(() => {
        const item = picker.selectedItems[0];
        if (item?.more) { void loadPage(); return; }
        if (item?.hash) { selected = item.hash; hide(); }
      }),
      picker.onDidHide(() => {
        panelClosed.removeEventListener('abort', hide);
        cancelSearch();
        for (const listener of listeners) listener.dispose();
        picker.dispose();
        resolve(selected);
      }),
    ];
    panelClosed.addEventListener('abort', hide, { once: true });
    picker.show();
    if (panelClosed.aborted) hide();
  });
}
