import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { git, withRepositoryWrite } from './git';
import { blobPreview } from './commitInspector';
import type { ConflictChoice, ConflictVersions, RebaseAction, RebaseResult, RebaseState } from './types';

async function metadata(dir: string, name: string) {
  try { return (await readFile(join(dir, name), 'utf8')).trimEnd(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
}

export async function rebaseState(root: string): Promise<RebaseState | null> {
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const names = await readdir(dir);
  const merge = names.includes('rebase-merge');
  if (!merge && !names.includes('rebase-apply')) return null;
  const state = join(dir, merge ? 'rebase-merge' : 'rebase-apply');
  if (!merge && !(await readdir(state)).includes('rebasing')) return null; // git am shares this directory.
  const [head, onto, orig, commit, step, total] = await Promise.all(
    ['head-name', 'onto', 'orig-head', merge ? 'stopped-sha' : 'original-commit', merge ? 'msgnum' : 'next',
      merge ? 'end' : 'last'].map(name => metadata(state, name)));
  return { branch: head.replace(/^refs\/heads\//, ''), onto, commit, step, total,
    token: JSON.stringify([head, orig, onto, commit, step]) };
}

const unmerged = (root: string) => git(root, ['ls-files', '-u', '-z']);
async function runRebase(root: string, args: string[]): Promise<RebaseResult> {
  try {
    await git(root, ['-c', 'core.editor=true', '-c', 'rebase.updateRefs=false', 'rebase', ...args], undefined, 0);
  } catch (error) {
    if (args[0] === '--abort' || !await rebaseState(root) || !await unmerged(root)) throw error;
    return { paused: true, conflicts: true };
  }
  return { paused: !!await rebaseState(root), conflicts: !!await unmerged(root) };
}

export function startRebase(root: string, branch: string, head: string, target: string, ref: string | undefined, autoStash: boolean) {
  return withRepositoryWrite(root, async () => {
    const [current, tip] = await Promise.all([
      git(root, ['symbolic-ref', '-q', 'HEAD']), git(root, ['rev-parse', '--verify', 'HEAD']),
    ]);
    if (current.trimEnd() !== 'refs/heads/' + branch || tip.trim() !== head) throw new Error('The checked-out branch changed. Select the rebase target again.');
    if (target === head) throw new Error('Select a different commit to rebase onto.');
    if (ref && (await git(root, ['show-ref', '--verify', '--hash', ref])).trim() !== target) throw new Error('The target branch moved. Select it again.');
    const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
    const operations = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer'];
    if ((await readdir(dir)).some(name => operations.includes(name))) throw new Error('Finish the current Git operation before starting a rebase.');
    return runRebase(root, [autoStash ? '--autostash' : '--no-autostash', '--no-fork-point', '--', target]);
  });
}

export function resumeRebase(root: string, action: RebaseAction, token: string) {
  return withRepositoryWrite(root, async () => {
    if ((await rebaseState(root))?.token !== token) throw new Error('The rebase step changed. Review Local Changes and try again.');
    if (action === 'continue' && await unmerged(root)) throw new Error('Resolve each conflicted file before continuing.');
    return runRebase(root, ['--' + action]);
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
    if (choice === 'edited') {
      await git(root, ['add', '-A', '--', path]);
      return;
    }
    const stage = choice === 'current' ? '2' : '3';
    const file = stages.get(stage);
    if (!file) {
      const gitlink = [...stages.values()].some(entry => entry.mode === '160000');
      await git(root, ['rm', '-f', ...(gitlink ? ['--cached'] : []), '--', path]);
      return;
    }
    if (file.mode !== '160000') await git(root, ['checkout', '--no-recurse-submodules', choice === 'current' ? '--ours' : '--theirs', '--', path]);
    await git(root, ['update-index', '--add', '--cacheinfo', file.mode, file.oid, path]);
  });
}
