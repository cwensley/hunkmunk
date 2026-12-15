import { git } from './git';
import { openableSubmodule, submodules } from './submodules';

export interface PendingSubmodulePush {
  root: string;
  path: string;
  commit?: string;
}

// Walk the gitlinks recorded by the branch being pushed, rather than the
// submodules' current HEADs. Only gitlinks that differ from those in the
// already-published history are checked: an unchanged gitlink was published
// with the parent, and the submodule's own remote refs may simply be stale.
// `published` holds rev-list arguments naming that history (none: all is new).
export async function pendingSubmodulePushes(root: string, revision: string, prefix = '',
  published: string[] = ['--remotes']): Promise<PendingSubmodulePush[]> {
  const initialized = new Set((await submodules(root)).filter(module => module.initialized).map(module => module.path));
  if (!initialized.size) return [];
  const gitlinks = async (commit: string) => {
    const links = new Map<string, string>();
    const tree = await git(root, ['ls-tree', '-r', '-z', commit, '--', ...initialized]);
    for (const entry of tree.split('\0')) {
      const match = /^160000 commit ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
      if (match && initialized.has(match[2])) links.set(match[2], match[1]);
    }
    return links;
  };
  if (published.includes('--remotes') && !(await git(root, ['for-each-ref', '--count=1', 'refs/remotes/'])).trim()) published = [];
  const previous = new Map<string, Set<string>>();
  if (published.length) {
    const commits = (await git(root, ['rev-list', '--boundary', revision, '--not', ...published, '--'])).split('\n').filter(Boolean);
    if (!commits.some(line => !line.startsWith('-'))) return [];
    for (const line of commits) {
      if (!line.startsWith('-')) continue;
      for (const [name, commit] of await gitlinks(line.slice(1))) {
        if (!previous.has(name)) previous.set(name, new Set());
        previous.get(name)!.add(commit);
      }
    }
  }
  const result: PendingSubmodulePush[] = [];
  for (const [name, commit] of await gitlinks(revision)) {
    const old = previous.get(name);
    if (old?.has(commit)) continue;
    const child = await openableSubmodule(root, name);
    const childPath = prefix + name;
    try {
      // A published child can still reference an unpublished grandchild, so
      // check what the new child commits change relative to the old gitlinks.
      const known: string[] = [];
      for (const oid of old ?? []) {
        if (await git(child, ['cat-file', '-e', oid + '^{commit}']).then(() => true, () => false)) known.push(oid);
      }
      result.push(...await pendingSubmodulePushes(child, commit, childPath + '/', known));
      if ((await git(child, ['rev-list', '-n', '1', commit, '--not', '--remotes', '--'])).trim()) {
        result.push({ root: child, path: childPath, commit });
      }
    } catch (error) {
      throw new Error(`Could not check submodule “${childPath}”. Fetch or initialize its recorded commit before pushing.\n${error}`);
    }
  }
  return result;
}
