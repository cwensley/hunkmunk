import React, { useMemo } from 'react';

interface Folder<T> {
  folders: Map<string, Folder<T>>;
  leaves: { name: string; entry: T }[];
}

const byName = new Intl.Collator(undefined, { numeric: true });

function buildTree<T extends { path: string }>(entries: T[]): Folder<T> {
  const root: Folder<T> = { folders: new Map(), leaves: [] };
  for (const entry of entries) {
    const parts = entry.path.split('/');
    const name = parts.pop()!;
    let parent = root;
    for (const segment of parts) {
      let folder = parent.folders.get(segment);
      if (!folder) {
        folder = { folders: new Map(), leaves: [] };
        parent.folders.set(segment, folder);
      }
      parent = folder;
    }
    parent.leaves.push({ name, entry });
  }
  return root;
}

export function PathTree<T extends { path: string }>({ entries, renderFolder, children }: {
  entries: T[];
  renderFolder: (name: string, path: string, contents: () => React.ReactNode) => React.ReactNode;
  children: (entry: T, name: string) => React.ReactNode;
}) {
  const tree = useMemo(() => buildTree(entries), [entries]);

  function render(folder: Folder<T>, prefix: string): React.ReactNode {
    return <>
      {Array.from(folder.folders.keys()).sort(byName.compare).map(name => {
        const path = prefix + name;
        return renderFolder(name, path, () => render(folder.folders.get(name)!, path + '/'));
      })}
      {folder.leaves.map(({ entry, name }) => children(entry, name))}
    </>;
  }
  return <>{render(tree, '')}</>;
}
