import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit tests (pnpm test): pure logic only, no database, storage or provider calls.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${path.resolve(import.meta.dirname, "src")}/` },
      // Server modules import "server-only", which throws outside React's server build; tests run them directly.
      { find: /^server-only$/, replacement: path.resolve(import.meta.dirname, "node_modules/server-only/empty.js") },
    ],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
