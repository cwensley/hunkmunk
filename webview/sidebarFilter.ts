import type { BranchNode, buildBranchTree } from './branchTree';
import type { StashEntry, Submodule, Worktree } from '../src/types';

export const filterPageSize = 80;

export function indexWorktrees(entries: Worktree[] = []) {
  return entries.map(entry => ({ entry, text: [entry.name, entry.path, entry.revision, entry.detachedHead,
    entry.current && 'current', entry.main && 'main', entry.locked && 'locked', entry.prunable && 'unavailable',
  ].filter(Boolean).join('\n').toLowerCase() }));
}

export function indexSubmodules(entries: Submodule[] = []) {
  return entries.map(entry => ({ entry, text: entry.path.toLowerCase() }));
}

export function indexStashes(entries: StashEntry[] = []) {
  return entries.map(entry => ({ entry, text: `stash@{${entry.index}}\n${entry.message}\n${entry.oid}`.toLowerCase() }));
}

export function stashTreeLabel(message: string) {
  const prefix = /^(On|WIP on) (?:[^\s:]+|\(no branch\)):\s*/.exec(message);
  let name = message.slice(prefix?.[0].length ?? 0);
  // Git includes the base commit's abbreviated hash only in its default WIP message.
  if (prefix?.[1] === 'WIP on') name = name.replace(/^[0-9a-f]{4,64}(?:\s+|$)/, '');
  return name.trim() || 'Unnamed stash';
}

function matchingEntries<T>(index: { entry: T; text: string }[], query: string, limit: number) {
  const entries: T[] = [];
  for (const item of index) {
    if (!item.text.includes(query)) continue;
    if (entries.length === limit) return { entries, more: true };
    entries.push(item.entry);
  }
  return { entries, more: false };
}

// Walk the already sorted tree. Only copy ancestors of visible matches, and stop
// after the first extra match so broad queries don't mount thousands of buttons.
function matchingNodes<T extends BranchNode>(nodes: T[], query: string, page: { remaining: number; more: boolean }): T[] {
  const matches: T[] = [];
  for (const node of nodes) {
    if (page.more) break;
    if (node.children?.length) {
      const children = matchingNodes(node.children, query, page);
      if (children.length) matches.push({ ...node, children });
    } else if (node.searchName.includes(query)) {
      if (page.remaining === 0) { page.more = true; break; }
      page.remaining--;
      matches.push(node);
    }
  }
  return matches;
}

export function filterSidebar(tree: ReturnType<typeof buildBranchTree>, worktrees: ReturnType<typeof indexWorktrees>,
  submodules: ReturnType<typeof indexSubmodules>, stashes: ReturnType<typeof indexStashes>, query: string, limit = filterPageSize) {
  const localPage = { remaining: limit, more: false };
  const remotePage = { remaining: limit, more: false };
  const tagPage = { remaining: limit, more: false };
  const localQuery = query === 'local branches' ? '' : query;
  const leading = matchingNodes(tree.leading, localQuery, localPage);
  const locals = matchingNodes(tree.locals, localQuery, localPage);
  const remotes = matchingNodes(tree.remotes, query === 'remotes' ? '' : query, remotePage);
  const tags = matchingNodes(tree.tags, query === 'tags' ? '' : query, tagPage);
  const wt = matchingEntries(worktrees, query === 'worktrees' ? '' : query, limit);
  const mods = matchingEntries(submodules, query === 'submodules' ? '' : query, limit);
  const saved = matchingEntries(stashes, query === 'stashes' ? '' : query, limit);
  return { leading, locals, remotes, tags, worktrees: wt.entries, submodules: mods.entries, stashes: saved.entries,
    more: localPage.more || remotePage.more || tagPage.more || wt.more || mods.more || saved.more };
}
