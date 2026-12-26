import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { parsePort } from "./shared/config";
const apiPort = parsePort(process.env["PORT"]);
export default defineConfig(({mode}) => ({
  root: "ui",
  base: mode === "pages" ? "/AnonyView/" : "/",
  plugins: [react()],
  build: {
    outDir: mode === "pages" ? "../dist-pages" : "../dist-ui",
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    strictPort: true,
    port: 5173,
    proxy: { "/api": {target: "http://127.0.0.1:" + apiPort, changeOrigin:true} },
  },
}));
