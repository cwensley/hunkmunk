import { lstat, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { git, withRepositoryWrite } from './git';
import { verifyTarget } from './branchTarget';
import { blobPreview } from './commitInspector';
import { modifiedMergeSubmodules, modifiedSubmodules, synchronizeMergedSubmodules } from './submodules';
import { hasConflictMarkers } from './mergeText';
import type { CherryPickResult, ConflictChoice, ConflictVersions, RebaseAction, IntegrationResult, IntegrationState } from './types';

async function metadata(dir: string, name: string) {
  try { return (await readFile(join(dir, name), 'utf8')).trimEnd(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
}

export async function integrationState(root: string): Promise<IntegrationState | null> {
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const names = await readdir(dir);
  const merge = names.includes('rebase-merge');
  if (!merge && !names.includes('rebase-apply')) {
    if (!names.includes('MERGE_HEAD')) return cherryPickState(root, dir, names);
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

async function cherryPickState(root: string, dir: string, names: string[]): Promise<IntegrationState | null> {
  const [picked, todo] = await Promise.all([
    names.includes('CHERRY_PICK_HEAD') ? metadata(dir, 'CHERRY_PICK_HEAD') : '',
    names.includes('sequencer') ? metadata(join(dir, 'sequencer'), 'todo') : '']);
  // The sequencer is shared with revert, whose lines start with "revert".
  const picks = todoCommits(todo);
  if (!picked && !picks.length) return null;
  const [branch, head] = await Promise.all([git(root, ['branch', '--show-current']), git(root, ['rev-parse', '--verify', 'HEAD'])]);
  const commit = picked || (await git(root, ['rev-parse', '--verify', '--quiet', picks[0] + '^{commit}']).catch(() => picks[0])).trim();
  return { kind: 'cherry-pick', branch: branch.trimEnd() || 'detached HEAD', commit, remaining: Math.max(0, picks.length - 1),
    token: JSON.stringify(['cherry-pick', branch, head, picked, todo]) };
}

function todoCommits(todo: string) {
  return todo.split(/\r?\n/).flatMap(line => /^(?:p|pick)\s+([0-9a-f]+)/.exec(line)?.[1] ?? []);
}

export async function rebaseState(root: string) {
  const state = await integrationState(root);
  return state?.kind === 'rebase' ? state : null;
}

const unmerged = (root: string) => git(root, ['ls-files', '-u', '-z']);
type Integration = IntegrationState['kind'];
async function runIntegration(root: string, kind: Integration, args: string[]): Promise<IntegrationResult> {
  const options = kind === 'rebase' ? ['-c', 'rebase.updateRefs=false'] : ['-c', 'submodule.recurse=false'];
  try {
    await git(root, ['-c', 'core.editor=true', ...options, kind, ...args], undefined, 0);
  } catch (error) {
    if (args[0] === '--abort' || (await integrationState(root))?.kind !== kind || !await unmerged(root)) throw error;
    return { paused: true, conflicts: true };
  }
  return { paused: (await integrationState(root))?.kind === kind, conflicts: !!await unmerged(root) };
}

export function startRebase(root: string, branch: string, head: string, target: string, ref: string | undefined, autoStash: boolean) {
  return withRepositoryWrite(root, async () => {
    if (target === head) throw new Error('Select a different commit.');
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
    if (target === head) throw new Error('Select a different commit.');
    await verifyTarget(root, branch, head, target, ref);
    const preserved = await modifiedSubmodules(root);
    const source = ref?.replace(/^refs\/(heads|remotes)\//, '') ?? target.slice(0, 10);
    return runAndSynchronize(root, 'merge', ['--ff', '--commit', '--no-squash', '--no-edit', '--no-overwrite-ignore',
      autoStash ? '--autostash' : '--no-autostash', '-m', `Merge ${source} into ${branch}`, '--', target], preserved);
  });
}

export function resumeMerge(root: string, action: 'continue' | 'abort', token: string) {
  return withRepositoryWrite(root, async () => {
    const state = await integrationState(root);
    if (state?.kind !== 'merge' || state.token !== token) throw new Error('The merge changed. Review Local Changes and try again.');
    if (action === 'continue' && await unmerged(root)) throw new Error('Resolve each conflicted file before completing the merge.');
    const { dir, preserved, conflicts } = await pausedSubmodules(root, state.token);
    if (action === 'continue') await recordResolvedConflicts(dir, conflicts);
    return runAndSynchronize(root, 'merge', ['--' + action], preserved);
  });
}

/** Commits are applied in the order given, so pass them oldest first. */
export function startCherryPick(root: string, branch: string, head: string, commits: string[], noCommit: boolean) {
  return withRepositoryWrite(root, async (): Promise<CherryPickResult> => {
    if (!commits.length) throw new Error('Select the commits to cherry-pick.');
    await verifyTarget(root, branch, head, head);
    if ((await git(root, ['rev-list', '--no-walk=unsorted', '--min-parents=2', ...commits])).trim()) {
      throw new Error('Merge commits cannot be cherry-picked. Select only regular commits.');
    }
    const preserved = await modifiedSubmodules(root);
    if (!noCommit) return { ...await runAndSynchronize(root, 'cherry-pick', commits, preserved), noCommit };
    return { ...await cherryPickWithoutCommit(root, commits, preserved), noCommit };
  });
}

// Git cannot reliably continue a multi-commit --no-commit pick once resolved
// changes overlap the next commit, so stop at the first conflict instead.
async function cherryPickWithoutCommit(root: string, commits: string[], preserved: Set<string>) {
  try {
    await git(root, ['-c', 'submodule.recurse=false', 'cherry-pick', '--no-commit', ...commits], undefined, 0);
  } catch (error) {
    const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
    const pending = todoCommits(await metadata(join(dir, 'sequencer'), 'todo'))
      .map(short => commits.find(hash => hash.startsWith(short)) ?? short);
    await git(root, ['cherry-pick', '--quit']).catch(() => {});
    const remaining = pending.length ? pending : [commits[0]];
    if (!await unmerged(root)) {
      if (remaining.length === commits.length) throw error;
      throw new Error(`${(error as Error).message}\n\nNot applied: ${remaining.map(hash => hash.slice(0, 10)).join(', ')}`);
    }
    await synchronizeSubmodules(root, 'cherry-pick', true, preserved);
    return { paused: false, conflicts: true, stopped: remaining[0], unapplied: remaining.slice(1) };
  }
  await synchronizeSubmodules(root, 'cherry-pick', false, preserved);
  return { paused: false, conflicts: false };
}

export function resumeCherryPick(root: string, action: RebaseAction, token: string) {
  return withRepositoryWrite(root, async () => {
    const state = await integrationState(root);
    if (state?.kind !== 'cherry-pick' || state.token !== token) throw new Error('The cherry-pick changed. Review Local Changes and try again.');
    if (action === 'continue' && await unmerged(root)) throw new Error('Resolve each conflicted file before continuing.');
    return runAndSynchronize(root, 'cherry-pick', ['--' + action], (await pausedSubmodules(root, state.token)).preserved);
  });
}

/** Submodules to leave alone when a paused merge or cherry-pick resumes. */
async function pausedSubmodules(root: string, token: string) {
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const saved = await metadata(dir, 'hunkmunk-merge-submodules.json');
  let preserved = await modifiedMergeSubmodules(root);
  let conflicts: string[] = [];
  if (saved) {
    const snapshot = JSON.parse(saved) as { token?: string; paths?: string[]; conflicts?: string[] };
    if (snapshot.token === token && Array.isArray(snapshot.paths) && snapshot.paths.every(path => typeof path === 'string')) {
      preserved = new Set([...snapshot.paths, ...preserved]);
      if (Array.isArray(snapshot.conflicts) && snapshot.conflicts.every(path => typeof path === 'string')) conflicts = snapshot.conflicts;
    }
  }
  return { dir, preserved, conflicts };
}

async function recordResolvedConflicts(dir: string, paths: string[]) {
  if (!paths.length) return;
  const message = await metadata(dir, 'MERGE_MSG');
  // Quote unusual names so a filename cannot introduce extra message lines.
  const section = 'Conflicts resolved:\n' + paths.map(path => '- ' + (/[\r\n\t]/.test(path) ? JSON.stringify(path) : path)).join('\n');
  if (message.includes(section)) return; // A failed commit can be retried.
  const newline = message.indexOf('\n');
  const subject = newline < 0 ? message : message.slice(0, newline);
  const rest = newline < 0 ? '' : message.slice(newline).trimStart();
  await writeFile(join(dir, 'MERGE_MSG'), subject + '\n\n' + section + (rest ? '\n\n' + rest : '') + '\n');
}

async function runAndSynchronize(root: string, kind: 'merge' | 'cherry-pick', args: string[], preserved: Set<string>) {
  const result = await runIntegration(root, kind, args);
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const snapshot = join(dir, 'hunkmunk-merge-submodules.json');
  if (result.paused) {
    // Keep the pre-operation exclusions across reloads and completion/abort.
    const conflicts = (await git(root, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean);
    await writeFile(snapshot, JSON.stringify({ token: (await integrationState(root))?.token, paths: [...preserved], conflicts }));
  }
  try {
    await synchronizeSubmodules(root, kind, result.paused, preserved);
  } finally {
    if (!result.paused) await rm(snapshot, { force: true });
  }
  return result;
}

async function synchronizeSubmodules(root: string, kind: 'merge' | 'cherry-pick', paused: boolean, preserved: Set<string>) {
  try {
    await synchronizeMergedSubmodules(root, preserved);
  } catch (error) {
    throw new Error(`The ${kind} ${paused ? 'is paused for resolution' : 'finished'}, but submodules could not be fully synchronized.\n${error}`);
  }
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
  const submodule = [...stages.values()].some(entry => entry.mode === '160000');
  // Symlink and binary conflicts keep the whole-file resolution controls.
  const editable = !submodule && (!current || 'text' in current) && (!incoming || 'text' in incoming) &&
    [...stages.values()].every(entry => entry.mode === '100644' || entry.mode === '100755');
  const working = editable ? await workingMergeFile(root, path) : undefined;
  let comparison: ConflictVersions['comparison'];
  if (submodule && [...stages.values()].every(entry => entry.mode === '160000')) {
    const [head, state] = await Promise.all([git(root, ['rev-parse', '--verify', 'HEAD']), integrationState(root)]);
    comparison = { path, before: stages.get('2')?.oid, after: stages.get('3')?.oid, conflict: true,
      beforeRevision: head.trim(), afterRevision: state?.kind === 'merge' ? state.targets[0] : state?.commit };
  }
  return { token, current, incoming, ...(submodule ? { submodule: true } : {}), ...(comparison ? { comparison } : {}), ...(working ? { working } : {}) };
}

async function workingMergeFile(root: string, path: string) {
  const file = join(root, path);
  const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!stat?.isFile() || stat.size > 512 * 1024) return undefined;
  const inside = relative(await realpath(root), await realpath(file));
  if (inside === '..' || inside.startsWith('../') || inside.startsWith('..\\') || isAbsolute(inside)) return undefined;
  const bytes = await readFile(file);
  if (bytes.length > 512 * 1024) return undefined;
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(bytes)) return undefined;
  return { text, token: createHash('sha256').update(bytes).digest('hex') };
}

export function saveConflictResolution(root: string, path: string, token: string, workingToken: string, text: string) {
  return withRepositoryWrite(root, async () => {
    const { stages, token: actual } = await conflictStages(root, path);
    if (actual !== token) throw new Error('The conflict changed. Reload the file before saving.');
    if ([...stages.values()].some(entry => entry.mode !== '100644' && entry.mode !== '100755')) {
      throw new Error('Use whole-file resolution for this conflict.');
    }
    const working = await workingMergeFile(root, path);
    if (!working || working.token !== workingToken) throw new Error('The file changed on disk. Reload it before saving your resolution.');
    if (Buffer.byteLength(text) > 512 * 1024 || text.includes('\0') || hasConflictMarkers(text)) {
      throw new Error('Resolve every conflict marker before saving (text files up to 512 KiB).');
    }
    await writeFile(join(root, path), text);
    await git(root, ['add', '--', path]);
    await synchronizeResolvedConfiguration(root, path);
  });
}

async function synchronizeResolvedConfiguration(root: string, path: string) {
  if (path !== '.gitmodules') return;
  const dir = (await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  const saved = await metadata(dir, 'hunkmunk-merge-submodules.json');
  if (!saved) return;
  const snapshot = JSON.parse(saved) as { token: string; paths: string[] };
  if (snapshot.token === (await integrationState(root))?.token) {
    await synchronizeMergedSubmodules(root, new Set(snapshot.paths));
  }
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
      await synchronizeResolvedConfiguration(root, path);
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
    await synchronizeResolvedConfiguration(root, path);
    if (file.mode === '160000') {
      // Accepting a recorded gitlink should also show that commit in its
      // checkout. Internal edits remain protected by Git's normal checkout checks.
      await synchronizeMergedSubmodules(root, new Set(), path);
    }
  });
}
