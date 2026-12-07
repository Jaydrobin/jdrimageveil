import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 5_000,
    // Without this Vitest replaces CSS imports, ?raw included, with an empty string.
    css: { include: [/\.css(\?raw)?$/] },
  },
});
