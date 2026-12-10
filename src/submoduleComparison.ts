import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { amendBase, changePaths, diffArguments, diffPreview, firstParent, git, parseNameStatus, status, withRepositoryWrite } from './git';
import { isInside, openableSubmodule, submoduleNames } from './submodules';
import type { Change, ComparisonSelection, DiffOptions, DiffPreview, SubmoduleCommit, SubmoduleComparison, SubmoduleRange } from './types';

function validate(range: SubmoduleRange, depth = 0) {
  if (depth > 16) throw new Error('Submodule nesting is too deep.');
  if (range.parent) validate(range.parent, depth + 1);
  changePaths({ path: range.path, oldPath: range.oldPath, status: 'M', group: 'commit' });
  for (const oid of [range.before, range.after, range.beforeRevision, range.afterRevision]) {
    if (oid !== undefined && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)) throw new Error('Invalid submodule commit.');
  }
}

async function entry(root: string, name: string, revision?: string) {
  const raw = await git(root, revision ? ['ls-tree', '-z', revision, '--', name] : ['ls-files', '--stage', '-z', '--', name]);
  for (const row of raw.split('\0')) {
    const tab = row.indexOf('\t');
    if (tab < 0 || row.slice(tab + 1) !== name) continue;
    const [mode, second, third] = row.slice(0, tab).split(' ');
    if (!revision && third !== '0') continue;
    return { mode, oid: revision ? third : second };
  }
}

