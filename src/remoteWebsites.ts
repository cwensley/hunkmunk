import { git } from './git';
import type { RemoteWebsite } from './types';

export function remoteRepository(remoteUrl: string): RemoteWebsite {
  const scp = /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(remoteUrl);
  let parsed: URL;
  try {
    parsed = new URL(!remoteUrl.includes('://') && scp ? `ssh://${scp[1]}/${scp[2]}` : remoteUrl);
  } catch { throw new Error('This remote does not have a supported repository website.'); }
  if (!['https:', 'http:', 'ssh:'].includes(parsed.protocol)) throw new Error('This remote does not have a supported repository website.');
  let host = parsed.hostname.toLowerCase();
  let parts = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').split('/').map(decodeURIComponent);
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\/\x00-\x1f]/.test(part))) throw new Error('Invalid repository URL.');
  if (host === 'ssh.github.com') host = 'github.com';
  if (host === 'ssh.dev.azure.com' && parts[0] === 'v3' && parts.length === 4) {
    host = 'dev.azure.com';
    parts = [parts[1], parts[2], '_git', parts[3]];
  }
  const path = parts.map(encodeURIComponent).join('/');
  const origin = `https://${host}${parsed.protocol !== 'ssh:' && parsed.port ? ':' + parsed.port : ''}`;
  let provider: RemoteWebsite['provider'];
  if ((host === 'github.com' || host.startsWith('github.')) && parts.length === 2) provider = 'GitHub';
  else if ((host === 'gitlab.com' || host.startsWith('gitlab.')) && parts.length >= 2) provider = 'GitLab';
  else if (host === 'bitbucket.org' && parts.length === 2) provider = 'Bitbucket';
  else if ((host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) && parts.at(-2) === '_git') provider = 'Azure Repos';
  else throw new Error('Repository links support GitHub, GitLab, Bitbucket Cloud, and Azure Repos remotes.');
  return { url: `${origin}/${path}`, provider };
}

export async function remoteWebsite(root: string, remote: string): Promise<RemoteWebsite> {
  const remotes = (await git(root, ['remote'])).trimEnd().split('\n');
  if (!remotes.includes(remote)) throw new Error('Select a configured remote.');
  // Browsing a remote opens the repository being fetched, even if pushes go to a fork.
  return remoteRepository((await git(root, ['remote', 'get-url', '--', remote])).trimEnd());
}

export async function remoteWebsites(root: string): Promise<Record<string, RemoteWebsite>> {
  const remotes = (await git(root, ['remote'])).trimEnd().split('\n').filter(Boolean);
  const entries = await Promise.all(remotes.map(async remote => {
    try {
      const website = remoteRepository((await git(root, ['remote', 'get-url', '--', remote])).trimEnd());
      return [[remote, website] as const];
    } catch { return []; }
  }));
  return Object.fromEntries(entries.flat());
}
