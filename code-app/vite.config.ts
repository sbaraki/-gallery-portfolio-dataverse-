import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The Power Apps player serves the app from a nested path: relative asset URLs keep the bundle portable.
// Loopback only (AGENTS.md: never expose dev resources).
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 3000,
    strictPort: true,
    fs: { allow: [".."] },
    headers: { "Cache-Control": "no-store" },
    watch: { usePolling: true, interval: 250 }
  },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 }
});
