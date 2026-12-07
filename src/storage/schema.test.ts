import { describe, expect, it } from "vitest";
import schemaV1 from "../../tests/fixtures/storage/schema-v1.json";
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  MAX_EXCEPTIONS,
  readStored,
  SCHEMA_VERSION,
  toStored,
  validateExceptions,
  validateSettings,
} from "./schema";

const DEFAULTS = { revision: 0, settings: { ...DEFAULT_SETTINGS }, exceptions: [] };

function validV1(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { schemaVersion: 1, revision: 3, settings: { ...DEFAULT_SETTINGS }, exceptions: ["example.com"], ...overrides };
}

describe("readStored", () => {
  it("gives defaults when nothing is stored", () => {
    expect(readStored(undefined)).toEqual({ ...DEFAULTS, status: "empty" });
  });

  it("keeps a solid color stored under the earlier default", () => {
    const read = readStored(validV1({ settings: { ...DEFAULT_SETTINGS, solidColor: "#9e9e9e" } }));
    expect(read.status).toBe("ok");
    expect(read.settings.solidColor).toBe("#9e9e9e");
  });

  it("keeps hiding on with no exceptions by default", () => {
    expect(DEFAULT_SETTINGS.enabled).toBe(true);
    expect(readStored(undefined).exceptions).toEqual([]);
  });

  it("opens the schema version 1 fixture", () => {
    expect(readStored(schemaV1)).toEqual({
      revision: 42,
      settings: {
        enabled: false,
        style: "blur",
        blurPx: 35,
        solidColor: "#336699",
        backgroundColor: "#102030",
        iconExemption: false,
        iconMaxPx: 96,
        previewKey: "shift",
      },
      exceptions: ["mail.example.com", "*.corp.example.org", "localhost", "192.168.0.10", "[::1]", "xn--bcher-kva.example"],
      status: "ok",
    });
  });

  it("reads back what toStored writes", () => {
    const stored = toStored(7, { ...DEFAULT_SETTINGS, blurPx: 9 }, ["a.example.com"]);
    expect(stored.schemaVersion).toBe(SCHEMA_VERSION);
    expect(readStored(JSON.parse(JSON.stringify(stored)))).toEqual({
      revision: 7,
      settings: { ...DEFAULT_SETTINGS, blurPx: 9 },
      exceptions: ["a.example.com"],
      status: "ok",
    });
  });

  it.each([["a string"], [42], [null], [true], [["schemaVersion", 1]], [{}], [{ schemaVersion: "1" }], [{ schemaVersion: 0 }], [{ schemaVersion: -1 }], [{ schemaVersion: 1.5 }], [{ schemaVersion: Number.MAX_SAFE_INTEGER + 1 }]])(
    "treats root value %j as unreadable",
    (raw) => {
      expect(readStored(raw)).toEqual({ ...DEFAULTS, status: "unreadable" });
    },
  );

  it.each([[2], [99]])("runs on defaults for newer schema version %i", (schemaVersion) => {
    expect(readStored(validV1({ schemaVersion }))).toEqual({ ...DEFAULTS, status: "newer" });
  });

  const badFields: [keyof typeof DEFAULT_SETTINGS, unknown][] = [
    ["enabled", "false"],
    ["enabled", 0],
    ["style", "pixelate"],
    ["style", null],
    ["blurPx", 0],
    ["blurPx", 101],
    ["blurPx", 2.5],
    ["blurPx", "20"],
    ["blurPx", Number.NaN],
    ["solidColor", "red"],
    ["solidColor", "#fff"],
    ["solidColor", "#12345g"],
    ["backgroundColor", 0xffffff],
    ["iconExemption", "yes"],
    ["iconMaxPx", 0],
    ["iconMaxPx", 513],
    ["iconMaxPx", -48],
    ["previewKey", "meta"],
    ["previewKey", "Alt"],
  ];
  it.each(badFields)("falls back on %s = %j alone", (key, value) => {
    const settings = { ...DEFAULT_SETTINGS, blurPx: 33, previewKey: "ctrl", [key]: value };
    const expected = { ...DEFAULT_SETTINGS, blurPx: 33, previewKey: "ctrl", [key]: DEFAULT_SETTINGS[key] };
    expect(readStored(validV1({ settings }))).toEqual({ revision: 3, settings: expected, exceptions: ["example.com"], status: "repaired" });
  });

  it("accepts boundary values", () => {
    for (const settings of [
      { ...DEFAULT_SETTINGS, blurPx: 1, iconMaxPx: 1 },
      { ...DEFAULT_SETTINGS, blurPx: 100, iconMaxPx: 512 },
    ]) {
      expect(readStored(validV1({ settings })).status).toBe("ok");
    }
  });

  it("lowercases colors and reports the repair", () => {
    const result = readStored(validV1({ settings: { ...DEFAULT_SETTINGS, solidColor: "#ABCDEF" } }));
    expect(result.settings.solidColor).toBe("#abcdef");
    expect(result.status).toBe("repaired");
  });

  it("drops unknown fields", () => {
    const result = readStored(validV1({ extra: 1, settings: { ...DEFAULT_SETTINGS, theme: "dark" } }));
    expect(result.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.status).toBe("repaired");
  });

  it("gives default settings when settings is not an object", () => {
    for (const settings of [undefined, null, "x", []]) {
      expect(readStored(validV1({ settings }))).toEqual({ revision: 3, settings: DEFAULT_SETTINGS, exceptions: ["example.com"], status: "repaired" });
    }
  });

  it.each([[-1], [1.5], ["3"], [null], [undefined]])("uses revision 0 for revision %j", (revision) => {
    expect(readStored(validV1({ revision }))).toMatchObject({ revision: 0, status: "repaired" });
  });

  it("drops damaged, unnormalized and repeated exception entries", () => {
    const exceptions = ["a.example.com", "A.example.com", "a.example.com", "*.com", "", 7, null, "b.example.com.", "*.c.example.com"];
    expect(readStored(validV1({ exceptions }))).toMatchObject({ exceptions: ["a.example.com", "*.c.example.com"], status: "repaired" });
  });

  it("gives no exceptions when the list is not an array", () => {
    for (const exceptions of [undefined, "example.com", { 0: "example.com" }]) {
      expect(readStored(validV1({ exceptions }))).toMatchObject({ exceptions: [], status: "repaired" });
    }
  });

  it("keeps at most the first MAX_EXCEPTIONS entries", () => {
    const exceptions = Array.from({ length: MAX_EXCEPTIONS + 5 }, (_, i) => `h${i}.example.com`);
    const result = readStored(validV1({ exceptions }));
    expect(result.exceptions).toEqual(exceptions.slice(0, MAX_EXCEPTIONS));
    expect(result.status).toBe("repaired");
  });

  it("does not change the value it reads", () => {
    const raw = validV1({ settings: { ...DEFAULT_SETTINGS, blurPx: 500 }, exceptions: ["X.example.com"] });
    const copy = JSON.parse(JSON.stringify(raw));
    readStored(raw);
    expect(raw).toEqual(copy);
  });
});

