/** The only module allowed to pace or delay work. Banned elsewhere by check-boundaries. */

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Spaces upstream calls out and joins duplicate in-flight work by key. */
export class RateGate {
  private lastStart = 0;
  private inflight = new Map<string, Promise<unknown>>();
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly minIntervalMs: number) {}

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing !== undefined) {
      return existing as Promise<T>;
    }
    const work = (async (): Promise<T> => {
      let turn = this.chain;
      let release: () => void = () => undefined;
      this.chain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await turn;
      try {
        const wait = this.minIntervalMs - (Date.now() - this.lastStart);
        if (wait > 0) await sleep(wait);
        this.lastStart = Date.now();
        return await task();
      } finally {
        release();
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, work);
    return work;
  }
}
