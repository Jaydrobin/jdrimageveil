import { describe, expect, it } from "vitest";
import { applySettingsPatch, DEFAULT_SETTINGS } from "../storage/schema";
import { alreadyListed, BLUR_RANGE, displayOrder, ICON_MAX_RANGE, parseWholeNumber } from "./model";

describe("options model", () => {
  it("sorts entries by domain with the exact host before its wildcard", () => {
    expect(displayOrder(["zeta.test", "*.example.com", "intra.example.com", "example.com", "*.alpha.test"])).toEqual([
      "*.alpha.test",
      "example.com",
      "*.example.com",
      "intra.example.com",
      "zeta.test",
    ]);
  });

  it.each([
    ["48", 48],
    [" 1 ", 1],
    ["512", 512],
    ["0", null],
    ["513", null],
    ["4.5", null],
    ["-3", null],
    ["", null],
    ["1e2", null],
  ])("reads %j as %s", (text, expected) => {
    expect(parseWholeNumber(text, ICON_MAX_RANGE)).toBe(expected);
  });

  it("uses the ranges the stored settings accept", () => {
    for (const [key, range] of [["blurPx", BLUR_RANGE], ["iconMaxPx", ICON_MAX_RANGE]] as const) {
      expect(applySettingsPatch(DEFAULT_SETTINGS, { [key]: range.min })).not.toBe("invalid-value");
      expect(applySettingsPatch(DEFAULT_SETTINGS, { [key]: range.max })).not.toBe("invalid-value");
      expect(applySettingsPatch(DEFAULT_SETTINGS, { [key]: range.min - 1 })).toBe("invalid-value");
      expect(applySettingsPatch(DEFAULT_SETTINGS, { [key]: range.max + 1 })).toBe("invalid-value");
    }
  });

  it("finds the listed entry typed input normalizes to", () => {
    expect(alreadyListed("  https://Intra.Example.com/x ", ["intra.example.com"])).toBe("intra.example.com");
    expect(alreadyListed("*.Example.com", ["*.example.com"])).toBe("*.example.com");
    expect(alreadyListed("example.com", ["*.example.com"])).toBeNull();
    expect(alreadyListed("not a host", ["example.com"])).toBeNull();
  });
});