/** Resolve gitlinks from their actual parent trees/index, never from branch names. */
export async function submoduleRange(root: string, change: Change, hash?: string, base?: string): Promise<SubmoduleRange | undefined> {
  if (change.group === 'conflict' || change.untrackedDirectory || change.status === '??') return undefined;
  const names = changePaths(change);
  const old = names[0];
  let beforeRevision: string | undefined, afterRevision: string | undefined;
  if (change.group === 'commit') {
    if (!hash) throw new Error('Select a commit.');
    beforeRevision = base ?? await firstParent(root, hash); afterRevision = hash;
  } else if (change.group === 'staged') {
    beforeRevision = hash ? await amendBase(root, hash) : (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim() || undefined;
  }
  const before = change.group === 'unstaged' ? await entry(root, old)
    : beforeRevision ? await entry(root, old, beforeRevision) : undefined;
  let after = change.group === 'commit' ? await entry(root, change.path, afterRevision)
    : change.group === 'staged' ? await entry(root, change.path) : before;
  if (before?.mode !== '160000' && after?.mode !== '160000') return undefined;
  if (change.group === 'unstaged' && change.status !== 'D') {
    // Reading HEAD must not fall back to the superproject for a missing checkout.
    const child = await openableSubmodule(root, change.path).catch(() => undefined);
    if (child) after = { mode: '160000', oid: (await git(child, ['rev-parse', '--verify', 'HEAD'])).trim() };
  }
  if (change.group === 'unstaged' && change.status === 'D') after = undefined;
  return { path: change.path, ...(change.oldPath ? { oldPath: change.oldPath } : {}),
    before: before?.mode === '160000' ? before.oid : undefined, after: after?.mode === '160000' ? after.oid : undefined,
    beforeRevision, afterRevision, working: change.group === 'unstaged' };
}

/** Also read retained module metadata after deinitialization, removal or rename. */
type ModuleRepository = { child?: string; run: (args: string[], maxBuffer?: number) => Promise<string> };
async function repository(root: string, range: SubmoduleRange): Promise<ModuleRepository | undefined> {
  validate(range);
  if (range.parent) {
    const parent = await repository(root, range.parent);
    if (!parent) return undefined;
    return parent.child ? repository(parent.child, { ...range, parent: undefined })
      : metadataRepository(root, range, parent.run, new Map());
  }
  for (const name of [range.path, range.oldPath].filter((name): name is string => !!name)) {
    const child = await openableSubmodule(root, name).catch(() => undefined);
    if (child) return { child, run: (args: string[], maxBuffer?: number) => git(child, args, maxBuffer) };
  }
  const registered = await submoduleNames(root).catch(() => new Map<string, string>());
  return metadataRepository(root, range, (args, maxBuffer) => git(root, args, maxBuffer), registered);
}

async function metadataRepository(root: string, range: SubmoduleRange, parent: ModuleRepository['run'], registered: Map<string, string>): Promise<ModuleRepository | undefined> {
  const names = new Set<string>();
  for (const name of [range.path, range.oldPath]) if (name && registered.has(name)) names.add(registered.get(name)!);
  for (const revision of [range.afterRevision, range.beforeRevision, 'HEAD'].filter(Boolean)) {
    const config = await parent(['config', '--no-includes', '--blob', revision + ':.gitmodules', '--null', '--list']).catch(() => '');
    for (const record of config.split('\0')) {
      const split = record.indexOf('\n'), key = /^submodule\.(.+)\.path$/s.exec(record.slice(0, split));
      if (key && [range.path, range.oldPath].includes(record.slice(split + 1))) names.add(key[1]);
    }
  }
  const storage = await realpath(path.resolve(root, (await parent(['rev-parse', '--git-path', 'modules'])).trimEnd())).catch(() => undefined);
  if (!storage) return undefined;
  for (const name of names) {
    if (path.isAbsolute(name) || name.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) continue;
    const gitDir = await realpath(path.join(storage, name)).catch(() => undefined);
    if (!gitDir || !isInside(storage, gitDir)) continue;
    const run = (args: string[], maxBuffer?: number) => git(root, ['--git-dir', gitDir, ...args], maxBuffer);
    if ((await run(['rev-parse', '--absolute-git-dir']).catch(() => '')).trimEnd() === gitDir) return { child: undefined, run };
  }
}

const format = '%H%x00%s%x00%an%x00%aI%x00%D';
function commit(fields: string[]): SubmoduleCommit {
  const [hash, subject, author, date, refs] = fields;
  return { hash, subject, author, date, refs };
}
const emptyTree = (oid: string) => createHash(oid.length === 64 ? 'sha256' : 'sha1').update('tree 0\0').digest('hex');

export function submoduleSelection(range: SubmoduleRange): ComparisonSelection {
  validate(range);
  if (range.working && range.before === range.after) return { revisions: [], local: true };
  const oid = range.before ?? range.after;
  if (!oid) throw new Error('Select a submodule commit.');
  return { revisions: [range.before ?? emptyTree(oid), range.after ?? emptyTree(oid)], focus: range.after ?? range.before };
}

export async function compareSubmodule(root: string, range: SubmoduleRange): Promise<SubmoduleComparison> {
  const repo = await repository(root, range);
  const result: SubmoduleComparison = { range, initialized: !!repo?.child, added: 0, removed: 0, commits: [], hasMore: false, files: [], workingChanges: [] };
  if (!repo) return { ...result, notice: 'Initialize this submodule to inspect its commits and changed files.' };
  const { run } = repo;
  const oids = [...new Set([range.before, range.after].filter((oid): oid is string => !!oid))];
  const missing = (await Promise.all(oids.map(async oid => await run(['cat-file', '-e', oid + '^{commit}']).then(() => undefined, () => oid))))
    .filter((oid): oid is string => !!oid);
  const show = async (oid: string) => commit((await run(['show', '-s', '--no-notes', '--no-show-signature', '--decorate=short', '--format=format:' + format, oid, '--'])).split('\0'));
  [result.before, result.after] = await Promise.all([range.before && !missing.includes(range.before) ? show(range.before) : undefined,
    range.after && !missing.includes(range.after) ? show(range.after) : undefined]);
  if (missing.length) return { ...result, missing, notice: 'Some recorded commits are not available locally. Fetch the submodule to load this comparison.' };
  let revisions: string[];
  if (range.before && range.after) {
    const counts = (await run(['rev-list', '--left-right', '--count', range.before + '...' + range.after, '--'])).trim().split(/\s+/).map(Number);
    [result.removed, result.added] = counts;
    const ancestor = (await run(['merge-base', range.before, range.after]).catch(() => '')).trim();
    if (ancestor) result.ancestor = await show(ancestor);
    result.relationship = !result.removed && !result.added ? 'same' : !result.removed ? 'ahead' : !result.added ? 'behind' : ancestor ? 'diverged' : 'unrelated';
    revisions = ['--left-right', range.before + '...' + range.after];
  } else {
    result.relationship = range.after ? 'added' : 'removed';
    const oid = range.after ?? range.before;
    if (!oid) return result;
    const count = Number((await run(['rev-list', '--count', oid, '--'])).trim());
    if (range.after) result.added = count; else result.removed = count;
    revisions = [oid];
  }
  const raw = await run(['log', '--topo-order', '-n', '101', '--no-notes', '--no-show-signature', '--decorate=short',
    '--format=format:%m%x00' + format + '%x00', ...revisions, '--']);
  const fields = raw.split('\0');
  for (let i = 0; i + 5 < fields.length; i += 6) {
    result.commits.push({ ...commit(fields.slice(i + 1, i + 6)), side: range.before && range.after ? fields[i].trim() === '<' ? 'removed' : 'added' : range.after ? 'added' : 'removed' });
  }
  result.hasMore = result.commits.length > 100;
  result.commits = result.commits.slice(0, 100);
  const oid = range.before ?? range.after!;
  result.files = parseNameStatus(await run(['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M',
    range.before ?? emptyTree(oid), range.after ?? emptyTree(oid), '--']), 'commit');
  if (repo.child && range.working) result.workingChanges = await status(repo.child);
  if (repo.child && range.conflict && range.before && range.after) {
    const head = (await run(['rev-parse', '--verify', 'HEAD'])).trim();
    if (head !== range.before && head !== range.after && await run(['merge-base', '--is-ancestor', range.before, head]).then(() => true, () => false) &&
        await run(['merge-base', '--is-ancestor', range.after, head]).then(() => true, () => false)) result.resolution = await show(head);
  }
  return result;
}

export async function submoduleFileDiff(root: string, range: SubmoduleRange, change: Change, options?: DiffOptions): Promise<DiffPreview> {
  changePaths(change);
  const repo = await repository(root, range);
  if (!repo) throw new Error('Initialize this submodule before viewing its files.');
  if (change.group !== 'commit') {
    if (!range.working || !repo.child) throw new Error('This comparison has no working tree.');
    const preview = await diffPreview(repo.child, change, undefined, undefined, undefined, options);
    return preview.kind === 'submodule' ? { ...preview, range: { ...preview.range, parent: range } } : preview;
  }
  const oid = range.before ?? range.after;
  if (!oid) throw new Error('Select a submodule commit.');
  const before = range.before ?? emptyTree(oid), after = range.after ?? emptyTree(oid);
  if (repo.child) {
    const preview = await diffPreview(repo.child, change, after, undefined, before, options);
    return preview.kind === 'submodule' ? { ...preview, range: { ...preview.range, parent: range } } : preview;
  }
  return { kind: 'text', patch: await repo.run(['diff', '-p', ...diffArguments(options), before, after, '--', ...changePaths(change)], 512 * 1024) };
}

export async function fetchSubmoduleComparison(root: string, range: SubmoduleRange) {
  const repo = await repository(root, range);
  if (!repo?.child) throw new Error('Initialize this submodule before fetching.');
  await withRepositoryWrite(repo.child, () => git(repo.child!, ['fetch', '--all'], undefined, 120_000));
}

export async function comparisonWorktree(root: string, range: SubmoduleRange) {
  const repo = await repository(root, range);
  if (!repo?.child) throw new Error('Initialize this submodule before opening it.');
  return repo.child;
}
