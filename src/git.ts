import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { logGitCommand } from './operationLog';
import type { Change, Commit, DiffOptions, DiffPreview, ImageVersion, HistoryOrder, HistoryPage } from './types';

const diffLimit = 512 * 1024;
const diffTooLarge = 'Diff exceeds the preview limit (512 KiB).';
export function diffArguments(options?: DiffOptions) {
  const context = options?.wholeFile ? 2147483647 : options?.contextLines ?? 3;
  if (!Number.isInteger(context) || context < 0 || context > 2147483647) throw new Error('Invalid diff context line count.');
  return ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', '--unified=' + context,
    ...(options?.ignoreWhitespace ? ['--ignore-all-space'] : [])];
}
const queues = new Map<string, Promise<unknown>>();

// A submodule can be deinitialized while its tab is open. Stop discovery at
// its parent directory so a command cannot fall back to the parent repository.
export function gitEnvironment(root: string) {
  const ceilings = [process.env.GIT_CEILING_DIRECTORIES, path.dirname(root)].filter(Boolean);
  return { ...process.env, GIT_CEILING_DIRECTORIES: ceilings.join(path.delimiter), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
}

export function git(root: string, args: string[], maxBuffer = 16 * 1024 * 1024, timeout = 30_000, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['--literal-pathspecs', '-c', 'color.ui=false', ...args], {
      cwd: root, encoding: 'utf8', maxBuffer, timeout, windowsHide: true,
      env: gitEnvironment(root)
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && maxBuffer === diffLimit) {
        return resolve(diffTooLarge);
      }
      reject(new Error(stderr.trim() || stdout.trim() || error.message));
    });
    logGitCommand(args, child);
    if (input !== undefined) {
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => { if (error.code !== 'EPIPE') reject(error); });
      child.stdin?.end(input);
    }
  });
}

export async function branchNameError(root: string, branch: string): Promise<string | undefined> {
  if (!branch) return 'Enter a branch name.';
  const literal = await git(root, ['check-ref-format', '--branch', branch]).catch(() => '');
  if (literal.trimEnd() !== branch) return 'Enter a valid Git branch name.';
}

// Walk only commit IDs until the target is reached. The graph can then load
// a bounded window in its normal all-branches order, even for a very old tip.
async function historyOffset(root: string, target: string, limit: number, orderFlag: string, revisions: string, all: boolean): Promise<number> {
  const scan = spawn('git', ['rev-list', ...(all ? ['--all'] : []), '--stdin', orderFlag, '--'], {
    cwd: root, env: gitEnvironment(root), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 30_000
  });
  scan.stdin.on('error', () => {}); // The scan may stop as soon as it finds the target.
  scan.stdin.end(revisions);
  let errorText = '';
  scan.stderr.setEncoding('utf8').on('data', text => { errorText += text; });
  const finished = new Promise<Error | null>(resolve => {
    scan.once('error', resolve);
    scan.once('close', code => resolve(code === 0 ? null : new Error(errorText.trim() || 'Git history scan stopped.')));
  });
  const lines = createInterface({ input: scan.stdout, crlfDelay: Infinity });
  let index = 0;
  try {
    for await (const hash of lines) {
      if (hash === target) return Math.max(0, index - Math.min(20, limit - 1));
      index++;
    }
    throw await finished ?? new Error(all ? 'This commit is no longer in history. Refresh and try again.' : 'This commit is outside the selected history scope.');
  } finally {
    lines.close();
    scan.kill();
  }
}

// Only the newest stash is a ref. Supply the remaining reflog entries as
// additional tips so Git orders and deduplicates them in the same history walk.
export async function stashHistory(root: string) {
  const output = await git(root, ['stash', 'list', '--no-patch', '--no-notes', '--no-show-signature', '--no-color', '--format=%H %P']);
  const tips = new Set<string>();
  const snapshots = new Set<string>();
  for (const line of output.trim().split('\n')) {
    if (!line) continue;
    const [tip, , ...savedParents] = line.trimEnd().split(' ');
    tips.add(tip);
    for (const parent of savedParents) snapshots.add(parent);
  }
  return { tips, snapshots, revisions: Array.from(tips, tip => tip + '\n').join('') };
}

