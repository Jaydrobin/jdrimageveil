import { MAX_BACKUP_BYTES, parseBackup, type BackupError, type BackupParseResult, type ParsedBackup } from "../storage/backup";
import { MAX_EXCEPTIONS, type Settings, type Snapshot } from "../storage/schema";
import type { Store } from "../storage/store";
import { inputErrorText, type Text } from "../ui/errors";
import type { MessageKey } from "../ui/i18n";

export interface PickedFile {
  size: number;
  text(): Promise<string>;
}

// The size is known before reading, so an oversized file is never read into memory.
export async function readBackupFile(file: PickedFile): Promise<BackupParseResult> {
  if (file.size > MAX_BACKUP_BYTES) return { ok: false, error: { reason: "too-large" } };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, error: { reason: "read-failed" } };
  }
  return parseBackup(text);
}

export type SettingChange = { [K in keyof Settings]: { key: K; from: Settings[K]; to: Settings[K] } }[keyof Settings];

export interface ImportPreview {
  // The revision the preview was computed from; the import applies only while it is still stored.
  revision: number;
  backup: ParsedBackup;
  settings: SettingChange[];
  added: string[];
  removed: string[];
  unchanged: boolean;
}

export function importPreview(current: Snapshot, backup: ParsedBackup): ImportPreview {
  const settings = (Object.keys(backup.settings) as (keyof Settings)[])
    .filter((key) => backup.settings[key] !== current.settings[key])
    .map((key) => ({ key, from: current.settings[key], to: backup.settings[key] }) as SettingChange);
  const before = new Set(current.exceptions);
  const after = new Set(backup.exceptions);
  const added = backup.exceptions.filter((entry) => !before.has(entry));
  const removed = current.exceptions.filter((entry) => !after.has(entry));
  return {
    revision: current.revision,
    backup,
    settings,
    added,
    removed,
    unchanged: settings.length === 0 && added.length === 0 && removed.length === 0,
  };
}

export function applyImport(store: Store, preview: ImportPreview): Promise<Snapshot> {
  const { settings, exceptions } = preview.backup;
  return store.replace({ settings, exceptions }, { expectedRevision: preview.revision });
}

const MIB = 1_048_576;
// A pasted entry can be as long as the file; the message shows its start, cut between characters.
const ENTRY_SHOWN = 80;

export type BackupMessage = Text | { nested: MessageKey; inner: Text; entry: Text };

function entryText(entry: string): Text {
  const characters = Array.from(entry);
  return characters.length > ENTRY_SHOWN
    ? { key: "backupEntryShortened", args: [characters.slice(0, ENTRY_SHOWN).join("")] }
    : { key: "backupEntry", args: [entry] };
}

export function backupErrorText(error: BackupError): BackupMessage {
  switch (error.reason) {
    case "too-large":
      return { key: "backupTooLarge", args: [MAX_BACKUP_BYTES / MIB] };
    case "read-failed":
      return { key: "backupReadFailed", args: [] };
    case "not-json":
      return { key: "backupNotJson", args: [] };
    case "not-backup":
      return { key: "backupNotBackup", args: [] };
    case "newer-format":
      return { key: "backupNewerFormat", args: [error.formatVersion] };
    case "missing-setting":
      return { key: "backupMissingSetting", args: [error.field] };
    case "invalid-setting":
      return { key: "backupInvalidSetting", args: [error.field] };
    case "invalid-exceptions":
      return { key: "backupInvalidExceptions", args: [] };
    case "invalid-entry":
      return { nested: "backupInvalidEntry", inner: inputErrorText(error.cause), entry: entryText(error.entry) };
    case "too-many-exceptions":
      return { key: "backupTooManyExceptions", args: [error.count, MAX_EXCEPTIONS] };
  }
}

export const SETTING_NAMES: Record<keyof Settings, MessageKey> = {
  enabled: "backupFieldEnabled",
  style: "backupFieldStyle",
  blurPx: "backupFieldBlurPx",
  solidColor: "backupFieldSolidColor",
  backgroundColor: "backupFieldBackgroundColor",
  iconExemption: "backupFieldIconExemption",
  iconMaxPx: "backupFieldIconMaxPx",
  previewKey: "backupFieldPreviewKey",
};

const STYLE_NAMES: Record<Settings["style"], MessageKey> = {
  brokenIcon: "optionsStyleBrokenIcon",
  blur: "optionsStyleBlur",
  solid: "optionsStyleSolid",
};

const KEY_NAMES: Record<Settings["previewKey"], MessageKey> = { alt: "keyAlt", ctrl: "keyCtrl", shift: "keyShift" };

// A value as the controls of the page show it; colors stay as their hex code.
export function settingValueText(change: SettingChange, side: "from" | "to"): Text | { raw: string } {
  const value = change[side];
  switch (change.key) {
    case "enabled":
    case "iconExemption":
      return { key: value ? "backupValueOn" : "backupValueOff", args: [] };
    case "style":
      return { key: STYLE_NAMES[value as Settings["style"]], args: [] };
    case "previewKey":
      return { key: KEY_NAMES[value as Settings["previewKey"]], args: [] };
    case "blurPx":
    case "iconMaxPx":
      return { key: "backupValuePx", args: [value as number] };
    case "solidColor":
    case "backgroundColor":
      return { raw: value as string };
  }
}
