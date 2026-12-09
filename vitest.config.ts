import { defineConfig } from "vitest/config";

export default defineConfig({
  root: ".",
  test: {
    include: ["domain/**/*.test.ts", "infra/**/*.test.ts"],
    testTimeout: 15000,
  },
});
