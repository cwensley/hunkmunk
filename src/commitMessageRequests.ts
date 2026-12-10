import { randomUUID } from 'node:crypto';
import type { CommitMessageRequest } from './types';

type Message = { message?: string; description?: string } | undefined;

export class CommitMessageRequests {
  private pending = new Map<string, { root: string; request: CommitMessageRequest; resolve: (message: Message) => void }>();

  current(root: string) {
    return [...this.pending.values()].find(entry => entry.root === root)?.request ?? null;
  }

  create(root: string, details: { generatedMessage: string; paths: string[] }) {
    if (this.current(root)) throw new Error('Finish reviewing the pending commit first.');
    const request: CommitMessageRequest = { id: randomUUID(), ...details, submitted: false };
    const result = new Promise<Message>(resolve => { this.pending.set(request.id, { root, request, resolve }); });
    return { request, result };
  }

  respond(root: string, id: string, message: Message) {
    const entry = this.pending.get(id);
    if (!entry || entry.root !== root || entry.request.submitted) throw new Error('This commit review is no longer available.');
    entry.request = { ...entry.request, submitted: true };
    entry.resolve(message);
  }

  finish(root: string, id: string) {
    const entry = this.pending.get(id);
    if (entry?.root === root) {
      entry.resolve(undefined);
      this.pending.delete(id);
    }
  }

  dispose() {
    for (const entry of this.pending.values()) entry.resolve(undefined);
    this.pending.clear();
  }
}
