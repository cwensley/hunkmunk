import { AsyncLocalStorage } from 'node:async_hooks';
import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

type WriteLine = (line: string) => void;
const operationOutput = new AsyncLocalStorage<WriteLine>();

function clean(text: string) {
  return text.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1…@')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s]+/gi, '$1?…')
    .replace(/\x1b\[[0-9;]*[a-z]/gi, '').replace(/[\x00-\x08\x0b-\x1f]/g, '');
}

export class OperationLog {
  private sequence = 0;
  private running = new Map<string, Map<number, string>>();

  constructor(private write: WriteLine, private changed: (root: string) => void) {}

  current(root: string) {
    return Array.from(this.running.get(root)?.values() ?? []).join(' · ');
  }

  async run<T>(root: string, label: string, task: () => Promise<T>): Promise<T> {
    const id = ++this.sequence;
    const start = Date.now();
    const operations = this.running.get(root) ?? new Map<number, string>();
    operations.set(id, label);
    this.running.set(root, operations);
    const line: WriteLine = message => this.write(`[${new Date().toLocaleTimeString()} #${id}] ${clean(message)}`);
    line(`${label}  (${root})`);
    this.changed(root);
    let outcome = 'Completed';
    try {
      const result = await operationOutput.run(line, task);
      if (result === null) outcome = 'Cancelled';
      else if (typeof result === 'object' && result && 'paused' in result && result.paused) outcome = 'Paused';
      else if (typeof result === 'object' && result && 'error' in result && typeof result.error === 'string') {
        outcome = 'Completed with errors';
        line(result.error);
      }
      return result;
    } catch (error) {
      outcome = 'Failed';
      line(error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      line(`${outcome} · ${((Date.now() - start) / 1000).toFixed(1)}s`);
      operations.delete(id);
      if (!operations.size) this.running.delete(root);
      this.changed(root);
    }
  }
}

// Only record commands inside a user operation. Read-only plumbing can return
// binary records, file contents, or thousands of refs and doesn't belong in this log.
const commands = new Set(['add', 'branch', 'checkout', 'commit', 'commit-tree', 'fetch', 'pull', 'push', 'reset',
  'restore', 'rm', 'stash', 'submodule', 'switch', 'worktree', 'rebase', 'merge', 'update-index']);
export function logGitCommand(args: string[], child: ChildProcess) {
  const write = operationOutput.getStore();
  if (!write) return;
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += args[i] === '-c' ? 2 : 1;
  const command = args[i];
  if (!commands.has(command) || args[i + 1] === 'list' || args[i + 1] === '--show-current') return;
  const argv = args.slice(i);
  if (command === 'commit' || command === 'commit-tree' || command === 'stash') {
    const message = argv.findIndex(arg => arg === '-m' || arg === '--message');
    if (message >= 0 && message + 1 < argv.length) argv[message + 1] = '<message>';
  }
  write('$ git ' + argv.map(arg => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(' '));
  let remaining = 64 * 1024;
  for (const input of [child.stdout, child.stderr]) {
    if (!input) continue;
    createInterface({ input, crlfDelay: Infinity }).on('line', (line: string) => {
      if (remaining <= 0 || !line) return;
      write(line.slice(0, remaining));
      remaining -= line.length + 1;
      if (remaining <= 0) write('Further output from this command was truncated.');
    });
  }
}
