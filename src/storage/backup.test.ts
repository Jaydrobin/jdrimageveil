import { describe, expect, it } from "vitest";
import formatV1 from "../../tests/fixtures/backup/format-v1.json";
import schemaV1 from "../../tests/fixtures/storage/schema-v1.json";
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, backupFileName, backupText, parseBackup, type BackupError } from "./backup";
import { DEFAULT_SETTINGS, defaultSnapshot, MAX_EXCEPTIONS, readStored, type Snapshot } from "./schema";

const META = { exportedAt: new Date("2026-12-08T01:23:45.678Z"), extensionVersion: "0.1.0" };

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return { revision: 5, settings: { ...DEFAULT_SETTINGS }, exceptions: ["example.com"], status: "ok", ...overrides };
}

function file(overrides: Record<string, unknown> = {}, settings: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    formatVersion: 1,
    exportedAt: META.exportedAt.toISOString(),
    extensionVersion: "0.1.0",
    settings: { ...DEFAULT_SETTINGS, ...settings },
    exceptions: ["example.com"],
    ...overrides,
  });
}

function refusal(text: string): BackupError {
  const result = parseBackup(text);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

function roundTrip(source: Snapshot) {
  const text = backupText(source, META);
  if (text === null) throw new Error("not exportable");
  const result = parseBackup(text);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return result.backup;
}

describe("export and import round trip", () => {
  it("gives back the defaults", () => {
    const back = roundTrip(snapshot({ exceptions: [] }));
    expect(back.settings).toEqual(DEFAULT_SETTINGS);
    expect(back.exceptions).toEqual([]);
  });

  it("gives back the stored schema version 1 fixture", () => {
    const stored = readStored(schemaV1);
    const back = roundTrip(stored);
    expect(back.settings).toEqual(stored.settings);
    expect(back.exceptions).toEqual(stored.exceptions);
  });

  it("gives back a full list of 1000 entries in stored order", () => {
    const exceptions = Array.from({ length: MAX_EXCEPTIONS }, (_, i) => (i % 2 ? `*.site${i}.example` : `host${i}.example.com`)).reverse();
    const back = roundTrip(snapshot({ exceptions }));
    expect(back.exceptions).toEqual(exceptions);
  });

  it("writes readable JSON with the format fields and no revision or schema version", () => {
    const text = backupText(snapshot({ revision: 9 }), META) ?? "";
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "settings": {\n    "enabled": true,');
    const value = JSON.parse(text);
    expect(Object.keys(value)).toEqual(["format", "formatVersion", "exportedAt", "extensionVersion", "settings", "exceptions"]);
    expect(value.format).toBe("image-veil-backup");
    expect(value.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(value.exportedAt).toBe("2026-12-08T01:23:45.678Z");
    expect(value.extensionVersion).toBe("0.1.0");
  });

  it("exports repaired data as it is in effect, and refuses data that fell back to defaults", () => {
    expect(backupText(snapshot({ status: "repaired" }), META)).not.toBeNull();
    expect(backupText(snapshot({ status: "migrated" }), META)).not.toBeNull();
    expect(backupText(defaultSnapshot("empty"), META)).not.toBeNull();
    expect(backupText(defaultSnapshot("newer"), META)).toBeNull();
    expect(backupText(defaultSnapshot("unreadable"), META)).toBeNull();
  });
});

describe("parseBackup", () => {
  it("opens the format version 1 fixture", () => {
    expect(parseBackup(JSON.stringify(formatV1))).toEqual({
      ok: true,
      backup: {
        formatVersion: 1,
        exportedAt: "2026-12-08T01:23:45.678Z",
        extensionVersion: "0.1.0",
        settings: {
          enabled: false,
          style: "solid",
          blurPx: 35,
          solidColor: "#336699",
          backgroundColor: "#102030",
          iconExemption: false,
          iconMaxPx: 96,
          previewKey: "ctrl",
        },
        exceptions: ["mail.example.com", "*.corp.example.org", "localhost", "192.168.0.10", "[::1]", "xn--bcher-kva.example"],
      },
    });
  });

  it.each([
    ["empty text", ""],
    ["cut short", file().slice(0, -10)],
    ["not JSON", "image veil"],
  ])("refuses %s as not JSON", (_name, text) => {
    expect(refusal(text)).toEqual({ reason: "not-json" });
  });

  it.each([
    ["an array", "[]"],
    ["a string", '"image-veil-backup"'],
    ["null", "null"],
    ["no format marker", file({ format: undefined })],
    ["another format", file({ format: "other-backup" })],
    ["the storage value itself", JSON.stringify(schemaV1)],
    ["no format version", file({ formatVersion: undefined })],
    ["version 0", file({ formatVersion: 0 })],
    ["version as text", file({ formatVersion: "1" })],
    ["a fractional version", file({ formatVersion: 1.5 })],
  ])("refuses %s as not a backup", (_name, text) => {
    expect(refusal(text)).toEqual({ reason: "not-backup" });
  });

  it("refuses a newer format version", () => {
    expect(refusal(file({ formatVersion: BACKUP_FORMAT_VERSION + 1 }))).toEqual({ reason: "newer-format", formatVersion: BACKUP_FORMAT_VERSION + 1 });
  });

  it("refuses missing settings, naming the field", () => {
    expect(refusal(file({ settings: undefined }))).toEqual({ reason: "missing-setting", field: "settings" });
    expect(refusal(file({ settings: [] }))).toEqual({ reason: "missing-setting", field: "settings" });
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
      delete settings[key];
      expect(refusal(file({ settings }))).toEqual({ reason: "missing-setting", field: key });
    }
  });

  it.each([
    ["enabled", "true"],
    ["style", "veil"],
    ["blurPx", 0],
    ["blurPx", 101],
    ["blurPx", 20.5],
    ["solidColor", "red"],
    ["backgroundColor", "#eee"],
    ["iconExemption", 1],
    ["iconMaxPx", 513],
    ["previewKey", "meta"],
  ])("refuses an invalid %s (%s), naming the field", (field, value) => {
    expect(refusal(file({}, { [field]: value }))).toEqual({ reason: "invalid-setting", field });
  });

  it("refuses exceptions that are not a list", () => {
    expect(refusal(file({ exceptions: undefined }))).toEqual({ reason: "invalid-exceptions" });
    expect(refusal(file({ exceptions: "example.com" }))).toEqual({ reason: "invalid-exceptions" });
  });

  it.each([
    ["*.com", "wildcard-too-broad"],
    ["ftp://files.example.com", "not-http"],
    ["example.com/path", "not-host-only"],
    ["", "empty"],
    ["a..b", "invalid"],
  ])("refuses the entry %j, naming it and why", (entry, cause) => {
    expect(refusal(file({ exceptions: ["example.com", entry] }))).toEqual({ reason: "invalid-entry", entry, cause });
  });

  it("refuses a deeply nested entry without overflowing the stack", () => {
    const deep = `${"[".repeat(200_000)}${"]".repeat(200_000)}`;
    const text = file().replace('"exceptions":["example.com"]', `"exceptions":[${deep}]`);
    expect(refusal(text)).toEqual({ reason: "invalid-entry", entry: "[]", cause: "invalid" });
  });

  it("refuses an entry that is not text", () => {
    expect(refusal(file({ exceptions: [42] }))).toEqual({ reason: "invalid-entry", entry: "42", cause: "invalid" });
    expect(refusal(file({ exceptions: [null] }))).toEqual({ reason: "invalid-entry", entry: "null", cause: "invalid" });
  });

  it("refuses more than 1000 entries after duplicates merge, and accepts 1000 with duplicates", () => {
    const many = Array.from({ length: MAX_EXCEPTIONS + 1 }, (_, i) => `host${i}.example.com`);
    expect(refusal(file({ exceptions: many }))).toEqual({ reason: "too-many-exceptions", count: MAX_EXCEPTIONS + 1 });
    const result = parseBackup(file({ exceptions: [...many.slice(0, MAX_EXCEPTIONS), "HOST0.example.com"] }));
    expect(result.ok && result.backup.exceptions.length).toBe(MAX_EXCEPTIONS);
  });

  it("normalizes entries as typed entries are and merges duplicates in first-seen order", () => {
    const result = parseBackup(file({ exceptions: ["Mail.Example.COM.", "https://mail.example.com/inbox", " *.Corp.Example.org ", "Bücher.example"] }));
    expect(result.ok && result.backup.exceptions).toEqual(["mail.example.com", "*.corp.example.org", "xn--bcher-kva.example"]);
  });

  it("lowercases colors as the store does", () => {
    const result = parseBackup(file({}, { solidColor: "#ABCDEF" }));
    expect(result.ok && result.backup.settings.solidColor).toBe("#abcdef");
  });

  it("ignores unknown fields at the root and in settings", () => {
    const result = parseBackup(file({ note: "office PC", revision: 99 }, { comment: "hand edit" }));
    expect(result.ok && result.backup.settings).toEqual(DEFAULT_SETTINGS);
  });

  it("accepts a leading byte-order mark", () => {
    expect(parseBackup(`﻿${file()}`).ok).toBe(true);
  });

  it("keeps the export time and version only when they are usable", () => {
    const result = parseBackup(file({ exportedAt: "yesterday", extensionVersion: 7 }));
    expect(result.ok && [result.backup.exportedAt, result.backup.extensionVersion]).toEqual([null, null]);
    const missing = parseBackup(file({ exportedAt: undefined, extensionVersion: "x".repeat(65) }));
    expect(missing.ok && [missing.backup.exportedAt, missing.backup.extensionVersion]).toEqual([null, null]);
  });
});

describe("backupFileName", () => {
  it("names the file by the local date", () => {
    expect(backupFileName(new Date(2026, 0, 5, 23, 59))).toBe("image-veil-backup-2026-01-05.json");
    expect(backupFileName(new Date(2026, 11, 31, 0, 0))).toBe("image-veil-backup-2026-12-31.json");
  });
});
