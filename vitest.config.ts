import { defineConfig } from "vitest/config";
export default defineConfig({
  esbuild: { jsx:"automatic" },
  test: {
    include: ["{domain,infra,server,shared,ui,tests}/**/*.{test,spec}.{ts,tsx}"],
    setupFiles: ["tests/offline.ts"],
    maxWorkers: 2,
    testTimeout: 15000,
  },
});
