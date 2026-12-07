import { normalizeExceptionInput } from "./exceptions";
import {
  applySettingsPatch,
  defaultSnapshot,
  MAX_EXCEPTIONS,
  readStored,
  STORAGE_KEY,
  toStored,
  UNREADABLE_KEY,
  validateExceptions,
  validateSettings,
  type Settings,
  type Snapshot,
} from "./schema";

export type StorageErrorCode =
  | "not-extension-context"
  | "newer-schema"
  | "stale-revision"
  | "invalid-value"
  | "too-many-exceptions"
  | "write-failed";

export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = "StorageError";
  }
}

export type StorageChanges = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface ChangeEventLike {
  addListener(listener: (changes: StorageChanges, areaName: string) => void): void;
  removeListener(listener: (changes: StorageChanges, areaName: string) => void): void;
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export interface StoreDeps {
  area: StorageAreaLike;
  areaName: string;
  onChanged: ChangeEventLike;
  // Undefined outside extension contexts: a content script's locks belong to the page's origin
  // and would not exclude the popup or the options page.
  locks: LockManagerLike | undefined;
}

export interface Store {
  read(): Promise<Snapshot>;
  watch(listener: (snapshot: Snapshot) => void): () => void;
  updateSettings(patch: Partial<Settings>): Promise<Snapshot>;
  addException(input: string): Promise<Snapshot>;
  removeException(entry: string): Promise<Snapshot>;
  replace(data: { settings: Settings; exceptions: string[] }, options: { expectedRevision: number }): Promise<Snapshot>;
}

export const LOCK_NAME = "imageVeil.storage";

const REVISIONLESS: ReadonlySet<Snapshot["status"]> = new Set(["empty", "unreadable", "newer"]);

type Change = { settings: Settings; exceptions: string[] } | null;

export function createStore(deps: StoreDeps): Store {
  async function readRaw(): Promise<unknown> {
    return (await deps.area.get(STORAGE_KEY))[STORAGE_KEY];
  }

  async function read(): Promise<Snapshot> {
    return readStored(await readRaw());
  }

  // The lock spans get, change and set: chrome.storage has no compare-and-set, so without it two
  // writers that read the same revision would lose one change.
  function write(change: (current: Snapshot) => Change): Promise<Snapshot> {
    const locks = deps.locks;
    if (locks === undefined) return Promise.reject(new StorageError("not-extension-context"));
    return locks.request(LOCK_NAME, async () => {
      const raw = await readRaw();
      const current = readStored(raw);
      if (current.status === "newer") throw new StorageError("newer-schema");
      const next = change(current);
      if (next === null) return current;
      const revision = current.revision + 1;
      const items: Record<string, unknown> = { [STORAGE_KEY]: toStored(revision, next.settings, next.exceptions) };
      if (current.status === "unreadable") items[UNREADABLE_KEY] = raw;
      try {
        await deps.area.set(items);
      } catch (error) {
        throw new StorageError("write-failed", error instanceof Error ? error.message : String(error));
      }
      return { revision, settings: { ...next.settings }, exceptions: [...next.exceptions], status: "ok" };
    });
  }

  function watch(listener: (snapshot: Snapshot) => void): () => void {
    let active = true;
    // A get() can already reflect writes whose change events arrive after it, so anything not
    // newer than what was delivered is stale. Snapshots that fall back to defaults carry no
    // revision and restart the count, since the next valid write starts again from 1.
    let lastRevision = -1;
    const deliver = (snapshot: Snapshot) => {
      if (!active) return;
      if (REVISIONLESS.has(snapshot.status)) lastRevision = -1;
      else if (snapshot.revision <= lastRevision) return;
      else lastRevision = snapshot.revision;
      listener(snapshot);
    };
    let changeSeen = false;
    const onChange = (changes: StorageChanges, areaName: string) => {
      const change = changes[STORAGE_KEY];
      if (areaName !== deps.areaName || change === undefined) return;
      changeSeen = true;
      deliver("newValue" in change ? readStored(change.newValue) : defaultSnapshot("empty"));
    };
    deps.onChanged.addListener(onChange);
    read().then(
      (snapshot) => {
        // A change event that came first is at least as new as this read, even when the read
        // carries no revision to compare.
        if (!changeSeen) deliver(snapshot);
      },
      (error: unknown) => console.error("Image Veil: reading settings failed", error),
    );
    return () => {
      active = false;
      deps.onChanged.removeListener(onChange);
    };
  }

  return {
    read,
    watch,

    updateSettings(patch) {
      return write((current) => {
        const settings = applySettingsPatch(current.settings, patch);
        if (typeof settings === "string") throw new StorageError(settings);
        const unchanged = (Object.keys(settings) as (keyof Settings)[]).every((key) => settings[key] === current.settings[key]);
        if (unchanged) return null;
        return { settings, exceptions: current.exceptions };
      });
    },

    addException(input) {
      return write((current) => {
        const result = normalizeExceptionInput(input);
        if (!result.ok) throw new StorageError("invalid-value", result.reason);
        if (current.exceptions.includes(result.entry)) return null;
        if (current.exceptions.length >= MAX_EXCEPTIONS) throw new StorageError("too-many-exceptions");
        return { settings: current.settings, exceptions: [...current.exceptions, result.entry] };
      });
    },

    removeException(entry) {
      return write((current) => {
        if (!current.exceptions.includes(entry)) return null;
        return { settings: current.settings, exceptions: current.exceptions.filter((kept) => kept !== entry) };
      });
    },

    replace(data, options) {
      return write((current) => {
        if (current.revision !== options.expectedRevision) throw new StorageError("stale-revision");
        const settings = validateSettings(data.settings);
        if (typeof settings === "string") throw new StorageError(settings);
        const exceptions = validateExceptions(data.exceptions);
        if (typeof exceptions === "string") throw new StorageError(exceptions);
        return { settings, exceptions };
      });
    },
  };
}

export function defaultStore(): Store {
  const locks = globalThis.navigator?.locks;
  // Content scripts see the page's location; only extension pages and the service worker see this scheme.
  const extensionContext = globalThis.location?.protocol === "chrome-extension:";
  return createStore({
    area: chrome.storage.local,
    areaName: "local",
    onChanged: chrome.storage.onChanged,
    locks:
      extensionContext && locks !== undefined
        ? { request: (name, callback) => locks.request(name, () => callback()) }
        : undefined,
  });
}
