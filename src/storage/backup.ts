import { normalizeExceptionInput, type ExceptionInputError } from "./exceptions";
import { applySettingsPatch, DEFAULT_SETTINGS, MAX_EXCEPTIONS, type Settings, type Snapshot } from "./schema";

export const BACKUP_FORMAT = "image-veil-backup";
// The file's own version, apart from the storage schemaVersion (D-050): files already saved on
// users' PCs are a promise, while the stored value may change shape without the file changing.
export const BACKUP_FORMAT_VERSION = 1;
export const MAX_BACKUP_BYTES = 1_048_576;

export interface BackupData {
  settings: Settings;
  exceptions: string[];
}

export interface ParsedBackup extends BackupData {
  formatVersion: number;
  exportedAt: string | null;
  extensionVersion: string | null;
}

export type BackupError =
  | { reason: "too-large" }
  | { reason: "read-failed" }
  | { reason: "not-json" }
  | { reason: "not-backup" }
  | { reason: "newer-format"; formatVersion: number }
  | { reason: "missing-setting"; field: string }
  | { reason: "invalid-setting"; field: string }
  | { reason: "invalid-exceptions" }
  | { reason: "invalid-entry"; entry: string; cause: ExceptionInputError }
  | { reason: "too-many-exceptions"; count: number };

export type BackupParseResult = { ok: true; backup: ParsedBackup } | { ok: false; error: BackupError };

// Migration n turns format n data into format n + 1 data. Shipped migrations are never changed;
// each one keeps the fixture of its source version opening (tests/fixtures/backup/).
const FORMAT_MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {};

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];
const MAX_VERSION_TEXT = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const fail = (error: BackupError): BackupParseResult => ({ ok: false, error });

// Stored data that fell back to defaults must not become a file: importing it later would
// overwrite real settings with defaults.
export function backupText(snapshot: Snapshot, meta: { exportedAt: Date; extensionVersion: string }): string | null {
  if (snapshot.status === "newer" || snapshot.status === "unreadable") return null;
  const file = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: meta.exportedAt.toISOString(),
    extensionVersion: meta.extensionVersion,
    settings: { ...snapshot.settings },
    exceptions: [...snapshot.exceptions],
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function backupFileName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `image-veil-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

function readSettings(value: unknown): Settings | BackupError {
  if (!isRecord(value)) return { reason: "missing-setting", field: "settings" };
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of SETTING_KEYS) {
    if (!Object.hasOwn(value, key)) return { reason: "missing-setting", field: key };
    const patched = applySettingsPatch(DEFAULT_SETTINGS, { [key]: value[key] });
    if (typeof patched === "string") return { reason: "invalid-setting", field: key };
    (settings as Record<string, unknown>)[key] = patched[key];
  }
  return settings;
}

// Not JSON.stringify: it recurses, and a deeply nested value in a small file overflows the stack.
function describeValue(value: unknown): string {
  if (Array.isArray(value)) return "[]";
  if (typeof value === "object" && value !== null) return "{}";
  return String(value);
}

function readExceptions(value: unknown): string[] | BackupError {
  if (!Array.isArray(value)) return { reason: "invalid-exceptions" };
  const kept = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") return { reason: "invalid-entry", entry: describeValue(entry), cause: "invalid" };
    const result = normalizeExceptionInput(entry);
    if (!result.ok) return { reason: "invalid-entry", entry, cause: result.reason };
    kept.add(result.entry);
  }
  if (kept.size > MAX_EXCEPTIONS) return { reason: "too-many-exceptions", count: kept.size };
  return [...kept];
}

// The whole file is refused at the first problem (D-052): an import asks for the stored data to
// equal the file, and a partly applied file would leave a state the user never saw.
export function parseBackup(text: string): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text.startsWith("﻿") ? text.slice(1) : text);
  } catch {
    return fail({ reason: "not-json" });
  }
  if (!isRecord(raw) || raw.format !== BACKUP_FORMAT) return fail({ reason: "not-backup" });
  const version = raw.formatVersion;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) return fail({ reason: "not-backup" });
  if (version > BACKUP_FORMAT_VERSION) return fail({ reason: "newer-format", formatVersion: version });

  let data = raw;
  for (let from = version; from < BACKUP_FORMAT_VERSION; from++) {
    const migrate = FORMAT_MIGRATIONS[from];
    if (migrate === undefined) return fail({ reason: "not-backup" });
    data = migrate(data);
  }

  const settings = readSettings(data.settings);
  if ("reason" in settings) return fail(settings);
  const exceptions = readExceptions(data.exceptions);
  if ("reason" in exceptions) return fail(exceptions);
  const exportedAt = typeof raw.exportedAt === "string" && Number.isFinite(Date.parse(raw.exportedAt)) ? raw.exportedAt : null;
  const extensionVersion =
    typeof raw.extensionVersion === "string" && raw.extensionVersion !== "" && raw.extensionVersion.length <= MAX_VERSION_TEXT
      ? raw.extensionVersion
      : null;
  return { ok: true, backup: { formatVersion: version, exportedAt, extensionVersion, settings, exceptions } };
}