export async function lastCommitMessage(root: string): Promise<{ head: string; message: string }> {
  const text = await git(root, ['log', '-1', '--no-show-signature', '--no-notes', '--format=format:%H%x00%B', 'HEAD', '--']);
  const separator = text.indexOf('\0');
  return { head: text.slice(0, separator), message: text.slice(separator + 1) };
}

export async function historyScopeTips(root: string, refs: string[]) {
  if (refs.length > 1000 || refs.some(ref => typeof ref !== 'string')) throw new Error('Select up to 1,000 branches for the history scope.');
  if (!refs.length) return [];
  const rows = await git(root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(objecttype)', 'refs/heads/', 'refs/remotes/']);
  const tips = new Map(rows.split('\n').filter(Boolean).flatMap(row => {
    const [name, oid, type] = row.split('\0');
    return type === 'commit' ? [[name, oid] as const] : [];
  }));
  if (refs.includes('HEAD')) {
    const head = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
    if (head) tips.set('HEAD', head);
  }
  return [...new Set(refs.map(ref => {
    const tip = tips.get(ref);
    if (!tip) throw new Error('A branch in this history scope is unavailable. Choose All history or select the branches again.');
    return tip;
  }))];
}

export async function historyContains(root: string, target: string, scope: string[]) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(target)) throw new Error('Invalid commit hash.');
  const tips = await historyScopeTips(root, scope);
  if (tips.includes(target)) return true;
  if (!tips.length) return false;
  // One ancestry walk avoids launching a Git process for every selected branch.
  const count = await git(root, ['rev-list', '--ancestry-path', '--count', '--stdin', '--'], undefined, undefined,
    tips.join('\n') + '\n^' + target + '\n');
  return Number(count.trim()) > 0;
}

export async function history(root: string, limit: number, target?: string, skip = 0, order: HistoryOrder = 'date', scope?: string[]): Promise<HistoryPage> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid history limit.');
  if (!Number.isSafeInteger(skip) || skip < 0) throw new Error('Invalid history offset.');
  const orderFlag = order === 'topological' ? '--topo-order' : '--date-order';
  const stashes = await stashHistory(root);
  const tips = scope === undefined ? undefined : await historyScopeTips(root, scope);
  if (tips && !tips.length) {
    if (target) throw new Error('This commit is outside the selected history scope.');
    return { offset: 0, commits: [], hasMore: false };
  }
  const revisions = tips ? tips.join('\n') + '\n' : stashes.revisions;
  const offset = target ? await historyOffset(root, target, limit, orderFlag, revisions, !tips) : skip;
  // Branch and tag labels come from the same ref snapshot as the sidebar.
  const commits = await logRows(root, ['--skip=' + offset, ...(tips ? [] : ['--all']), '--stdin', orderFlag, '--decorate=short',
    '--decorate-refs-exclude=HEAD', '--decorate-refs-exclude=refs/stash', '--decorate-refs-exclude=refs/heads/*',
    '--decorate-refs-exclude=refs/remotes/*', '--decorate-refs-exclude=refs/tags/*'], limit + 1, true, revisions);
  const hasMore = commits.length > limit;
  if (hasMore) commits.pop();
  for (const commit of commits) {
    if (stashes.tips.has(commit.hash)) commit.historyKind = 'stash';
    else if (stashes.snapshots.has(commit.hash)) commit.historyKind = 'stashSnapshot';
  }
  return { offset, commits, hasMore };
}

// A small HEAD-only walk can paint real graph rows without peeling every tag.
// The all-ref query remains authoritative for graph order and decorations.
export function recentHistory(root: string): Promise<Commit[]> {
  return logRows(root, ['HEAD', '--first-parent', '--no-decorate'], 40, false);
}

async function logRows(root: string, revisions: string[], limit: number, decorations = true, input?: string): Promise<Commit[]> {
  const output = await git(root, ['log', ...revisions, '-z',
    '--no-show-signature', '--no-notes', '--format=%H%x00%P%x00' + (decorations ? '%D' : '') + '%x00%an%x00%cI%x00%s', '-n', String(limit), '--'], undefined, undefined, input);
  const fields = output.split('\0');
  const commits: Commit[] = [];
  for (let i = 0; i + 5 < fields.length; i += 6) {
    const [hash, parentList, refs, author, date, subject] = fields.slice(i, i + 6);
    commits.push({ hash, parents: parentList.split(' ').filter(Boolean), refs, author, date, subject });
  }
  return commits;
}

