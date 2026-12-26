import { describe, expect, it } from "vitest";
import { RateGate, RateGateFullError } from "./scheduler.js";

function fakeGate(ms = 1) {
  let time = 0;
  return {
    gate: new RateGate(ms, { now: () => time, wait: async delay => { time += delay; } }),
    now: () => time,
    advance: (delay: number) => { time += delay; },
  };
}

describe("RateGate", () => {
  it("spaces task starts by at least the interval", async () => {
    const { gate, now } = fakeGate(700);
    const starts: number[] = [];

    await Promise.all(
      ["a", "b", "c"].map((k) =>
        gate.run(k, async () => {
          starts.push(now());
        }),
      ),
    );
    expect(starts).toEqual([0, 700, 1400]);
  });

  it("dedupes identical in-flight keys to one task invocation", async () => {
    const { gate } = fakeGate();
    let calls = 0;
    const task = async (): Promise<number> => {
      calls += 1;

      return 42;
    };
    const [a, b] = await Promise.all([gate.run("same", task), gate.run("same", task)]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    expect(calls).toBe(1);
  });

  it("releases the slot when a task throws", async () => {
    const { gate } = fakeGate();
    await expect(
      gate.run("boom", async () => {
        throw new Error("kaboom");
      }),
    ).rejects.toThrow("kaboom");
    await expect(gate.run("fine", async () => "ok")).resolves.toBe("ok");
  });

  it("bounds the queue and rejects overflow", async () => {
    const { gate } = fakeGate();
    let releaseAll: () => void = () => undefined;
    const blocker = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const pending: Array<Promise<unknown>> = [];
    for (let i = 0; i < 48; i++) {
      pending.push(gate.run(`k${i}`, () => blocker));
    }
    await expect(gate.run("overflow", async () => 1)).rejects.toBeInstanceOf(RateGateFullError);
    releaseAll();
    await Promise.allSettled(pending);
  });

  it("drops queued work whose signal aborted while waiting", async () => {
    const { gate } = fakeGate();
    let unblock: () => void = () => undefined;
    const blocker = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const first = gate.run("first", () => blocker);
    const controller = new AbortController();
    let secondRan = false;
    const second = gate.run(
      "second",
      async () => {
        secondRan = true;
        return 2;
      },
      controller.signal,
    );
    controller.abort();
    await expect(second).rejects.toBeDefined();
    unblock();
    await first;

    expect(secondRan).toBe(false);
  });
});

describe("listener lifetimes", () => {
  it("detaches the first listener without aborting the second", async () => {
    const gate = new RateGate(0);
    const a = new AbortController();
    const b = new AbortController();
    const task = async (signal: AbortSignal) => { signal.throwIfAborted(); return "ok"; };
    const first = gate.run("same", task, a.signal);
    const second = gate.run("same", task, b.signal);
    a.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).resolves.toBe("ok");
  });
  it("does not use capacity for pre-aborted listeners", async () => {
    const gate = new RateGate(0);
    const aborted = gate.run("never", async () => 1, AbortSignal.abort());
    expect(gate.size).toBe(0);
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("cancels active work after the last listener and starts a new generation immediately", async () => {
  const { gate } = fakeGate();
  const a = new AbortController();
  const b = new AbortController();
  let stopped = false;
  const task = (signal: AbortSignal) => new Promise<number>((_, reject) => {
    signal.addEventListener("abort", () => { stopped = true; reject(signal.reason); });
  });
  const both = Promise.allSettled([gate.run("key", task, a.signal), gate.run("key", task, b.signal)]);
  await Promise.resolve();
  b.abort();
  expect(stopped).toBe(false);
  a.abort();
  expect(stopped).toBe(true);
  expect(await gate.run("key", async () => 3)).toBe(3);
  expect((await both).map(result => result.status)).toEqual(["rejected", "rejected"]);
  expect(gate.size).toBe(0);
});

it("keeps cooldowns shared across queued and newly submitted tasks", async () => {
  const { gate, advance } = fakeGate();
  const run = () => gate.run("later", async () => "ok");
  const first = gate.run("first", async () => gate.cooldown(600000));
  const next = run();
  await first;
  await expect(next).rejects.toMatchObject({retryAfterMs:600000});
  advance(500000);
  await expect(run()).rejects.toMatchObject({retryAfterMs:100000});
  advance(100000);
  await expect(run()).resolves.toBe("ok");
});

it("gives foreground work priority without starving a background request", async () => {
  const {gate} = fakeGate();
  const order: number[] = [];
  await Promise.all(Array.from({length: 7}, (_,i) => gate.run(String(i), async () => order.push(i), undefined, i === 0 ? "background" : "visible")));
  expect(order).toEqual([1,2,3,4,0,5,6]);
});
