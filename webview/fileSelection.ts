import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { Change } from '../src/types';


function visibleNodes(row: HTMLElement): HTMLElement[] {
  const rows = row.closest('section')!.querySelectorAll<HTMLElement>('[data-change-node]');
  return Array.from(rows).filter(el => {
    // The summary itself stays visible when its own details element is closed.
    const parent = el.matches('summary') ? el.parentElement?.parentElement : el.parentElement;
    return !parent?.closest('details:not([open])');
  });
}

export function listShortcut(event: KeyboardEvent<HTMLElement>, key: string) {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === key;
}

export function useFileSelection(entries: Change[], discard: ((files: Change[]) => void) | undefined, busy: boolean) {
  const [nodes, setNodes] = useState<Set<string>>();
  const anchor = useRef<string>(undefined);
  useEffect(() => {
    if (!nodes?.size) return;
    const remaining = entries.filter(file => nodes.has(file.path)).map(file => file.path);
    if (remaining.length !== nodes.size) setNodes(new Set(remaining));
  }, [nodes, entries]);
  // Each folder maps to the exact files shown beneath it, including collapsed rows.
  const folders = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { path } of entries) {
      for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1)) {
        const key = path.slice(0, slash + 1);
        const files = result.get(key);
        if (files) files.push(path);
        else result.set(key, [path]);
      }
    }
    return result;
  }, [entries]);
  const pathsIn = (node: string) => folders.get(node) ?? [node];
  const isSelected = (node: string) => nodes && pathsIn(node).every(path => nodes.has(path));
  const filesIn = (selection: Set<string>) => entries.filter(file => selection.has(file.path));
  function select(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, node: string, row = event.currentTarget) {
    row.focus({ preventScroll: true });
    const additive = event.metaKey || event.ctrlKey;
    if (event.shiftKey || additive) event.preventDefault();
    const next = new Set(additive ? nodes : []);
    if (event.shiftKey && anchor.current) {
      const order = visibleNodes(row);
      const from = order.findIndex(row => row.dataset.changeNode === anchor.current);
      const to = order.indexOf(row);
      if (from >= 0 && to >= 0) {
        for (const row of order.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          const item = row.dataset.changeNode!;
          // The visible children of an expanded folder participate individually in the range.
          if (item !== anchor.current && item !== node && row.matches('details[open] > summary')) continue;
          for (const path of pathsIn(item)) next.add(path);
        }
        setNodes(next);
        return;
      }
    }
    const remove = additive && isSelected(node);
    for (const path of pathsIn(node)) {
      if (remove) next.delete(path);
      else next.add(path);
    }
    anchor.current = node;
    setNodes(next);
  }
  function selectAll() {
    setNodes(new Set(entries.map(file => file.path)));
  }
  function contextFiles(node: string) {
    let selection = nodes;
    if (!selection || !isSelected(node)) {
      selection = new Set(pathsIn(node));
      setNodes(selection);
      anchor.current = node;
    }
    return filesIn(selection);
  }
  function navigate(event: KeyboardEvent<HTMLElement>, preview: (file: Change) => void) {
    if (event.metaKey || event.ctrlKey || event.altKey) return false;
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-change-node]');
    if (!row) return false;
    const order = visibleNodes(row);
    const index = order.indexOf(row);
    let target: HTMLElement | undefined;
    const folder = row.matches('summary') ? row.parentElement as HTMLDetailsElement : undefined;
    switch (event.key) {
      case 'ArrowDown': target = order[Math.min(index + 1, order.length - 1)]; break;
      case 'ArrowUp': target = order[Math.max(index - 1, 0)]; break;
      case 'Home': target = order[0]; break;
      case 'End': target = order[order.length - 1]; break;
      case 'ArrowRight':
        if (folder && !folder.open) folder.open = true;
        else if (folder) target = order[index + 1];
        break;
      case 'ArrowLeft':
        if (folder?.open) folder.open = false;
        else target = (folder ? folder.parentElement : row.parentElement)?.closest('details')
          ?.querySelector<HTMLElement>(':scope > summary') ?? undefined;
        break;
      default: return false;
    }
    event.preventDefault();
    event.stopPropagation();
    if (target) {
      // Keep the original range anchor when extending a selection from the clicked row.
      anchor.current ??= row.dataset.changeNode;
      const node = target.dataset.changeNode!;
      select(event, node, target);
      target.scrollIntoView({ block: 'nearest' });
      const file = entries.find(entry => entry.path === node);
      if (file) preview(file);
    }
    return true;
  }
  function shortcut(event: KeyboardEvent<HTMLElement>) {
    if (listShortcut(event, 'a')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) selectAll();
      return;
    }
    if (!discard || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'd') return;
    const node = (event.target as HTMLElement).closest<HTMLElement>('[data-change-node]')?.dataset.changeNode;
    if (!node && !nodes?.size) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || busy) return;
    const files = filesIn(nodes ?? new Set(node ? pathsIn(node) : []));
    if (files.length) discard(files);
  }
  return { isSelected, select, selectAll, contextFiles, shortcut, navigate };
}
