import { spawn } from 'node:child_process';
import { gitEnvironment, stashHistoryTips } from './git';

export interface CommitMatch {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

// Read one commit at a time. Pausing the iterator for another page applies
// backpressure to Git; cancelling it stops the walk even between pages.
export async function* searchCommits(root: string, term: string, signal: AbortSignal): AsyncGenerator<CommitMatch> {
  const query = term.trim().toLowerCase();
  if (!query || signal.aborted) return;
  const stashTips = await stashHistoryTips(root);
  if (signal.aborted) return;
  const child = spawn('git', ['log', '--all', '--stdin', '--no-patch', '--no-notes', '--no-show-signature', '--no-color',
    '-z', '--format=%H%x00%an%x00%ae%x00%cs%x00%s%x00%B', '--'], {
    cwd: root, env: gitEnvironment(root), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  child.stdin.on('error', () => {}); // Search may be cancelled while writing its tips.
  child.stdin.end(stashTips);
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
