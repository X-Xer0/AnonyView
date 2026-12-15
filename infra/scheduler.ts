/** The only module allowed to pace or delay work. Banned elsewhere by check-boundaries. */

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RateGateFullError extends Error {
  constructor(message = "Upstream request queue is full. Try again shortly.") {
    super(message);
    this.name = "RateGateFullError";
  }
}

const MAX_INFLIGHT = 48;

function abortReason(signal: AbortSignal): unknown {
  return "reason" in signal ? (signal as AbortSignal & { reason?: unknown }).reason : new Error("Aborted");
}

/**
 * Spaces and serializes upstream calls (one task to completion at a time, starts at least
 * minIntervalMs apart) and joins duplicate in-flight work by key.
 * Non-reentrant by design: a gate task must not call gate.run() again (it would await itself).
 * The queue is bounded; callers may pass an AbortSignal so queued work is dropped on disconnect.
 */
export class RateGate {
  private lastStart = 0;
  private inflight = new Map<string, Promise<unknown>>();
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly minIntervalMs: number) {}

  run<T>(key: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const deliver = (work: Promise<T>): Promise<T> => {
      if (signal === undefined) return work;
      if (signal.aborted) return Promise.reject(abortReason(signal));
      return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => reject(abortReason(signal));
        signal.addEventListener("abort", onAbort, { once: true });
        work.then(
          (v) => {
            signal.removeEventListener("abort", onAbort);
            resolve(v);
          },
          (e: unknown) => {
            signal.removeEventListener("abort", onAbort);
            reject(e);
          },
        );
      });
    };

    const existing = this.inflight.get(key);
    if (existing !== undefined) {
      return deliver(existing as Promise<T>);
    }
    if (this.inflight.size >= MAX_INFLIGHT) {
      return Promise.reject(new RateGateFullError());
    }
    const work = (async (): Promise<T> => {
      let turn = this.chain;
      let release: () => void = () => undefined;
      this.chain = new Promise<void>((resolve) => {
        release = resolve;
      });
      await turn;
      try {
        if (signal?.aborted) throw abortReason(signal);
        const wait = this.minIntervalMs - (Date.now() - this.lastStart);
        if (wait > 0) await sleep(wait);
        if (signal?.aborted) throw abortReason(signal);
        this.lastStart = Date.now();
        return await task();
      } finally {
        release();
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, work);
    return deliver(work);
  }
}
