import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { git, withRepositoryWrite } from './git';
import { blobPreview } from './commitInspector';
import type { ConflictChoice, ConflictVersions, RebaseAction, IntegrationResult, IntegrationState } from './types';

async function metadata(dir: string, name: string) {
  try { return (await readFile(join(dir, name), 'utf8')).trimEnd(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
}

export async function integrationState(root: string): Promise<IntegrationState | null> {
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const names = await readdir(dir);
  const merge = names.includes('rebase-merge');
  if (!merge && !names.includes('rebase-apply')) {
    if (!names.includes('MERGE_HEAD')) return null;
    const [incoming, branch, head] = await Promise.all([metadata(dir, 'MERGE_HEAD'),
      git(root, ['branch', '--show-current']), git(root, ['rev-parse', '--verify', 'HEAD'])]);
    if (!incoming) return null;
    const targets = incoming.split(/\r?\n/);
    return { kind: 'merge', branch: branch.trimEnd() || 'detached HEAD', targets, token: JSON.stringify(['merge', branch, head, targets]) };
  }
  const state = join(dir, merge ? 'rebase-merge' : 'rebase-apply');
  if (!merge && !(await readdir(state)).includes('rebasing')) return null; // git am shares this directory.
  const [head, onto, orig, commit, step, total] = await Promise.all(
    ['head-name', 'onto', 'orig-head', merge ? 'stopped-sha' : 'original-commit', merge ? 'msgnum' : 'next',
      merge ? 'end' : 'last'].map(name => metadata(state, name)));
  return { kind: 'rebase', branch: head.replace(/^refs\/heads\//, ''), onto, commit, step, total,
    token: JSON.stringify([head, orig, onto, commit, step]) };
}

export async function rebaseState(root: string) {
  const state = await integrationState(root);
  return state?.kind === 'rebase' ? state : null;
}

const unmerged = (root: string) => git(root, ['ls-files', '-u', '-z']);
async function runIntegration(root: string, kind: 'merge' | 'rebase', args: string[]): Promise<IntegrationResult> {
  const options = kind === 'rebase' ? ['-c', 'rebase.updateRefs=false'] : [];
  try {
    await git(root, ['-c', 'core.editor=true', ...options, kind, ...args], undefined, 0);
  } catch (error) {
    if (args[0] === '--abort' || (await integrationState(root))?.kind !== kind || !await unmerged(root)) throw error;
    return { paused: true, conflicts: true };
  }
  return { paused: (await integrationState(root))?.kind === kind, conflicts: !!await unmerged(root) };
}

async function verifyTarget(root: string, branch: string, head: string, target: string, ref?: string) {
  const [current, tip] = await Promise.all([
    git(root, ['symbolic-ref', '-q', 'HEAD']), git(root, ['rev-parse', '--verify', 'HEAD']),
  ]);
  if (current.trimEnd() !== 'refs/heads/' + branch || tip.trim() !== head) throw new Error('The checked-out branch changed. Select the target again.');
  if (target === head) throw new Error('Select a different commit.');
  if (ref && (await git(root, ['show-ref', '--verify', '--hash', ref])).trim() !== target) throw new Error('The target branch moved. Select it again.');
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const operations = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer'];
  if ((await readdir(dir)).some(name => operations.includes(name))) throw new Error('Finish the current Git operation before starting another.');
}

export function startRebase(root: string, branch: string, head: string, target: string, ref: string | undefined, autoStash: boolean) {
  return withRepositoryWrite(root, async () => {
    await verifyTarget(root, branch, head, target, ref);
    return runIntegration(root, 'rebase', [autoStash ? '--autostash' : '--no-autostash', '--no-fork-point', '--', target]);
  });
}

export function resumeRebase(root: string, action: RebaseAction, token: string) {
  return withRepositoryWrite(root, async () => {
    if ((await rebaseState(root))?.token !== token) throw new Error('The rebase step changed. Review Local Changes and try again.');
    if (action === 'continue' && await unmerged(root)) throw new Error('Resolve each conflicted file before continuing.');
    return runIntegration(root, 'rebase', ['--' + action]);
  });
}

export function startMerge(root: string, branch: string, head: string, target: string, ref: string | undefined, autoStash: boolean) {
  return withRepositoryWrite(root, async () => {
    await verifyTarget(root, branch, head, target, ref);
    const source = ref?.replace(/^refs\/(heads|remotes)\//, '') ?? target.slice(0, 10);
    return runIntegration(root, 'merge', ['--ff', '--commit', '--no-squash', '--no-edit', '--no-overwrite-ignore',
      autoStash ? '--autostash' : '--no-autostash', '-m', `Merge ${source} into ${branch}`, '--', target]);
  });
}

export function resumeMerge(root: string, action: 'continue' | 'abort', token: string) {
  return withRepositoryWrite(root, async () => {
    const state = await integrationState(root);
    if (state?.kind !== 'merge' || state.token !== token) throw new Error('The merge changed. Review Local Changes and try again.');
    if (action === 'continue' && await unmerged(root)) throw new Error('Resolve each conflicted file before completing the merge.');
    return runIntegration(root, 'merge', ['--' + action]);
  });
}

async function conflictStages(root: string, path: string) {
  const raw = await git(root, ['ls-files', '-u', '-z', '--', path]);
  const stages = new Map<string, { mode: string; oid: string }>();
  for (const record of raw.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab < 0 || record.slice(tab + 1) !== path) continue;
    const [mode, oid, stage] = record.slice(0, tab).split(' ');
    stages.set(stage, { mode, oid });
  }
  if (!stages.size) throw new Error('This file is no longer conflicted.');
  return { stages, token: raw };
}

export async function conflictVersions(root: string, path: string): Promise<ConflictVersions> {
  const { stages, token } = await conflictStages(root, path);
  function preview(stage: string) {
    const file = stages.get(stage);
    if (!file) return null;
    return file.mode === '160000' ? { notice: 'Submodule commit ' + file.oid } : blobPreview(root, file.oid);
  }
  const [current, incoming] = await Promise.all([preview('2'), preview('3')]);
  return { token, current, incoming };
}

export function resolveConflict(root: string, path: string, choice: ConflictChoice, token: string) {
  return withRepositoryWrite(root, async () => {
    const { stages, token: actual } = await conflictStages(root, path);
    if (actual !== token) throw new Error('The conflict changed. Review the file again.');
    const gitlink = [...stages.values()].some(entry => entry.mode === '160000');
    if (choice === 'edited') {
      const item = await lstat(join(root, path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (item?.isDirectory() && !gitlink) throw new Error('The conflicted file has been replaced with a directory. Review it in the editor before staging.');
      await git(root, ['add', '-A', '--', path]);
      return;
    }
    const stage = choice === 'current' ? '2' : '3';
    const file = stages.get(stage);
    if (!file) {
      await git(root, ['rm', '-f', ...(gitlink ? ['--cached'] : []), '--', path]);
      return;
    }
    if (file.mode !== '160000') await git(root, ['checkout', '--no-recurse-submodules', choice === 'current' ? '--ours' : '--theirs', '--', path]);
    await git(root, ['update-index', '--add', '--cacheinfo', file.mode, file.oid, path]);
  });
}
