/// <reference types="vitest" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // `correcto` is linked from typescript/ as TypeScript source plus a wasm file.
  server: { fs: { allow: ["../../.."] } },
  optimizeDeps: { exclude: ["correcto"] },
  test: { environment: "node" },
});
