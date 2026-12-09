export class QueryActivity {
  private pending = new Map<symbol, string | undefined>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  count(root?: string) {
    return [...this.pending.values()].filter(owner => owner === undefined || owner === root).length;
  }

  begin(root?: string) {
    const token = Symbol();
    this.pending.set(token, root);
    this.changed();
    return () => {
      if (this.pending.delete(token)) this.changed();
    };
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }
}
