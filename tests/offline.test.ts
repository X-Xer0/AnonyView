import { expect, it } from "vitest";
import { Socket } from "node:net";
it("blocks unmocked transports before dispatch", async () => {
  await expect(fetch("https://invalid.invalid/")).rejects.toThrow("Offline test");
  expect(() => new Socket().connect(65534, "127.0.0.1")).toThrow("Offline test");
});
