import type { BranchOrder, RepositoryInfo } from '../src/types';

export interface BranchNode {
  name: string;
  label: string;
  rank: number;
  searchName: string;
  children?: BranchNode[];
}

const collator = new Intl.Collator(undefined, { numeric: true });

export function buildBranchTree(info: RepositoryInfo | undefined, pins: Set<string>, order: BranchOrder, activity?: Record<string, number>) {
  const ranks = new Map(Object.entries(activity ?? {}));
  if (order === 'recent' && info) {
    if (info.branch) ranks.set('refs/heads/' + info.branch, Number.MAX_SAFE_INTEGER);
    for (const [local, upstream] of Object.entries(info.localUpstreams)) {
      const rank = ranks.get('refs/heads/' + local);
      if (rank !== undefined && upstream.startsWith('refs/remotes/')) {
        ranks.set(upstream, Math.max(rank, ranks.get(upstream) ?? -Infinity));
      }
    }
  }
  function compare(a: BranchNode, b: BranchNode) {
    if ((order === 'recent' || order === 'commit') && a.rank !== b.rank) return b.rank - a.rank;
    const byName = collator.compare(a.label, b.label);
    return order === 'reverse' ? -byName : byName;
  }
  let current: BranchNode | undefined;
  const leading: BranchNode[] = [];
  function tree(names: string[], prefix: string, remotePrefix = '') {
    const tags = prefix === 'refs/tags/';
    const sort = tags ? (a: BranchNode, b: BranchNode) => b.rank - a.rank || collator.compare(a.label, b.label) : compare;
    const roots: BranchNode[] = [];
    const folders = new Map<string, BranchNode & { children: BranchNode[] }>();
    for (const name of names) {
      const rank = tags ? info?.tagDates?.[name] ?? 0 : ranks.get(prefix + name) ?? -Infinity;
      const searchName = (remotePrefix + name).toLowerCase();
      if (prefix === 'refs/heads/' && (name === info?.branch || pins.has(name))) {
        const node = { name, label: name, rank, searchName };
        if (name === info?.branch) current = node;
        else leading.push(node);
        continue;
      }
      const parts = name.split('/');
      const label = parts.pop()!;
      let path = '';
      let siblings = roots;
      for (const segment of parts) {
        path += '/' + segment;
        let folder = folders.get(path);
        if (!folder) {
          folder = { name: path, label: segment, rank, searchName: '', children: [] };
          folders.set(path, folder);
          siblings.push(folder);
        }
        folder.rank = Math.max(folder.rank, rank);
        siblings = folder.children;
      }
      siblings.push({ name, label, rank, searchName });
    }
    for (const folder of folders.values()) folder.children.sort(sort);
    return roots.sort(sort);
  }
  const locals = tree(info?.localBranches ?? [], 'refs/heads/');
  leading.sort(compare);
  if (current) leading.unshift(current);
  const remoteNames = new Map((info?.remotes ?? []).map(name => [name, [] as string[]]));
  for (const { remote, branch } of info?.remoteBranches ?? []) remoteNames.get(remote)?.push(branch);
  const remotes = Array.from(remoteNames, ([name, names]) => {
    const children = tree(names, 'refs/remotes/' + name + '/', name + '/');
    return { name, label: name, rank: children[0]?.rank ?? -Infinity, children, searchName: name.toLowerCase() };
  }).sort(compare);
  const tags = tree(Object.keys(info?.tags ?? {}), 'refs/tags/');
  return { locals, leading, remotes, tags };
}
