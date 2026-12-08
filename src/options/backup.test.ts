import { describe, expect, it } from "vitest";
import { FakeLockManager, FakeStorageArea } from "../../tests/fakes/chrome-storage";
import formatV1 from "../../tests/fixtures/backup/format-v1.json";
import schemaV1 from "../../tests/fixtures/storage/schema-v1.json";
import { BACKUP_FORMAT_VERSION, MAX_BACKUP_BYTES, type BackupError } from "../storage/backup";
import { DEFAULT_SETTINGS, MAX_EXCEPTIONS, STORAGE_KEY, UNREADABLE_KEY } from "../storage/schema";
import { createStore, StorageError } from "../storage/store";
import { applyImport, backupErrorText, importPreview, readBackupFile, settingValueText, type PickedFile } from "./backup";

const EMPTY = Symbol("nothing stored");

function setup(stored: unknown = schemaV1) {
  const area = new FakeStorageArea();
  if (stored !== EMPTY) area.seed(STORAGE_KEY, stored);
  const store = createStore({ area, areaName: "local", onChanged: area.onChanged, locks: new FakeLockManager() });
  return { area, store };
}

function picked(content: string, size = new TextEncoder().encode(content).length): PickedFile & { reads: number } {
  const file = {
    size,
    reads: 0,
    async text() {
      file.reads++;
      return content;
    },
  };
  return file;
}

const validFile = JSON.stringify(formatV1);

