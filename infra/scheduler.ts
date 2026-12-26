/** Pacing and deadline timers live here. Elapsed time is independent of wall-clock changes. */
export interface SchedulerClock {
  now(): number;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

export const monotonicClock: SchedulerClock = {
  now: () => performance.now(),
  wait(ms, signal) {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, Math.ceil(ms));
      function abort() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      signal.addEventListener("abort", abort, { once: true });
    });
  },
};

export class RateGateFullError extends Error {
  constructor(readonly retryAfterMs: number | null = null) {
    super("Upstream requests are paused. Try again later.");
    this.name = "RateGateFullError";
  }
}

type Priority = "visible" | "background";
interface Job {
  controller: AbortController;
  priority: Priority;
  consumers: number;
  work: Promise<unknown>;
  start(): Promise<void>;
  reject(error: unknown): void;
}

const MAX_INFLIGHT = 48;
// Long cooldowns are surfaced immediately. The deadline still applies to every queued job.
export const MAX_INLINE_WAIT_MS = 2500;

/**
 * One HTTP dispatch at a time. Keys must uniquely identify both operation and response type.
 * Tasks receive the job signal, never a listener signal. Never re-enter from inside a task.
 */
export class RateGate {
  private lastStart = -Infinity;
  private cooldownUntil = -Infinity;
  private readonly jobs = new Map<string, Job>();
  private readonly queue = new Set<Job>();
  private busy = false;
  private foregroundStarts = 0;

  constructor(private readonly interval: number, private readonly clock: SchedulerClock = monotonicClock) {}

  get size(): number { return this.jobs.size; }

  cooldown(ms: number): void {
    this.cooldownUntil = Math.max(this.cooldownUntil, this.clock.now() + ms);
  }

  run<T>(key: string, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, priority: Priority = "visible"): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let job = this.jobs.get(key);
    if (job === undefined) {
      if (this.jobs.size >= MAX_INFLIGHT) return Promise.reject(new RateGateFullError());
      const controller = new AbortController();
      let resolve!: (v: T) => void;
      let reject!: (err: unknown) => void;
      const work = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
      const fresh: Job = {
        priority, controller, work, reject, consumers: 0,
        start: async () => { resolve(await task(controller.signal)); },
      };
      this.jobs.set(key, fresh);
      this.queue.add(fresh);
      job = fresh;
      void this.pump();
    } else if (priority === "visible") {
      job.priority = priority;
    }
    const current = job;
    current.consumers++;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        reject(signal?.reason);
        if (--current.consumers === 0 && this.jobs.get(key) === current) {
          this.jobs.delete(key);
          if (this.queue.delete(current)) current.reject(signal?.reason);
          current.controller.abort(signal?.reason);
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      const detach = () => {
        signal?.removeEventListener("abort", abort);
        if (this.jobs.get(key) === current) this.jobs.delete(key);
      };
      // Settlement is observed even if every subscriber disconnects.
      (current.work as Promise<T>).then(
        value => { detach(); resolve(value); },
        (err: unknown) => { detach(); reject(err); },
      );
    });
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    // Register listeners before the first task can complete or be cancelled.
    await Promise.resolve();
    while (this.queue.size > 0) {
      const waiting = [...this.queue];
      const priority = this.foregroundStarts >= 4 ? "background" : "visible";
      const job = waiting.find(j => j.priority === priority) ?? waiting[0];
      if (!job) break;
      this.queue.delete(job);
      const { signal } = job.controller;
      try {
        for (;;) {
          signal.throwIfAborted();
          const now = this.clock.now();
          const cooldown = this.cooldownUntil - now;
          if (cooldown > MAX_INLINE_WAIT_MS) throw new RateGateFullError(Math.ceil(cooldown));
          const wait = Math.max(this.lastStart + this.interval - now, cooldown);
          if (wait <= 0) break;
          await this.clock.wait(wait, signal);
        }
        this.foregroundStarts = job.priority === "visible" ? this.foregroundStarts + 1 : 0;
        this.lastStart = this.clock.now();
        await job.start();
      } catch (error) {
        job.reject(error);
      }
    }
    this.busy = false;
  }
}

/** A cancellable inactivity deadline. Reset only on progress, never on a polling interval. */
export function watchdog(ms: number, expire: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => clearTimeout(timer);
  const reset = () => {
    stop();
    timer = setTimeout(expire, ms);
    timer.unref();
  };
  reset();
  return { reset, stop };
}