const conflicts = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
export async function status(root: string): Promise<Change[]> {
  const output = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--renames']);
  const records = output.split('\0');
  const changes: Change[] = [];
  for (let i = 0; i < records.length - 1; i++) {
    const item = records[i];
    const xy = item.slice(0, 2);
    const file = item.slice(3);
    if (xy === '??' || conflicts.has(xy)) {
      // Even with --untracked-files=all Git lists embedded worktrees as "path/".
      const directory = xy === '??' && file.endsWith('/');
      changes.push({ path: directory ? file.slice(0, -1) : file, status: xy, group: xy === '??' ? 'unstaged' : 'conflict',
        ...(directory ? { untrackedDirectory: true } : {}) });
      continue;
    }
    const source = /[RC]/.test(xy) ? records[++i] : undefined;
    for (const [side, group] of [[xy[0], 'staged'], [xy[1], 'unstaged']] as const) {
      if (side !== ' ') changes.push({
        path: file, status: side, group, ...(/[RC]/.test(side) ? { oldPath: source } : {})
      });
    }
  }
  return changes;
}

export async function firstParent(root: string, hash: string): Promise<string | undefined> {
  if (!/^(?:[\da-f]{40}|[\da-f]{64})$/.test(hash)) throw new Error('Invalid commit hash.');
  const lineage = (await git(root, ['rev-list', '--parents', '-n', '1', hash, '--'])).trim().split(' ');
  return lineage[1];
}

async function comparison(root: string, hash: string, base?: string): Promise<string[]> {
  if (base) return [base, hash];
  return [await firstParent(root, hash) ?? '--root', hash];
}

export async function amendBase(root: string, head: string): Promise<string> {
  // Git recognizes the empty tree even when it is absent from the object database.
  return await firstParent(root, head) ?? createHash(head.length === 64 ? 'sha256' : 'sha1').update('tree 0\0').digest('hex');
}

export async function files(root: string, hash: string, stash = false, base?: string): Promise<Change[]> {
  const output = stash && !base
    ? await git(root, ['stash', 'show', '--include-untracked', '--no-color', '-M', '--name-status', '-z', hash])
    : await git(root, ['diff-tree', '--no-commit-id', '-r', '-M', '--name-status', '-z', ...await comparison(root, hash, base), '--']);
  return parseNameStatus(output, 'commit');
}

export function parseNameStatus(output: string, group: 'commit' | 'staged'): Change[] {
  const fields = output.split('\0');
  const changes: Change[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const kind = fields[i++][0];
    const first = fields[i++];
    const renamed = kind === 'R' || kind === 'C';
    changes.push({ path: renamed ? fields[i++] : first, ...(renamed ? { oldPath: first } : {}),
      status: kind, group });
  }
  return changes;
}

async function stagedAgainst(root: string, base: string): Promise<Change[]> {
  const output = await git(root, ['diff', '--cached', '--find-renames', '--diff-filter=u', '--name-status', '-z', base, '--']);
  return parseNameStatus(output, 'staged');
}

export async function amendStaged(root: string, head: string): Promise<Change[]> {
  return stagedAgainst(root, await amendBase(root, head));
}

