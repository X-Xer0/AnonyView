import { expect, it, vi } from "vitest";
import { subscribe } from "./useResource";

it("detaches the first StrictMode listener before admission", async () => {
  const load = vi.fn(async () => "result");
  const publish = vi.fn();
  const fail = vi.fn();
  subscribe(load, publish, fail)();
  const cancel = subscribe(load, publish, fail);
  await Promise.resolve();
  await Promise.resolve();
  cancel();
  expect(load).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledWith("result");
  expect(fail).not.toHaveBeenCalled();
});

it.each(["success", "failure"])("ignores a late %s when the underlying work ignores its abort signal", async (outcome) => {
  const publish = vi.fn();
  const fail = vi.fn();
  let settle = () => {};
  const slow = new Promise<string>((resolve, reject) => {
    settle = () => outcome === "success" ? resolve("old") : reject(new Error("old"));
  });
  const cancel = subscribe((signal) => {
    signal.addEventListener("abort", () => publish("detached"));
    return slow;
  }, publish, fail);
  await Promise.resolve();
  cancel();
  subscribe(async () => "new", publish, fail);
  await Promise.resolve();
  await Promise.resolve();
  settle();
  await Promise.resolve();
  expect(publish.mock.calls).toEqual([["detached"], ["new"]]);
  expect(fail).not.toHaveBeenCalled();
});
