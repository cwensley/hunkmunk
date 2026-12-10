import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { git, gitEnvironment } from './git';
import { remoteRepository } from './remoteWebsites';
import type { RepositoryInfo } from './types';

const execute = promisify(execFile);
export interface SubmoduleMergeInstruction { path: string; branch: string; source: string }
export interface MergePullRequest {
  number: number;
  url: string;
  baseRefName: string;
  headRefName: string;
  submodules: SubmoduleMergeInstruction[];
}

// Recognize the supported merge-down instructions as data. Never execute shell
// commands from PR text; paths and refs are also verified against the repository.
export function submoduleMergeInstructions(text: string): SubmoduleMergeInstruction[] {
  const result = new Map<string, SubmoduleMergeInstruction>();
  const shared = /First, in each submodule, merge `([^`\r\n]+)` into `([^`\r\n]+)`/.exec(text);
  for (const checkout of text.matchAll(/(?:^|\n)git -C (?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s]+)) checkout ([\w./-]+)(?=\s|$)/g)) {
    const path = checkout[1] ?? checkout[2] ?? checkout[3];
    const branch = checkout[4];
    if (!path || path.startsWith('/') || path.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) continue;
    const merges = [...text.matchAll(/(?:^|\n)git merge ([\w./-]+)(?=\s|$)/g)].map(match => match[1]);
    const source = shared && shared[2] === branch ? merges.find(ref => ref.endsWith('/' + shared[1])) : undefined;
    if (source && !branch.startsWith('-') && !source.startsWith('-')) result.set(path, { path, branch, source });
  }
  return [...result.values()];
}

export function parseMergePullRequest(value: unknown): MergePullRequest | undefined {
  if (!value || typeof value !== 'object') return;
  const pr = value as Record<string, unknown>;
  if (!Number.isSafeInteger(pr.number) || typeof pr.url !== 'string' || !/^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+$/.test(pr.url) ||
      typeof pr.baseRefName !== 'string' || typeof pr.headRefName !== 'string' || /[\x00-\x1f]/.test(pr.baseRefName + pr.headRefName)) return;
  const texts = [typeof pr.body === 'string' ? pr.body : ''];
  if (Array.isArray(pr.comments)) for (const comment of pr.comments) {
    if (comment && typeof comment === 'object' && typeof comment.body === 'string') texts.push(comment.body);
  }
  const instructions = new Map<string, SubmoduleMergeInstruction>();
  for (const text of texts) for (const module of submoduleMergeInstructions(text)) instructions.set(module.path, module);
  return { number: pr.number as number, url: pr.url, baseRefName: pr.baseRefName, headRefName: pr.headRefName, submodules: [...instructions.values()] };
}

async function readPullRequest(root: string, branch: string) {
  const { stdout } = await execute('gh', ['pr', 'view', branch, '--json', 'number,url,baseRefName,headRefName,body,comments'],
    { cwd: root, env: gitEnvironment(root), timeout: 20_000, maxBuffer: 1024 * 1024 });
  return stdout;
}

export async function lookupMergePullRequest(root: string, branch: string,
  read: (root: string, branch: string) => Promise<string> = readPullRequest): Promise<MergePullRequest | undefined> {
  try {
    const pr = parseMergePullRequest(JSON.parse(await read(root, branch)));
    return pr?.headRefName === branch ? pr : undefined;
  } catch {
    // gh is optional, and may be missing, signed out, offline, or have no PR.
    return undefined;
  }
}

export async function pullRequestBaseRef(root: string, info: RepositoryInfo, pr: MergePullRequest): Promise<string | undefined> {
  const website = pr.url.replace(/\/pull\/\d+$/, '').toLowerCase();
  for (const remote of info.remotes) {
    try {
      const url = (await git(root, ['remote', 'get-url', '--', remote])).trim();
      if (remoteRepository(url).url.toLowerCase() === website) return `refs/remotes/${remote}/${pr.baseRefName}`;
    } catch { /* An unsupported remote cannot identify this PR's base. */ }
  }
}

async function setupPath(root: string) {
  return join((await git(root, ['rev-parse', '--absolute-git-dir'])).trimEnd(), 'hunkmunk-pr-setup.json');
}

export async function savePendingMergeSetup(root: string, branch: string, source: string, pr: MergePullRequest, path?: string) {
  await writeFile(await setupPath(root), JSON.stringify({ branch, source, pr, path }));
}

export async function clearPendingMergeSetup(root: string) {
  await rm(await setupPath(root), { force: true });
}

export async function readPendingMergeSetup(root: string, branch?: string): Promise<{ branch: string; source: string; pr: MergePullRequest; path?: string } | undefined> {
  try {
    const saved = JSON.parse(await readFile(await setupPath(root), 'utf8'));
    const pr = parseMergePullRequest(saved.pr);
    if (typeof saved.branch !== 'string' || !saved.branch || /[\x00-\x1f]/.test(saved.branch) || (branch && saved.branch !== branch) ||
        !pr || typeof saved.source !== 'string' || !/^refs\/(heads|remotes)\/.+/.test(saved.source) ||
        /[\x00-\x1f]/.test(saved.source) || !Array.isArray(saved.pr.submodules)) return;
    for (const module of saved.pr.submodules) {
      if (typeof module.path !== 'string' || module.path.startsWith('/') || module.path.split(/[\\/]/).some((part: string) => !part || part === '.' || part === '..') ||
          typeof module.branch !== 'string' || typeof module.source !== 'string' || !/^[\w./][\w./-]*$/.test(module.branch) || !/^[\w./][\w./-]*$/.test(module.source)) return;
    }
    const path = saved.pr.submodules.some((module: SubmoduleMergeInstruction) => module.path === saved.path) ? saved.path : undefined;
    return { branch: saved.branch, source: saved.source, pr: { ...pr, submodules: saved.pr.submodules }, path };
  } catch { return undefined; }
}
