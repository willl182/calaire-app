import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    globals: true,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "convex/**/*.test.ts", "scripts/**/*.test.mjs"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    passWithNoTests: true,
    // F4: secreto compartido Next↔Convex de `archivos` (solo para tests).
    env: { ARCHIVOS_SERVER_SECRET: "secreto-de-pruebas-archivos-0123456789" },
  },
});
