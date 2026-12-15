import { describe, expect, it } from "vitest";
import { RateGate, RateGateFullError } from "./scheduler.js";

const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("RateGate", () => {
  it("spaces task starts by at least the interval", async () => {
    const gate = new RateGate(40);
    const starts: number[] = [];
    const t0 = Date.now();
    await Promise.all(
      ["a", "b", "c"].map((k) =>
        gate.run(k, async () => {
          starts.push(Date.now() - t0);
        }),
      ),
    );
    expect(starts).toHaveLength(3);
    expect(starts[1] ?? 0).toBeGreaterThanOrEqual(35);
    expect(starts[2] ?? 0).toBeGreaterThanOrEqual(75);
  });

  it("dedupes identical in-flight keys to one task invocation", async () => {
    const gate = new RateGate(1);
    let calls = 0;
    const task = async (): Promise<number> => {
      calls += 1;
      await tick(10);
      return 42;
    };
    const [a, b] = await Promise.all([gate.run("same", task), gate.run("same", task)]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    expect(calls).toBe(1);
  });

  it("releases the slot when a task throws", async () => {
    const gate = new RateGate(1);
    await expect(
      gate.run("boom", async () => {
        throw new Error("kaboom");
      }),
    ).rejects.toThrow("kaboom");
    await expect(gate.run("fine", async () => "ok")).resolves.toBe("ok");
  });

  it("bounds the queue and rejects overflow", async () => {
    const gate = new RateGate(1);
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
    const gate = new RateGate(1);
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
    await tick(20);
    expect(secondRan).toBe(false);
  });
});
