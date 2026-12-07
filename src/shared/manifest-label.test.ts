import { describe, expect, it } from "vitest";
import { manifestLabel } from "./manifest-label";

describe("manifestLabel", () => {
  it("joins name and version", () => {
    expect(manifestLabel({ name: "Image Veil", version: "0.0.1" })).toBe("Image Veil 0.0.1");
  });
});
