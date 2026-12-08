import { describe, expect, it } from "vitest";
import { readText } from "../../tests/files.mjs";

const version = (path: string) => (JSON.parse(readText(path)) as { version: string }).version;

// Chrome shows the manifest's version; the package files carry the same so a build names one release.
describe("release version", () => {
  it("is the same in the manifest and the package files", () => {
    const manifest = version("src/manifest.json");
    expect(manifest).toMatch(/^\d+\.\d+\.\d+$/);
    expect(version("package.json")).toBe(manifest);
    expect(version("package-lock.json")).toBe(manifest);
    const lock = JSON.parse(readText("package-lock.json")) as { packages: Record<string, { version?: string }> };
    expect(lock.packages[""]?.version).toBe(manifest);
  });
});
