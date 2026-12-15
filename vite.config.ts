import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env["PORT"] ?? "8787";

export default defineConfig({
  root: "ui",
  plugins: [react()],
  build: {
    outDir: "../dist-ui",
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    strictPort: true,
    port: 5173,
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
    },
  },
});
