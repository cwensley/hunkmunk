import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { git, gitEnvironment } from './git';
import { remoteRepository, remoteWebsites } from './remoteWebsites';

export interface CurrentPullRequest { branch: string; number: number; url: string }
const execute = promisify(execFile);

export function isPullRequestUrl(url: unknown, number: unknown): url is string {
  if (typeof url !== 'string' || /[\x00-\x20\x7f]/.test(url) || !Number.isSafeInteger(number) || (number as number) < 1) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    const match = /^(\/[^/]+\/[^/]+)\/pull\/([1-9][0-9]*)$/.exec(parsed.pathname);
    return !!match && Number(match[2]) === number && remoteRepository(parsed.origin + match[1]).provider === 'GitHub';
  } catch { return false; }
}

async function readCurrentPullRequest(root: string) {
  // Let gh use the checkout's Git configuration, including a fork URL and a
  // differently named local branch, to identify the PR in its base repository.
  const { stdout } = await execute('gh', ['pr', 'view', '--json', 'number,url,headRefName,headRepository,headRepositoryOwner'],
    { cwd: root, env: gitEnvironment(root), timeout: 20_000, maxBuffer: 256 * 1024 });
  return stdout;
}

export async function lookupCurrentPullRequest(root: string, branch: string,
  read: (root: string) => Promise<string> = readCurrentPullRequest): Promise<CurrentPullRequest | undefined> {
  try {
    const [current, remoteText, mergeText, remotes] = await Promise.all([
      git(root, ['branch', '--show-current']),
      git(root, ['config', '--get', `branch.${branch}.remote`]).catch(() => ''),
      git(root, ['config', '--get', `branch.${branch}.merge`]).catch(() => ''),
      git(root, ['remote']),
    ]);
    if (!branch || current.trimEnd() !== branch) return;
    const remote = remoteText.trimEnd();
    const merge = mergeText.trimEnd();
    let repository: URL | undefined;
    if (remote) {
      if (remote === '.') return;
      const url = remotes.split('\n').includes(remote) ? (await git(root, ['remote', 'get-url', '--', remote])).trimEnd() : remote;
      const website = remoteRepository(url);
      if (website.provider !== 'GitHub') return;
      repository = new URL(website.url);
    } else if (!Object.values(await remoteWebsites(root)).some(website => website.provider === 'GitHub')) return;
    const expectedHead = merge.startsWith('refs/heads/') ? merge.slice('refs/heads/'.length) : branch;
    const pr = JSON.parse(await read(root));
    if (!pr || !isPullRequestUrl(pr.url, pr.number) || pr.headRefName !== expectedHead) return;
    if (repository && (new URL(pr.url).host !== repository.host || typeof pr.headRepositoryOwner?.login !== 'string' || typeof pr.headRepository?.name !== 'string' ||
        `${pr.headRepositoryOwner.login}/${pr.headRepository.name}`.toLowerCase() !== repository.pathname.slice(1).toLowerCase())) return;
    if ((await git(root, ['branch', '--show-current'])).trimEnd() !== branch) return;
    return { branch, number: pr.number, url: pr.url };
  } catch {
    // As with PR merge setup, gh is optional. Missing authentication, network
    // access, or an associated PR must not interfere with local Git work.
    return undefined;
  }
}

export async function openCurrentPullRequest(root: string, pr: CurrentPullRequest, open: (url: string) => Promise<boolean>) {
  if (!isPullRequestUrl(pr.url, pr.number)) throw new Error('Choose a GitHub pull request.');
  if ((await git(root, ['branch', '--show-current'])).trimEnd() !== pr.branch) {
    throw new Error('The checked-out branch changed. Refresh and choose View PR again.');
  }
  if (!await open(pr.url)) throw new Error('Could not open the PR page. Try View PR again.');
}
