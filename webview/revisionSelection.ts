export function revisionSelection(keys: readonly string[], visible: readonly string[], anchor: string | undefined,
  target: string, shift: boolean, additive: boolean) {
  const from = anchor === undefined ? -1 : visible.indexOf(anchor), to = visible.indexOf(target);
  if (shift && from >= 0 && to >= 0) {
    const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { keys: [...new Set([...(additive ? keys : []), ...range])], anchor };
  }
  return { keys: additive ? keys.includes(target) ? keys.filter(key => key !== target) : [...keys, target] : [target], anchor: target };
}

export type TreeNode = { key: string; label: string; parent?: string; expanded?: boolean };
export function treeKeyAction(rows: TreeNode[], index: number, key: string): { focus?: string; toggle?: string } | undefined {
  const row = rows[index];
  if (!row) return;
  switch (key) {
    case 'ArrowUp': return { focus: rows[Math.max(0, index - 1)].key };
    case 'ArrowDown': return { focus: rows[Math.min(rows.length - 1, index + 1)].key };
    case 'Home': return { focus: rows[0].key };
    case 'End': return { focus: rows[rows.length - 1].key };
    case 'ArrowRight': return row.expanded === false ? { toggle: row.key }
      : row.expanded && rows[index + 1]?.parent === row.key ? { focus: rows[index + 1].key } : {};
    case 'ArrowLeft': return row.expanded ? { toggle: row.key } : { focus: row.parent };
  }
}

export function treeTypeAhead(rows: TreeNode[], index: number, query: string) {
  for (let step = 1; step <= rows.length; step++) {
    const row = rows[(Math.max(-1, index) + step) % rows.length];
    if (row.label.toLocaleLowerCase().startsWith(query.toLocaleLowerCase())) return row.key;
  }
}
