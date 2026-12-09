import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "convex/**/*.test.ts", "scripts/**/*.test.mjs"],
    exclude: ["tests/e2e/**", "node_modules/**"],
    passWithNoTests: true,
    // F4: secreto compartido Next↔Convex de `archivos` (solo para tests).
    env: { ARCHIVOS_SERVER_SECRET: "secreto-de-pruebas-archivos-0123456789" },
  },
});
