import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { treeKeyAction, treeTypeAhead, type TreeNode } from './revisionSelection';

export function visibleTreeRows(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-tree-row]')).filter(row => {
    const parent = row.matches('summary') ? row.parentElement?.parentElement : row.parentElement;
    return !parent?.closest('details:not([open])') && !row.matches(':disabled');
  });
}

function parentRow(row: HTMLElement) {
  return (row.matches('summary') ? row.parentElement?.parentElement : row.parentElement)
    ?.closest('details')?.querySelector<HTMLElement>(':scope > summary');
}

export function useTreeNavigation(select: (event: KeyboardEvent<HTMLElement>, row: HTMLElement, allowRange?: boolean) => void,
  selectAll: () => void, clear: () => void) {
  const root = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string>();
  const prefix = useId();
  const typed = useRef({ text: '', time: 0 });
  useLayoutEffect(() => {
    if (!root.current) return;
    const rows = visibleTreeRows(root.current);
    if (!rows.some(row => row.dataset.treeRow === focused) && rows[0]) setFocused(rows[0].dataset.treeRow);
    for (const row of rows) {
      let level = row.matches('summary') ? 0 : 1;
      let ancestor = row.parentElement?.closest('details');
      while (ancestor) { level++; ancestor = ancestor.parentElement?.closest('details'); }
      row.setAttribute('aria-level', String(Math.max(1, level)));
      const group = row.matches('summary') ? row.parentElement?.querySelector<HTMLElement>(':scope > .tree-children') : undefined;
      if (group) {
        group.id = prefix + ':' + encodeURIComponent(row.dataset.treeRow!);
        group.setAttribute('role', 'group');
        row.setAttribute('aria-owns', group.id);
      } else row.removeAttribute('aria-owns');
    }
  });
  function focus(row?: HTMLElement) {
    if (!row) return;
    setFocused(row.dataset.treeRow); row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-row]');
    if (!row || !root.current || event.altKey) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault(); event.stopPropagation(); selectAll(); return;
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clear(); return; }
    const rows = visibleTreeRows(root.current), index = rows.indexOf(row);
    const nodes: TreeNode[] = rows.map(row => ({ key: row.dataset.treeRow!, label: row.dataset.treeLabel ?? '',
      parent: parentRow(row)?.dataset.treeRow, expanded: row.matches('summary') ? (row.parentElement as HTMLDetailsElement).open : undefined }));
    const action = treeKeyAction(nodes, index, event.key);
    if (action) {
      event.preventDefault(); event.stopPropagation(); typed.current.text = '';
      if (action.toggle) rows.find(row => row.dataset.treeRow === action.toggle)?.click();
      const target = rows.find(row => row.dataset.treeRow === action.focus);
      if (target) {
        focus(target);
        if (!event.ctrlKey && !event.metaKey && target.dataset.revisionKey) select(event, target);
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation();
      if (row.dataset.revisionKey) select(event, row);
      else row.click();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.key.length !== 1) return;
    const now = Date.now();
    typed.current.text = now - typed.current.time > 700 ? event.key : typed.current.text + event.key;
    typed.current.time = now;
    const text = [...typed.current.text].every(character => character === typed.current.text[0]) ? typed.current.text[0] : typed.current.text;
    const match = treeTypeAhead(nodes, index, text);
    if (match) {
      event.preventDefault(); event.stopPropagation();
      const target = rows.find(row => row.dataset.treeRow === match)!; focus(target);
      if (target.dataset.revisionKey) select(event, target, false);
    }
  }
  return { root, focusFirst: () => { if (root.current) focus(visibleTreeRows(root.current)[0]); },
    row: (key: string, label: string, expanded?: boolean) => ({ role: 'treeitem' as const, tabIndex: focused === key ? 0 : -1,
      'data-tree-row': key, 'data-tree-label': label, 'aria-expanded': expanded }),
    handlers: { onKeyDown, onFocusCapture: (event: React.FocusEvent<HTMLDivElement>) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-row]');
      if (row) setFocused(row.dataset.treeRow);
    } } };
}