describe("applySettingsPatch", () => {
  it("changes only the given fields", () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { blurPx: 5, solidColor: "#AABBCC" })).toEqual({ ...DEFAULT_SETTINGS, blurPx: 5, solidColor: "#aabbcc" });
  });

  it.each([[{ blurPx: 0 }], [{ style: "pixelate" }], [{ unknown: true }], [null], ["x"], [[]]])("refuses %j", (patch) => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, patch)).toBe("invalid-value");
  });
});

describe("validateSettings", () => {
  it("accepts complete settings", () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, enabled: false })).toEqual({ ...DEFAULT_SETTINGS, enabled: false });
  });

  it("refuses fields that are only inherited", () => {
    expect(validateSettings(Object.create({ ...DEFAULT_SETTINGS }))).toBe("invalid-value");
  });

  it("refuses missing fields", () => {
    const { blurPx: _, ...partial } = DEFAULT_SETTINGS;
    expect(validateSettings(partial)).toBe("invalid-value");
  });
});

describe("validateExceptions", () => {
  it("normalizes and drops repeats", () => {
    expect(validateExceptions(["Example.com", "example.com.", "*.Corp.example.org"])).toEqual(["example.com", "*.corp.example.org"]);
  });

  it.each([[["*.com"]], [["ok.example.com", 3]], ["example.com"], [null]])("refuses %j", (value) => {
    expect(validateExceptions(value)).toBe("invalid-value");
  });

  it("refuses more than MAX_EXCEPTIONS entries", () => {
    const list = Array.from({ length: MAX_EXCEPTIONS + 1 }, (_, i) => `h${i}.example.com`);
    expect(validateExceptions(list)).toBe("too-many-exceptions");
    expect(validateExceptions(list.slice(0, MAX_EXCEPTIONS))).toHaveLength(MAX_EXCEPTIONS);
  });
});