async function previewOf(store: ReturnType<typeof setup>["store"], content = validFile) {
  const result = await readBackupFile(picked(content));
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.error)}`);
  return importPreview(await store.read(), result.backup);
}

describe("readBackupFile", () => {
  it("refuses a file over 1 MiB without reading it", async () => {
    const file = picked(validFile, MAX_BACKUP_BYTES + 1);
    expect(await readBackupFile(file)).toEqual({ ok: false, error: { reason: "too-large" } });
    expect(file.reads).toBe(0);
  });

  it("reads a file of exactly 1 MiB", async () => {
    const result = await readBackupFile(picked(validFile, MAX_BACKUP_BYTES));
    expect(result.ok).toBe(true);
  });

  it("reports a file the browser cannot read", async () => {
    const file: PickedFile = { size: 10, text: () => Promise.reject(new Error("NotReadableError")) };
    expect(await readBackupFile(file)).toEqual({ ok: false, error: { reason: "read-failed" } });
  });
});

describe("refused files", () => {
  const settingsWithout = (key: string) => {
    const settings: Record<string, unknown> = { ...formatV1.settings };
    delete settings[key];
    return settings;
  };
  // Nothing is written for these because the page offers no import without a preview; the slow
  // test (tests/browser/backup.test.ts) checks the stored value stays byte-for-byte the same.
  it.each<[string, string, BackupError]>([
    ["corrupt JSON", validFile.slice(0, validFile.length / 2), { reason: "not-json" }],
    ["a missing setting", JSON.stringify({ ...formatV1, settings: settingsWithout("iconMaxPx") }), { reason: "missing-setting", field: "iconMaxPx" }],
    ["an unknown version", JSON.stringify({ ...formatV1, formatVersion: "one" }), { reason: "not-backup" }],
    ["a newer version", JSON.stringify({ ...formatV1, formatVersion: BACKUP_FORMAT_VERSION + 1 }), { reason: "newer-format", formatVersion: BACKUP_FORMAT_VERSION + 1 }],
    ["a bad entry", JSON.stringify({ ...formatV1, exceptions: ["*.com"] }), { reason: "invalid-entry", entry: "*.com", cause: "wildcard-too-broad" }],
    [
      "too many entries",
      JSON.stringify({ ...formatV1, exceptions: Array.from({ length: MAX_EXCEPTIONS + 1 }, (_, i) => `h${i}.example.com`) }),
      { reason: "too-many-exceptions", count: MAX_EXCEPTIONS + 1 },
    ],
  ])("%s is refused with its reason", async (_name, content, error) => {
    expect(await readBackupFile(picked(content))).toEqual({ ok: false, error });
  });
});

describe("importPreview", () => {
  it("lists changed settings and the entries added and removed", async () => {
    const { store } = setup();
    const preview = await previewOf(store);
    expect(preview.revision).toBe(42);
    // schema-v1: blur 35 #336699 #102030, no icon exemption, 96 px, shift, hiding off.
    expect(preview.settings).toEqual([
      { key: "style", from: "blur", to: "solid" },
      { key: "previewKey", from: "shift", to: "ctrl" },
    ]);
    expect(preview.removed).toEqual([]);
    expect(preview.added).toEqual([]);
    expect(preview.unchanged).toBe(false);
  });

  it("shows removed entries in stored order and added entries in file order", async () => {
    const { store } = setup({ ...schemaV1, exceptions: ["keep.example.com", "gone.example.com", "*.old.example.org"] });
    const preview = await previewOf(store, JSON.stringify({ ...formatV1, exceptions: ["new.example.com", "keep.example.com", "*.add.example.org"] }));
    expect(preview.removed).toEqual(["gone.example.com", "*.old.example.org"]);
    expect(preview.added).toEqual(["new.example.com", "*.add.example.org"]);
  });

  it("is unchanged when the file holds the stored settings and entries", async () => {
    const { store } = setup();
    const preview = await previewOf(store, JSON.stringify({ ...formatV1, settings: schemaV1.settings, exceptions: [...schemaV1.exceptions].reverse() }));
    expect(preview.unchanged).toBe(true);
  });
});

describe("applyImport", () => {
  it("replaces every setting and the whole list, one revision up", async () => {
    const { area, store } = setup({ ...schemaV1, exceptions: ["gone.example.com"] });
    await applyImport(store, await previewOf(store));
    const after = await store.read();
    expect(after.revision).toBe(43);
    expect(after.settings).toEqual(formatV1.settings);
    expect(after.exceptions).toEqual(formatV1.exceptions);
    expect(area.setCalls).toBe(1);
  });

  it("restores into empty storage, as on a new PC", async () => {
    const { store } = setup(EMPTY);
    await applyImport(store, await previewOf(store));
    const after = await store.read();
    expect(after.revision).toBe(1);
    expect(after.settings).toEqual(formatV1.settings);
  });

  it("writes nothing when the stored data changed after the preview, then applies a recomputed preview", async () => {
    const { area, store } = setup();
    const stale = await previewOf(store);
    await store.addException("late.example.com");
    const before = JSON.stringify(area.peek(STORAGE_KEY));
    const error = await applyImport(store, stale).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe("stale-revision");
    expect(JSON.stringify(area.peek(STORAGE_KEY))).toBe(before);

    const fresh = await previewOf(store);
    expect(fresh.removed).toEqual(["late.example.com"]);
    await applyImport(store, fresh);
    expect((await store.read()).exceptions).toEqual(formatV1.exceptions);
  });

  it("keeps unreadable stored data aside when importing over it", async () => {
    const { area, store } = setup("damaged");
    await applyImport(store, await previewOf(store));
    expect(area.peek(UNREADABLE_KEY)).toBe("damaged");
    expect((await store.read()).settings).toEqual(formatV1.settings);
  });

  it("is refused while a newer build's data is stored", async () => {
    const { area, store } = setup({ ...schemaV1, schemaVersion: 99 });
    const preview = await previewOf(store);
    await expect(applyImport(store, preview)).rejects.toMatchObject({ code: "newer-schema" });
    expect(area.setCalls).toBe(0);
  });
});

describe("texts", () => {
  it.each<[BackupError, unknown]>([
    [{ reason: "too-large" }, { key: "backupTooLarge", args: [1] }],
    [{ reason: "read-failed" }, { key: "backupReadFailed", args: [] }],
    [{ reason: "not-json" }, { key: "backupNotJson", args: [] }],
    [{ reason: "not-backup" }, { key: "backupNotBackup", args: [] }],
    [{ reason: "newer-format", formatVersion: 2 }, { key: "backupNewerFormat", args: [2] }],
    [{ reason: "missing-setting", field: "blurPx" }, { key: "backupMissingSetting", args: ["blurPx"] }],
    [{ reason: "invalid-setting", field: "style" }, { key: "backupInvalidSetting", args: ["style"] }],
    [{ reason: "invalid-exceptions" }, { key: "backupInvalidExceptions", args: [] }],
    [
      { reason: "invalid-entry", entry: "*.com", cause: "wildcard-too-broad" },
      { nested: "backupInvalidEntry", entry: { key: "backupEntry", args: ["*.com"] }, inner: { key: "inputWildcardTooBroad", args: [] } },
    ],
    [{ reason: "too-many-exceptions", count: 1001 }, { key: "backupTooManyExceptions", args: [1001, MAX_EXCEPTIONS] }],
  ])("maps %j", (error, expected) => {
    expect(backupErrorText(error)).toEqual(expected);
  });

  it("shows the start of a long entry without splitting a character", () => {
    const long = backupErrorText({ reason: "invalid-entry", entry: "x".repeat(500), cause: "invalid" });
    expect("nested" in long && long.entry).toEqual({ key: "backupEntryShortened", args: ["x".repeat(80)] });
    const emoji = backupErrorText({ reason: "invalid-entry", entry: "😀".repeat(81), cause: "invalid" });
    expect("nested" in emoji && emoji.entry).toEqual({ key: "backupEntryShortened", args: ["😀".repeat(80)] });
  });

  it("shows values as the controls do", () => {
    expect(settingValueText({ key: "enabled", from: true, to: false }, "to")).toEqual({ key: "backupValueOff", args: [] });
    expect(settingValueText({ key: "style", from: "brokenIcon", to: "blur" }, "from")).toEqual({ key: "optionsStyleBrokenIcon", args: [] });
    expect(settingValueText({ key: "blurPx", from: 20, to: 35 }, "to")).toEqual({ key: "backupValuePx", args: [35] });
    expect(settingValueText({ key: "solidColor", from: DEFAULT_SETTINGS.solidColor, to: "#336699" }, "to")).toEqual({ raw: "#336699" });
    expect(settingValueText({ key: "previewKey", from: "alt", to: "ctrl" }, "to")).toEqual({ key: "keyCtrl", args: [] });
  });
});
