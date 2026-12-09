import { lstat, readdir, realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { git, withRepositoryWrite } from './git';
import { isInside, moduleParent } from './submodules';

export type CleanMode = 'repository' | 'submodules' | 'initialize';
export interface CleanPlan {
  root: string;
  head: string;
  branch: string;
  modules: CleanPlan[];
}

export async function prepareClean(root: string, mode: CleanMode): Promise<CleanPlan> {
  root = await realpath(root);
  if (!['repository', 'submodules', 'initialize'].includes(mode)) throw new Error('Choose a valid clean option.');
  const [top, head, branch, metadata] = await Promise.all([
    git(root, ['rev-parse', '--show-toplevel']), git(root, ['rev-parse', '--verify', 'HEAD^{commit}']),
    git(root, ['rev-parse', '--symbolic-full-name', 'HEAD']), git(root, ['rev-parse', '--absolute-git-dir']),
  ]);
  if (await realpath(top.trimEnd()) !== root) throw new Error('Select the repository root before cleaning.');
  const pending = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer'];
  if ((await readdir(metadata.trimEnd())).some(name => pending.includes(name))) {
    throw new Error('Finish or abort the current Git operation before cleaning.');
  }
  const modules: CleanPlan[] = [];
  if (mode !== 'repository') {
    // Include staged removals as well as additions. Local edits to .gitmodules
    // must not redirect cleanup or hide an initialized checkout from validation.
    const entries = await Promise.all([
      git(root, ['ls-files', '--stage', '-z']), git(root, ['ls-tree', '-r', '-z', 'HEAD']),
    ]);
    const seen = new Set<string>();
    for (const entry of entries.join('\0').split('\0')) {
      if (!entry.startsWith('160000 ')) continue;
      const name = entry.slice(entry.indexOf('\t') + 1);
      if (seen.has(name)) continue;
      seen.add(name);
      const child = path.resolve(root, name);
      if (!isInside(root, child)) throw new Error('Invalid submodule path: ' + name);
      const marker = await lstat(path.join(child, '.git')).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (!marker) continue;
      const actual = await realpath(child);
      let belongs = await moduleParent(actual) === root;
      if (!belongs && marker.isFile()) {
        // A staged gitlink removal hides the superproject from rev-parse.
        // Its saved metadata must still belong to this parent's modules store.
        const [dir, storage, common] = await Promise.all([
          git(actual, ['rev-parse', '--absolute-git-dir']), git(root, ['rev-parse', '--git-path', 'modules']),
          git(actual, ['rev-parse', '--git-common-dir']),
        ]);
        const gitDir = await realpath(dir.trimEnd());
        const store = await realpath(path.resolve(root, storage.trimEnd())).catch(() => undefined);
        belongs = !!store && isInside(store, gitDir) && await realpath(path.resolve(actual, common.trimEnd())) === gitDir;
      }
      if (!isInside(root, actual) || !belongs) throw new Error('Invalid submodule checkout: ' + name);
      modules.push(await prepareClean(actual, mode));
    }
  }
  return { root, head: head.trim(), branch: branch.trimEnd(), modules };
}

export async function cleanRepository(root: string, mode: CleanMode, confirmed: CleanPlan): Promise<void> {
  const roots: string[] = [];
  function collect(plan: CleanPlan) {
    if (roots.includes(plan.root)) return;
    roots.push(plan.root);
    plan.modules.forEach(collect);
  }
  collect(confirmed);
  async function locked(index: number): Promise<void> {
    if (index < roots.length) return withRepositoryWrite(roots[index], () => locked(index + 1));
    if (!isDeepStrictEqual(confirmed, await prepareClean(root, mode))) {
      throw new Error('The checkout or submodules changed. Review the clean options and try again.');
    }
    async function reset(plan: CleanPlan): Promise<void> {
      for (const child of plan.modules) await reset(child);
      await git(plan.root, ['reset', '--hard', '--no-recurse-submodules', plan.head, '--']);
      await git(plan.root, ['clean', '-ffdx']);
    }
    await reset(confirmed);
    if (mode !== 'repository') {
      await git(root, ['submodule', 'update', '--checkout', '--force', '--recursive',
        ...(mode === 'initialize' ? ['--init'] : [])], undefined, 120_000);
      // Checking out recorded commits can change ignore rules or add nested modules.
      const updated = await prepareClean(root, mode);
      async function cleanModules(plan: CleanPlan): Promise<void> {
        for (const child of plan.modules) {
          await cleanModules(child);
          await git(child.root, ['clean', '-ffdx']);
        }
      }
      await cleanModules(updated);
    }
  }
  await locked(0);
}
