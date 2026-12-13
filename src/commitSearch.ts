import { spawn } from 'node:child_process';
import { gitEnvironment, historyScopeTips, stashHistory } from './git';
import type { HistoryOrder } from './types';

export interface CommitSearchOptions {
  order?: HistoryOrder;
  scope?: string[];
}

export interface CommitSearchPage {
  hashes: string[];
  hasMore: boolean;
}

export async function searchCommitPage(root: string, term: string, signal: AbortSignal,
  options: CommitSearchOptions & { offset?: number } = {}): Promise<CommitSearchPage> {
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid commit search offset.');
  const hashes: string[] = [];
  let skipped = 0;
  for await (const match of searchCommits(root, term, signal, options)) {
    if (skipped++ < offset) continue;
    if (hashes.length === 200) return { hashes, hasMore: true };
    hashes.push(match.hash);
  }
  return { hashes, hasMore: false };
}

export interface CommitMatch {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

// Read one commit at a time. Pausing the iterator for another page applies
// backpressure to Git; cancelling it stops the walk even between pages.
export async function* searchCommits(root: string, term: string, signal: AbortSignal, options: CommitSearchOptions = {}): AsyncGenerator<CommitMatch> {
  const query = term.trim().toLowerCase();
  if (!query || signal.aborted) return;
  const tips = options.scope === undefined ? undefined : await historyScopeTips(root, options.scope);
  if (tips && !tips.length) return;
  const revisions = tips ? tips.join('\n') + '\n' : (await stashHistory(root)).revisions;
  if (signal.aborted) return;
  const child = spawn('git', ['log', ...(tips ? [] : ['--all']), '--stdin', options.order === 'topological' ? '--topo-order' : '--date-order',
    '--no-patch', '--no-notes', '--no-show-signature', '--no-color',
    '-z', '--format=%H%x00%an%x00%ae%x00%cs%x00%s%x00%B', '--'], {
    cwd: root, env: gitEnvironment(root), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  child.stdin.on('error', () => {}); // Search may be cancelled while writing its tips.
  child.stdin.end(revisions);
  const stop = () => { child.kill(); };
  signal.addEventListener('abort', stop, { once: true });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
  const finished = new Promise<Error | undefined>(resolve => {
    child.once('error', resolve);
    child.once('close', code => resolve(code === 0 ? undefined : new Error(stderr.trim() || 'Git history search stopped.')));
  });
  child.stdout.setEncoding('utf8');
  const fields: string[] = [];
  let tail = '';
  try {
    for await (const chunk of child.stdout) {
      const parts = (tail + chunk).split('\0');
      tail = parts.pop()!;
      for (const part of parts) {
        if (signal.aborted) return;
        fields.push(part);
        if (fields.length !== 6) continue;
        const [hash, author, email, date, subject, message] = fields;
        fields.length = 0;
        if (hash.startsWith(query) || author.toLowerCase().includes(query) ||
            email.toLowerCase().includes(query) || subject.toLowerCase().includes(query) || message.toLowerCase().includes(query)) {
          yield { hash, author, date, subject };
        }
      }
    }
    const error = await finished;
    if (error && !signal.aborted) throw error;
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
