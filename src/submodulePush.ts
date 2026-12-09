import { git } from './git';
import { openableSubmodule, submodules } from './submodules';

export interface PendingSubmodulePush {
  root: string;
  path: string;
  commit?: string;
}

// Walk the gitlinks recorded by the branch being pushed, rather than the
// submodules' current HEADs. A published child can still reference an
// unpublished grandchild, so inspect descendants even when the child is on a remote.
export async function pendingSubmodulePushes(root: string, revision: string, prefix = ''): Promise<PendingSubmodulePush[]> {
  const initialized = new Set((await submodules(root)).filter(module => module.initialized).map(module => module.path));
  if (!initialized.size) return [];
  const tree = await git(root, ['ls-tree', '-r', '-z', revision, '--', ...initialized]);
  const result: PendingSubmodulePush[] = [];
  for (const entry of tree.split('\0')) {
    const match = /^160000 commit ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
    if (!match || !initialized.has(match[2])) continue;
    const [, commit, name] = match;
    const child = await openableSubmodule(root, name);
    const childPath = prefix + name;
    try {
      result.push(...await pendingSubmodulePushes(child, commit, childPath + '/'));
      if ((await git(child, ['rev-list', '-n', '1', commit, '--not', '--remotes', '--'])).trim()) {
        result.push({ root: child, path: childPath, commit });
      }
    } catch (error) {
      throw new Error(`Could not check submodule “${childPath}”. Fetch or initialize its recorded commit before pushing.\n${error}`);
    }
  }
  return result;
}
