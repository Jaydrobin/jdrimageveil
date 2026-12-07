import { isNormalizedExceptionEntry, normalizeExceptionInput } from "./exceptions";

export const STORAGE_KEY = "imageVeil";
export const UNREADABLE_KEY = "imageVeil.unreadable";
export const SCHEMA_VERSION = 1;
export const MAX_EXCEPTIONS = 1000;

export type HidingStyle = "brokenIcon" | "blur" | "solid";
export type PreviewKey = "alt" | "ctrl" | "shift";

export interface Settings {
  enabled: boolean;
  style: HidingStyle;
  blurPx: number;
  solidColor: string;
  backgroundColor: string;
  iconExemption: boolean;
  iconMaxPx: number;
  previewKey: PreviewKey;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  enabled: true,
  style: "brokenIcon",
  blurPx: 20,
  solidColor: "#9e9e9e",
  backgroundColor: "#eeeeee",
  iconExemption: true,
  iconMaxPx: 48,
  previewKey: "alt",
});

export type ReadStatus = "empty" | "ok" | "repaired" | "migrated" | "unreadable" | "newer";

export interface Snapshot {
  revision: number;
  settings: Settings;
  exceptions: string[];
  status: ReadStatus;
}

export interface StoredData {
  schemaVersion: number;
  revision: number;
  settings: Settings;
  exceptions: string[];
}

type FieldReader<T> = (value: unknown) => T | undefined;

const bool: FieldReader<boolean> = (value) => (typeof value === "boolean" ? value : undefined);

const oneOf =
  <T extends string>(...choices: T[]): FieldReader<T> =>
  (value) =>
    choices.includes(value as T) ? (value as T) : undefined;

const intIn =
  (min: number, max: number): FieldReader<number> =>
  (value) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : undefined;

const color: FieldReader<string> = (value) =>
  typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : undefined;

const SETTING_READERS: { [K in keyof Settings]: FieldReader<Settings[K]> } = {
  enabled: bool,
  style: oneOf("brokenIcon", "blur", "solid"),
  blurPx: intIn(1, 100),
  solidColor: color,
  backgroundColor: color,
  iconExemption: bool,
  iconMaxPx: intIn(1, 512),
  previewKey: oneOf("alt", "ctrl", "shift"),
};

const SETTING_KEYS = Object.keys(SETTING_READERS) as (keyof Settings)[];
const ROOT_KEYS = ["schemaVersion", "revision", "settings", "exceptions"];

// Migration n turns schema n data into schema n + 1 data. Shipped migrations are never changed;
// each one keeps the fixture of its source version opening (tests/fixtures/storage/).
const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function defaultSnapshot(status: ReadStatus): Snapshot {
  return { revision: 0, settings: { ...DEFAULT_SETTINGS }, exceptions: [], status };
}

function readSettings(value: unknown): { settings: Settings; repaired: boolean } {
  const source = isRecord(value) ? value : {};
  let repaired = !isRecord(value) || Object.keys(source).some((key) => !(SETTING_KEYS as string[]).includes(key));
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of SETTING_KEYS) {
    const read = SETTING_READERS[key](source[key]);
    if (read === undefined || read !== source[key]) repaired = true;
    if (read !== undefined) (settings as Record<string, unknown>)[key] = read;
  }
  return { settings, repaired };
}

function readExceptions(value: unknown): { exceptions: string[]; repaired: boolean } {
  if (!Array.isArray(value)) return { exceptions: [], repaired: true };
  const kept = new Set<string>();
  for (const entry of value) {
    if (kept.size < MAX_EXCEPTIONS && isNormalizedExceptionEntry(entry)) kept.add(entry);
  }
  return { exceptions: [...kept], repaired: kept.size !== value.length };
}

// Pure: reading never writes back. Damaged parts fall back on their own; the caller decides
// whether a write may follow (see the status).
export function readStored(raw: unknown): Snapshot {
  if (raw === undefined) return defaultSnapshot("empty");
  if (!isRecord(raw)) return defaultSnapshot("unreadable");
  const version = raw.schemaVersion;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1) return defaultSnapshot("unreadable");
  if (version > SCHEMA_VERSION) return defaultSnapshot("newer");

  let data = raw;
  for (let from = version; from < SCHEMA_VERSION; from++) {
    const migrate = MIGRATIONS[from];
    if (migrate === undefined) return defaultSnapshot("unreadable");
    data = migrate(data);
  }

  const revisionValid = Number.isSafeInteger(data.revision) && (data.revision as number) >= 0;
  const settings = readSettings(data.settings);
  const exceptions = readExceptions(data.exceptions);
  const repaired =
    !revisionValid || settings.repaired || exceptions.repaired || Object.keys(data).some((key) => !ROOT_KEYS.includes(key));
  return {
    revision: revisionValid ? (data.revision as number) : 0,
    settings: settings.settings,
    exceptions: exceptions.exceptions,
    status: version < SCHEMA_VERSION ? "migrated" : repaired ? "repaired" : "ok",
  };
}

export function toStored(revision: number, settings: Settings, exceptions: string[]): StoredData {
  return { schemaVersion: SCHEMA_VERSION, revision, settings: { ...settings }, exceptions: [...exceptions] };
}

export type ValidationError = "invalid-value" | "too-many-exceptions";

export function applySettingsPatch(current: Settings, patch: unknown): Settings | ValidationError {
  if (!isRecord(patch)) return "invalid-value";
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (!(SETTING_KEYS as string[]).includes(key)) return "invalid-value";
    const read = SETTING_READERS[key as keyof Settings](value);
    if (read === undefined) return "invalid-value";
    (next as Record<string, unknown>)[key] = read;
  }
  return next;
}

export function validateSettings(value: unknown): Settings | ValidationError {
  if (!isRecord(value) || SETTING_KEYS.some((key) => !(key in value))) return "invalid-value";
  return applySettingsPatch(DEFAULT_SETTINGS, value);
}

// Normalizes typed or imported entries and drops repeats; any entry that does not normalize fails the whole list.
export function validateExceptions(value: unknown): string[] | ValidationError {
  if (!Array.isArray(value)) return "invalid-value";
  const kept = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") return "invalid-value";
    const result = normalizeExceptionInput(entry);
    if (!result.ok) return "invalid-value";
    kept.add(result.entry);
  }
  return kept.size > MAX_EXCEPTIONS ? "too-many-exceptions" : [...kept];
}
