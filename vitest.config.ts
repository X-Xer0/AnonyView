import { defineConfig } from "vitest/config";

export default defineConfig({
  root: ".",
  test: {
    include: ["domain/**/*.test.ts", "infra/**/*.test.ts", "server/**/*.test.ts", "shared/**/*.test.ts", "ui/**/*.test.ts"],
    testTimeout: 15000,
  },
});
