import { exceptionEntryForUrl } from "./exceptions";
import { LOCK_NAME, StorageError, type ChangeEventLike, type LockManagerLike, type StorageChanges } from "./store";

// Tab pause records (D-042, D-043) live in chrome.storage.session: one key per paused tab, cleared
// with the browser session. Only extension pages and the service worker can reach that area; content
// scripts ask the service worker instead.
export const PAUSE_PREFIX = "pause.";
const SEQ_KEY = "pause.seq";

export interface PauseRecord {
  site: string;
  seq: number;
}

export interface SessionAreaLike {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

export interface PauseStoreDeps {
  area: SessionAreaLike;
  areaName: string;
  onChanged: ChangeEventLike;
  locks: LockManagerLike | undefined;
}

export interface PauseStore {
  get(tabId: number): Promise<PauseRecord | undefined>;
  // The record and the counter from one read, so an answer built from them is ordered against notices.
  state(tabId: number): Promise<{ record: PauseRecord | undefined; seq: number }>;
  // Each change raises one counter shared by all tabs, so a frame can order what it hears.
  pause(tabId: number, site: string): Promise<PauseRecord>;
  // Removes the record unless it is for keepSite; gives the new counter, or null when nothing changed.
  resume(tabId: number, keepSite?: string): Promise<number | null>;
  watch(tabId: number, listener: (record: PauseRecord | undefined) => void): () => void;
}

// What a pause is tied to: the host of a website (a reload or a link within the host keeps the pause),
// otherwise the address without its fragment (any navigation ends it).
export function pauseSite(url: string): string | null {
  const host = exceptionEntryForUrl(url);
  if (host !== null) return host;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

function keyOf(tabId: number): string {
  return `${PAUSE_PREFIX}${tabId}`;
}

function readRecord(value: unknown): PauseRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { site, seq } = value as Partial<PauseRecord>;
  return typeof site === "string" && Number.isSafeInteger(seq) ? { site, seq: seq as number } : undefined;
}

function readSeq(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0;
}

export function createPauseStore(deps: PauseStoreDeps): PauseStore {
  function locked<T>(run: () => Promise<T>): Promise<T> {
    if (deps.locks === undefined) return Promise.reject(new StorageError("not-extension-context"));
    return deps.locks.request(LOCK_NAME, run);
  }

  async function get(tabId: number): Promise<PauseRecord | undefined> {
    return readRecord((await deps.area.get([keyOf(tabId)]))[keyOf(tabId)]);
  }

  async function state(tabId: number): Promise<{ record: PauseRecord | undefined; seq: number }> {
    const found = await deps.area.get([keyOf(tabId), SEQ_KEY]);
    return { record: readRecord(found[keyOf(tabId)]), seq: readSeq(found[SEQ_KEY]) };
  }

  async function seq(): Promise<number> {
    return readSeq((await deps.area.get([SEQ_KEY]))[SEQ_KEY]);
  }

  return {
    get,
    state,
    pause(tabId, site) {
      return locked(async () => {
        const record = { site, seq: (await seq()) + 1 };
        await deps.area.set({ [keyOf(tabId)]: record, [SEQ_KEY]: record.seq });
        return record;
      });
    },
    resume(tabId, keepSite) {
      return locked(async () => {
        const record = await get(tabId);
        if (record === undefined || record.site === keepSite) return null;
        const next = (await seq()) + 1;
        await deps.area.set({ [SEQ_KEY]: next });
        await deps.area.remove([keyOf(tabId)]);
        return next;
      });
    },
    watch(tabId, listener) {
      let active = true;
      let changeSeen = false;
      const onChange = (changes: StorageChanges, areaName: string) => {
        const change = changes[keyOf(tabId)];
        if (!active || areaName !== deps.areaName || change === undefined) return;
        changeSeen = true;
        listener(readRecord(change.newValue));
      };
      deps.onChanged.addListener(onChange);
      void get(tabId).then((record) => {
        if (active && !changeSeen) listener(record);
      });
      return () => {
        active = false;
        deps.onChanged.removeListener(onChange);
      };
    },
  };
}

export function defaultPauseStore(): PauseStore {
  const locks = globalThis.navigator?.locks;
  const extensionContext = globalThis.location?.protocol === "chrome-extension:";
  return createPauseStore({
    area: chrome.storage.session,
    areaName: "session",
    onChanged: chrome.storage.onChanged,
    locks:
      extensionContext && locks !== undefined
        ? { request: (name, callback) => locks.request(name, () => callback()) }
        : undefined,
  });
}
