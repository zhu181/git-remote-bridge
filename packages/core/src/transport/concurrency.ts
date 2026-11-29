/**
 * A counting semaphore — spec chapter 05 §10.2.
 *
 * The transport uses one semaphore per transport instance, which limits the number of requests in
 * flight against one host. A retry re-acquires the slot after its sleep, so a sleeping retry
 * never holds a slot.
 */

/** A counting semaphore. */
export class Semaphore {
  private readonly limit: number;
  private active = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError(`a semaphore needs a limit of at least 1, got ${String(limit)}`);
    }
    this.limit = limit;
  }

  /** How many slots the semaphore has. */
  get capacity(): number {
    return this.limit;
  }

  /** How many slots are taken right now. */
  get inFlight(): number {
    return this.active;
  }

  /** How many callers are queued. */
  get queued(): number {
    return this.waiting.length;
  }

  /** Take a slot, waiting until one is free. */
  acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiting.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  /** Give a slot back. */
  release(): void {
    if (this.active > 0) this.active -= 1;
    const next = this.waiting.shift();
    if (next !== undefined) next();
  }

  /** Run `fn` while holding a slot. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}
