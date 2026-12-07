import { defineConfig } from "vitest/config";

// Slow tests start Chromium with the built extension (dist/), one file at a time.
export default defineConfig({
  test: {
    include: ["tests/browser/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
