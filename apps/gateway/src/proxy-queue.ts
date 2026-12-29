/** One FIFO for both gateway interfaces. A retry waits for a new slot after backoff. */
export class ProxyQueue {
  private active = 0;
  private revision = -1;
  private readonly waiting = new Set<() => void>();

  constructor(private limit: number) {}

  // An earlier attempt can keep calling after an administrator has changed the link.
  configure(limit: number, revision: number) {
    if (revision <= this.revision) return;
    this.revision = revision;
    this.limit = limit;
    this.drain();
  }

  async acquire(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.waiting.delete(start);
        reject(new Error('Cancelled while waiting for the proxy.', { cause: signal.reason }));
      };
      const start = () => {
        signal.removeEventListener('abort', cancel);
        this.active++;
        resolve();
      };
      signal.addEventListener('abort', cancel, { once: true });
      this.waiting.add(start);
      this.drain();
    });
    return () => {
      this.active--;
      this.drain();
    };
  }

  private drain() {
    for (const start of this.waiting) {
      if (this.active >= this.limit) break;
      this.waiting.delete(start);
      start();
    }
  }
}
