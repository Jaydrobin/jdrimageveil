import type { SessionAreaLike } from "../../src/storage/pause";
import type { ChangeEventLike, LockManagerLike, StorageAreaLike, StorageChanges } from "../../src/storage/store";

type ChangeListener = (changes: StorageChanges, areaName: string) => void;

// Chrome stores values as JSON, so a stored object never shares identity with the caller's.
function copy<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value));
}

// In-memory chrome.storage.local: each set() applies all its keys at once, then fires one
// onChanged event with oldValue and newValue per key.
export class FakeStorageArea implements StorageAreaLike {
  readonly onChanged: ChangeEventLike & { listenerCount(): number };
  private readonly data = new Map<string, unknown>();
  private readonly listeners = new Set<ChangeListener>();
  private readonly pendingGets: (() => void)[] = [];
  private holdGets = false;
  private heldEvents: StorageChanges[] | undefined;
  setCalls = 0;
  failNextSet: Error | undefined;

  constructor(readonly areaName = "local") {
    const listeners = this.listeners;
    this.onChanged = {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
      listenerCount: () => listeners.size,
    };
  }

  async get(key: string): Promise<Record<string, unknown>> {
    if (this.holdGets) await new Promise<void>((resolve) => this.pendingGets.push(resolve));
    return this.data.has(key) ? { [key]: copy(this.data.get(key)) } : {};
  }

  async set(items: Record<string, unknown>): Promise<void> {
    this.setCalls++;
    if (this.failNextSet) {
      const error = this.failNextSet;
      this.failNextSet = undefined;
      throw error;
    }
    const changes: StorageChanges = {};
    for (const [key, value] of Object.entries(items)) {
      changes[key] = { oldValue: copy(this.data.get(key)), newValue: copy(value) };
      this.data.set(key, copy(value));
    }
    this.emit(changes);
  }

  // Test helpers below bypass the API: they stand for data left by earlier versions or other tools.
  seed(key: string, value: unknown): void {
    this.data.set(key, copy(value));
  }

  peek(key: string): unknown {
    return copy(this.data.get(key));
  }

  remove(key: string): void {
    const oldValue = this.data.get(key);
    this.data.delete(key);
    this.emit({ [key]: { oldValue: copy(oldValue) } });
  }

  emit(changes: StorageChanges, areaName = this.areaName): void {
    if (this.heldEvents && areaName === this.areaName) {
      this.heldEvents.push(changes);
      return;
    }
    for (const listener of [...this.listeners]) listener(changes, areaName);
  }

  pauseGets(): void {
    this.holdGets = true;
  }

  releaseGets(): void {
    this.holdGets = false;
    for (const resolve of this.pendingGets.splice(0)) resolve();
  }

  // Chrome answers get() and delivers change events over separate channels, so a get can
  // already reflect writes whose events have not arrived yet.
  pauseEvents(): void {
    this.heldEvents = [];
  }

  releaseEvents(): void {
    const held = this.heldEvents ?? [];
    this.heldEvents = undefined;
    for (const changes of held) this.emit(changes);
  }
}

// The fakes settle only through promises, never timers, so one macrotask turn means every
// pending get, set, event and callback has run.
export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0)); // fixed-wait: no completion marker exists for "nothing was delivered"
}

// Exclusive locks in one process, granted in request order, as navigator.locks does per name.
export class FakeLockManager implements LockManagerLike {
  private readonly tails = new Map<string, Promise<unknown>>();

  request<T>(name: string, callback: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(name) ?? Promise.resolve();
    const result = previous.then(callback, callback);
    this.tails.set(
      name,
      result.catch(() => undefined),
    );
    return result;
  }
}

type Listener = (changes: StorageChanges, areaName: string) => void;

// In-memory chrome.storage.session with change events.
export function fakeSession() {
  const data = new Map<string, unknown>();
  const listeners = new Set<Listener>();
  const emit = (changes: StorageChanges) => listeners.forEach((listener) => listener(changes, "session"));
  const area: SessionAreaLike = {
    async get(keys) {
      return Object.fromEntries(keys.filter((key) => data.has(key)).map((key) => [key, structuredClone(data.get(key))]));
    },
    async set(items) {
      const changes: StorageChanges = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: data.get(key), newValue: structuredClone(value) };
        data.set(key, structuredClone(value));
      }
      emit(changes);
    },
    async remove(keys) {
      const changes: StorageChanges = {};
      for (const key of keys) {
        if (!data.has(key)) continue;
        changes[key] = { oldValue: data.get(key) };
        data.delete(key);
      }
      emit(changes);
    },
  };
  return { area, data, onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) } };
}