export function changePaths(change: Change): string[] {
  const names = change.oldPath ? [change.oldPath, change.path] : [change.path];
  for (const name of names) {
    const parts = name.split(process.platform === 'win32' ? /[\\/]/ : '/');
    if (path.isAbsolute(name) || name.includes('\0') || parts.some(p => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
      throw new Error('Invalid repository path.');
    }
  }
  return names;
}

async function untrackedDiff(root: string, name: string): Promise<string> {
  const file = path.resolve(root, name);
  const relativeParent = path.relative(await realpath(root), await realpath(path.dirname(file)));
  if (relativeParent.split(path.sep)[0] === '..' || path.isAbsolute(relativeParent)) throw new Error('File is outside the repository.');
  const stat = await lstat(file);
  let data: Buffer;
  if (stat.isSymbolicLink()) {
    data = Buffer.from(await readlink(file));
  } else {
    if (!stat.isFile()) return 'Preview is only available for regular files and symbolic links.';
    if (stat.size > diffLimit) return diffTooLarge;
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const buffer = Buffer.alloc(diffLimit + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > diffLimit) return diffTooLarge;
      data = buffer.subarray(0, bytesRead);
    } finally { await handle.close(); }
  }
  if (data.includes(0)) return 'Binary file added.';
  if (!data.length) return 'Empty file added.';
  const content = data.toString('utf8');
  const lines = content.replace(/\n$/, '').split('\n');
  return [`@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => '+' + line),
    ...(content.endsWith('\n') ? [] : ['\\ No newline at end of file'])].join('\n');
}

export async function diff(root: string, change: Change, hash?: string, untrackedParent?: string, baseHash?: string, options?: DiffOptions): Promise<string> {
  const names = changePaths(change);
  if (change.group === 'commit') {
    if (!hash) throw new Error('Select a commit.');
    const revisions = await comparison(root, hash, baseHash);
    if (!baseHash && untrackedParent && await git(root, ['ls-tree', '-z', untrackedParent, '--', change.path])) {
      revisions[1] = untrackedParent;
    }
    return git(root, ['diff-tree', '--no-commit-id', '-r', '-p', ...diffArguments(options), ...revisions, '--', ...names], diffLimit);
  }
  if (change.group === 'conflict') return 'This file has a merge conflict. Resolve it in your editor.';
  if (change.status === '??') return change.untrackedDirectory ? 'Untracked repository directory.' : untrackedDiff(root, change.path);
  const base = change.group === 'staged' && hash ? [await amendBase(root, hash)] : [];
  return git(root, ['diff', ...diffArguments(options), ...(change.group === 'staged' ? ['--cached', ...base] : []),
    '--', ...names], diffLimit);
}

const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif', '.svg': 'image/svg+xml',
};
const imageLimit = 10 * 1024 * 1024;
const imageTooLarge = { notice: 'Image exceeds the 10 MiB preview limit.' };

async function imageBlob(root: string, name: string, revision: string | undefined): Promise<Buffer | ImageVersion | null> {
  const listing = revision === undefined
    ? await git(root, ['ls-files', '--stage', '-z', '--', name])
    : await git(root, ['ls-tree', '-z', revision, '--', name]);
  const record = listing.split('\0').find(row => row.slice(row.indexOf('\t') + 1) === name);
  if (!record) return null;
  const [mode, second, third] = record.slice(0, record.indexOf('\t')).split(' ');
  if (!/^100[0-7]{3}$/.test(mode)) return { notice: 'Preview is only available for regular image files.' };
  const oid = revision === undefined ? second : third;
  if (Number(await git(root, ['cat-file', '-s', oid])) > imageLimit) return imageTooLarge;
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['cat-file', 'blob', oid], {
      cwd: root, env: gitEnvironment(root), encoding: 'buffer', maxBuffer: imageLimit, timeout: 30_000, windowsHide: true,
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    logGitCommand(['cat-file', 'blob', oid], child);
  });
}

async function workingImage(root: string, name: string): Promise<Buffer | ImageVersion> {
  const file = path.resolve(root, name);
  const parent = path.relative(await realpath(root), await realpath(path.dirname(file)));
  if (parent.split(path.sep)[0] === '..' || path.isAbsolute(parent)) throw new Error('File is outside the repository.');
  const stat = await lstat(file);
  if (!stat.isFile()) return { notice: 'Preview is only available for regular image files.' };
  if (stat.size > imageLimit) return imageTooLarge;
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await handle.stat()).isFile()) return { notice: 'Preview is only available for regular image files.' };
    const data = Buffer.alloc(imageLimit + 1);
    const { bytesRead } = await handle.read(data, 0, data.length, 0);
    return bytesRead > imageLimit ? imageTooLarge : data.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

export async function diffPreview(root: string, change: Change, hash?: string, untrackedParent?: string, baseHash?: string, options?: DiffOptions): Promise<DiffPreview> {
  changePaths(change);
  const { submoduleRange } = await import('./submoduleComparison');
  const range = await submoduleRange(root, change, hash, baseHash);
  if (range) return { kind: 'submodule', range };
  const oldName = change.oldPath ?? change.path;
  if (change.group === 'conflict' || change.untrackedDirectory ||
      (!imageTypes[path.extname(change.path).toLowerCase()] && !imageTypes[path.extname(oldName).toLowerCase()])) {
    return { kind: 'text', patch: await diff(root, change, hash, untrackedParent, baseHash, options) };
  }
  let before: string | undefined;
  let after: string | undefined;
  if (change.group === 'commit') {
    if (!hash) throw new Error('Select a commit.');
    before = baseHash ?? await firstParent(root, hash);
    after = hash;
    if (!baseHash && untrackedParent && await git(root, ['ls-tree', '-z', untrackedParent, '--', change.path])) after = untrackedParent;
  } else if (change.group === 'staged') {
    before = hash ? await amendBase(root, hash) : (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim() || undefined;
  }
  async function version(name: string, source: Promise<Buffer | ImageVersion | null>): Promise<ImageVersion | null> {
    const data = await source;
    if (!Buffer.isBuffer(data)) return data;
    const mime = imageTypes[path.extname(name).toLowerCase()];
    return mime ? { dataUrl: `data:${mime};base64,${data.toString('base64')}`, bytes: data.length }
      : { notice: 'This version is not a supported image format.' };
  }
  const [left, right] = await Promise.all([
    change.status === 'A' || change.status === '??' || (change.group !== 'unstaged' && !before)
      ? null : version(oldName, imageBlob(root, oldName, before)),
    change.status === 'D' ? null : version(change.path, change.group === 'unstaged'
      ? workingImage(root, change.path) : imageBlob(root, change.path, after)),
  ]);
  return { kind: 'image', before: left, after: right };
}

async function updateIndex(root: string, action: 'stage' | 'unstage', change?: Change | Change[], amendHead?: string): Promise<void> {
  const selected = Array.isArray(change) ? change : change && [change];
  const group = action === 'stage' ? 'unstaged' : 'staged';
  if (selected && (!selected.length || selected.some(file => file.group !== group))) throw new Error('Invalid staging action.');
  const current = await status(root);
  if (amendHead && (await git(root, ['rev-parse', '--verify', 'HEAD'])).trim() !== amendHead) {
    throw new Error('HEAD changed. Reopen Amend last commit to review the new commit.');
  }
  const base = amendHead && action === 'unstage' ? await amendBase(root, amendHead) : undefined;
  if (selected) {
    const candidates = base ? await stagedAgainst(root, base) : current;
    const byPath = new Map(candidates.filter(file => file.group === group).map(file => [file.path, file]));
    for (const file of selected) {
      const item = byPath.get(file.path);
      if (!item || item.oldPath !== file.oldPath || item.status !== file.status || item.untrackedDirectory !== file.untrackedDirectory) {
        throw new Error('The selected file changed. Refresh and try again.');
      }
    }
  } else if (current.some(item => item.group === 'conflict')) {
    throw new Error('Resolve conflicts before changing the entire index.');
  }
  const args = action === 'stage' ? ['add', '-A'] : ['reset', '-q', ...(base ? [base] : [])];
  if (Array.isArray(change)) {
    const paths = new Set(change.flatMap(changePaths));
    await git(root, [...args, '--pathspec-from-file=-', '--pathspec-file-nul'], undefined, undefined, [...paths].join('\0') + '\0');
  } else {
    await git(root, [...args, '--', ...(change ? changePaths(change) : ['.'])]);
  }
}

export async function mutate(root: string, action: 'stage' | 'unstage', change?: Change | Change[], amendHead?: string): Promise<void> {
  return withRepositoryWrite(root, () => updateIndex(root, action, change, amendHead));
}

export async function withRepositoryWrite<T>(root: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(root) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  queues.set(root, next);
  try { return await next; } finally { if (queues.get(root) === next) queues.delete(root); }
}
