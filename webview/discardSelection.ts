import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { Change } from '../src/types';
import type { MenuItem } from './menu';

function visibleNodes(row: HTMLElement): HTMLElement[] {
  const rows = row.closest('section')!.querySelectorAll<HTMLElement>('[data-change-node]');
  return Array.from(rows).filter(el => {
    // The summary itself stays visible when its own details element is closed.
    const parent = el.matches('summary') ? el.parentElement?.parentElement : el.parentElement;
    return !parent?.closest('details:not([open])');
  });
}

export function useDiscardSelection(entries: Change[], discard: ((files: Change[]) => void) | undefined, busy: boolean) {
  const [nodes, setNodes] = useState<Set<string>>();
  const anchor = useRef<string>(undefined);
  const enabled = !!discard;
  useEffect(() => {
    if (!nodes?.size) return;
    const remaining = entries.filter(file => nodes.has(file.path)).map(file => file.path);
    if (remaining.length !== nodes.size) setNodes(new Set(remaining));
  }, [nodes, entries]);
  // Each folder maps to the exact unstaged files shown beneath it, including collapsed rows.
  const folders = useMemo(() => {
    const result = new Map<string, string[]>();
    if (!enabled) return result;
    for (const { path } of entries) {
      for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1)) {
        const key = path.slice(0, slash + 1);
        const files = result.get(key);
        if (files) files.push(path);
        else result.set(key, [path]);
      }
    }
    return result;
  }, [entries, enabled]);
  const pathsIn = (node: string) => folders.get(node) ?? [node];
  const isSelected = (node: string) => nodes && pathsIn(node).every(path => nodes.has(path));
  const filesIn = (selection: Set<string>) => entries.filter(file => selection.has(file.path));
  function select(event: MouseEvent<HTMLElement>, node: string) {
    if (!discard) return;
    event.currentTarget.focus({ preventScroll: true });
    const additive = event.metaKey || event.ctrlKey;
    if (event.shiftKey || additive) event.preventDefault();
    const next = new Set(additive ? nodes : []);
    if (event.shiftKey && anchor.current) {
      const order = visibleNodes(event.currentTarget);
      const from = order.findIndex(row => row.dataset.changeNode === anchor.current);
      const to = order.indexOf(event.currentTarget);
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
  function menu(node: string, groups: MenuItem[][]) {
    if (!discard) return groups;
    let selection = nodes;
    if (!selection || !isSelected(node)) {
      selection = new Set(pathsIn(node));
      setNodes(selection);
      anchor.current = node;
    }
    const files = filesIn(selection);
    return [...groups, [{ label: files.length > 1 ? `Discard changes to ${files.length} files…` : 'Discard changes…',
      disabled: busy || !files.length, run: () => discard(files) }]];
  }
  function shortcut(event: KeyboardEvent<HTMLElement>) {
    if (!discard || !(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'd') return;
    const node = (event.target as HTMLElement).closest<HTMLElement>('[data-change-node]')?.dataset.changeNode;
    if (!node) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || busy) return;
    const files = filesIn(nodes ?? new Set(pathsIn(node)));
    if (files.length) discard(files);
  }
  return { isSelected, select, menu, shortcut };
}
