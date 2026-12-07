import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeLockManager, FakeStorageArea, settled } from "../../tests/fakes/chrome-storage";
import schemaV1 from "../../tests/fixtures/storage/schema-v1.json";
import { DEFAULT_SETTINGS, MAX_EXCEPTIONS, STORAGE_KEY, UNREADABLE_KEY, type Snapshot } from "./schema";
import { createStore, defaultStore, StorageError, type Store } from "./store";

function setup(options: { extensionContext?: boolean } = {}) {
  const area = new FakeStorageArea();
  const locks = new FakeLockManager();
  const make = (extensionContext = options.extensionContext ?? true): Store =>
    createStore({ area, areaName: "local", onChanged: area.onChanged, locks: extensionContext ? locks : undefined });
  return { area, locks, store: make(), make };
}

function code(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => "resolved",
    (error: unknown) => (error instanceof StorageError ? error.code : `other: ${String(error)}`),
  );
}

// Resolves with the snapshots a watcher has received once it has received `count` of them.
function collect(store: Store) {
  const received: Snapshot[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  const stop = store.watch((snapshot) => {
    received.push(snapshot);
    for (const waiter of waiters.filter((w) => received.length >= w.count)) waiter.resolve();
  });
  const until = (count: number) =>
    received.length >= count ? Promise.resolve(received) : new Promise<Snapshot[]>((resolve) => waiters.push({ count, resolve: () => resolve(received) }));
  return { received, until, stop };
}

describe("read", () => {
  it("gives defaults on empty storage without writing", async () => {
    const { area, store } = setup();
    expect(await store.read()).toEqual({ revision: 0, settings: DEFAULT_SETTINGS, exceptions: [], status: "empty" });
    expect(area.setCalls).toBe(0);
  });

  it("opens the schema version 1 fixture", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    expect(await store.read()).toMatchObject({ revision: 42, status: "ok", exceptions: schemaV1.exceptions, settings: schemaV1.settings });
  });

  it("leaves damaged values in storage when reading", async () => {
    const { area, store } = setup();
    const damaged = { ...schemaV1, settings: { ...schemaV1.settings, blurPx: 999 } };
    area.seed(STORAGE_KEY, damaged);
    expect(await store.read()).toMatchObject({ status: "repaired", settings: { blurPx: DEFAULT_SETTINGS.blurPx } });
    expect(area.peek(STORAGE_KEY)).toEqual(damaged);
    expect(area.setCalls).toBe(0);
  });

  it("works outside extension contexts", async () => {
    const { area, store } = setup({ extensionContext: false });
    area.seed(STORAGE_KEY, schemaV1);
    expect((await store.read()).revision).toBe(42);
  });
});

describe("writes", () => {
  it("raises the revision by one per write and stores the current schema", async () => {
    const { area, store } = setup();
    expect((await store.updateSettings({ blurPx: 5 })).revision).toBe(1);
    expect((await store.addException("Mail.Example.com")).revision).toBe(2);
    expect((await store.removeException("mail.example.com")).revision).toBe(3);
    expect(area.peek(STORAGE_KEY)).toEqual({ schemaVersion: 1, revision: 3, settings: { ...DEFAULT_SETTINGS, blurPx: 5 }, exceptions: [] });
    expect(await store.read()).toMatchObject({ revision: 3, status: "ok" });
  });

  it("continues from a stored revision", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const snapshot = await store.updateSettings({ enabled: true });
    expect(snapshot).toMatchObject({ revision: 43, settings: { ...schemaV1.settings, enabled: true }, exceptions: schemaV1.exceptions });
  });

  it("writes the repaired form on the next write", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, { ...schemaV1, settings: { ...schemaV1.settings, style: "pixelate" }, exceptions: ["ok.example.com", "*.com"] });
    await store.updateSettings({ blurPx: 2 });
    expect(area.peek(STORAGE_KEY)).toMatchObject({ revision: 43, settings: { style: "brokenIcon", blurPx: 2 }, exceptions: ["ok.example.com"] });
  });

  it("writes nothing when adding an entry already present or removing an absent one", async () => {
    const { area, store } = setup();
    await store.addException("example.com");
    expect(await store.addException("EXAMPLE.com.")).toMatchObject({ revision: 1, exceptions: ["example.com"] });
    expect(await store.removeException("other.example.com")).toMatchObject({ revision: 1 });
    expect(area.setCalls).toBe(1);
  });

  it("writes nothing for a patch that changes no value", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    expect(await store.updateSettings({})).toMatchObject({ revision: 42 });
    expect(await store.updateSettings({ blurPx: schemaV1.settings.blurPx, solidColor: schemaV1.settings.solidColor.toUpperCase() })).toMatchObject({ revision: 42 });
    expect(area.setCalls).toBe(0);
  });

  it("refuses invalid values without writing", async () => {
    const { area, store } = setup();
    expect(await code(store.updateSettings({ blurPx: 0 }))).toBe("invalid-value");
    expect(await code(store.updateSettings({ style: "pixelate" } as never))).toBe("invalid-value");
    expect(await code(store.updateSettings({ unknown: 1 } as never))).toBe("invalid-value");
    expect(await code(store.addException("*.com"))).toBe("invalid-value");
    expect(await code(store.addException(""))).toBe("invalid-value");
    expect(area.setCalls).toBe(0);
  });

  it("refuses an add past the entry limit", async () => {
    const { area, store } = setup();
    const full = Array.from({ length: MAX_EXCEPTIONS }, (_, i) => `h${i}.example.com`);
    area.seed(STORAGE_KEY, { ...schemaV1, exceptions: full });
    expect(await code(store.addException("one-more.example.com"))).toBe("too-many-exceptions");
    expect(await store.addException("h0.example.com")).toMatchObject({ revision: 42 });
    expect(area.setCalls).toBe(0);
  });

  it("refuses every write outside extension contexts", async () => {
    const { area, store } = setup({ extensionContext: false });
    expect(await code(store.updateSettings({ blurPx: 5 }))).toBe("not-extension-context");
    expect(await code(store.addException("example.com"))).toBe("not-extension-context");
    expect(await code(store.removeException("example.com"))).toBe("not-extension-context");
    expect(await code(store.replace({ settings: DEFAULT_SETTINGS, exceptions: [] }, { expectedRevision: 0 }))).toBe("not-extension-context");
    expect(area.setCalls).toBe(0);
  });

  it("passes a failed set on as write-failed and changes nothing", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    area.failNextSet = new Error("QUOTA_BYTES quota exceeded");
    expect(await code(store.updateSettings({ blurPx: 5 }))).toBe("write-failed");
    expect(area.peek(STORAGE_KEY)).toEqual(schemaV1);
    expect((await store.updateSettings({ blurPx: 5 })).revision).toBe(43);
  });
});

describe("newer schema version", () => {
  it("runs on defaults and refuses every write, leaving the data as it was", async () => {
    const { area, store } = setup();
    const newer = { ...schemaV1, schemaVersion: 2, settings: { ...schemaV1.settings, newField: 1 } };
    area.seed(STORAGE_KEY, newer);
    expect(await store.read()).toEqual({ revision: 0, settings: DEFAULT_SETTINGS, exceptions: [], status: "newer" });
    expect(await code(store.updateSettings({ blurPx: 5 }))).toBe("newer-schema");
    expect(await code(store.addException("example.com"))).toBe("newer-schema");
    expect(await code(store.removeException("mail.example.com"))).toBe("newer-schema");
    expect(await code(store.replace({ settings: DEFAULT_SETTINGS, exceptions: [] }, { expectedRevision: 0 }))).toBe("newer-schema");
    expect(area.peek(STORAGE_KEY)).toEqual(newer);
    expect(area.setCalls).toBe(0);
  });
});

describe("unreadable data", () => {
  it.each([["garbage"], [[1, 2]], [{ settings: {} }], [null]])("keeps raw value %j aside on the first write", async (raw) => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, raw);
    expect((await store.read()).status).toBe("unreadable");
    expect(area.peek(STORAGE_KEY)).toEqual(raw);
    const snapshot = await store.addException("example.com");
    expect(snapshot).toEqual({ revision: 1, settings: DEFAULT_SETTINGS, exceptions: ["example.com"], status: "ok" });
    expect(area.peek(UNREADABLE_KEY)).toEqual(raw);
    expect(area.setCalls).toBe(1);
    await store.addException("second.example.com");
    expect(area.peek(UNREADABLE_KEY)).toEqual(raw);
  });
});

describe("concurrent writes", () => {
  it("keeps every change from two contexts writing at once", async () => {
    const { area, make } = setup();
    const popup = make();
    const options = make();
    const results = await Promise.all([
      popup.addException("a.example.com"),
      options.addException("b.example.com"),
      options.updateSettings({ blurPx: 7 }),
      popup.updateSettings({ enabled: false }),
      popup.removeException("a.example.com"),
      options.addException("c.example.com"),
    ]);
    expect(results.map((s) => s.revision)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(area.peek(STORAGE_KEY)).toEqual({
      schemaVersion: 1,
      revision: 6,
      settings: { ...DEFAULT_SETTINGS, blurPx: 7, enabled: false },
      exceptions: ["b.example.com", "c.example.com"],
    });
  });

  it("keeps the lock usable after a failed write", async () => {
    const { store } = setup();
    const results = await Promise.all([code(store.updateSettings({ blurPx: -1 })), store.updateSettings({ blurPx: 3 })]);
    expect(results[0]).toBe("invalid-value");
    expect(results[1]).toMatchObject({ revision: 1, settings: { blurPx: 3 } });
  });

  it("refuses a replace based on a stale revision and writes nothing", async () => {
    const { area, make } = setup();
    const importer = make();
    const popup = make();
    const seen = await importer.read();
    await popup.addException("kept.example.com");
    const replaced = importer.replace({ settings: { ...DEFAULT_SETTINGS, blurPx: 9 }, exceptions: ["imported.example.com"] }, { expectedRevision: seen.revision });
    expect(await code(replaced)).toBe("stale-revision");
    expect(area.peek(STORAGE_KEY)).toMatchObject({ revision: 1, exceptions: ["kept.example.com"], settings: DEFAULT_SETTINGS });
  });

  it("replaces everything when the revision still matches", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const snapshot = await store.replace({ settings: { ...DEFAULT_SETTINGS, blurPx: 9 }, exceptions: ["Imported.example.com", "imported.example.com"] }, { expectedRevision: 42 });
    expect(snapshot).toEqual({ revision: 43, settings: { ...DEFAULT_SETTINGS, blurPx: 9 }, exceptions: ["imported.example.com"], status: "ok" });
  });

  it("refuses a replace with invalid data", async () => {
    const { area, store } = setup();
    expect(await code(store.replace({ settings: { ...DEFAULT_SETTINGS, blurPx: 0 }, exceptions: [] }, { expectedRevision: 0 }))).toBe("invalid-value");
    expect(await code(store.replace({ settings: DEFAULT_SETTINGS, exceptions: ["*.com"] }, { expectedRevision: 0 }))).toBe("invalid-value");
    const tooMany = Array.from({ length: MAX_EXCEPTIONS + 1 }, (_, i) => `h${i}.example.com`);
    expect(await code(store.replace({ settings: DEFAULT_SETTINGS, exceptions: tooMany }, { expectedRevision: 0 }))).toBe("too-many-exceptions");
    expect(area.setCalls).toBe(0);
  });
});

describe("watch", () => {
  it("delivers the initial snapshot and then every change from another context", async () => {
    const { area, make } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const contentScript = make(false);
    const popup = make();
    const watcher = collect(contentScript);
    await watcher.until(1);
    await popup.addException("new.example.com");
    await popup.updateSettings({ enabled: true });
    const received = await watcher.until(3);
    expect(received.map((s) => [s.revision, s.status])).toEqual([
      [42, "ok"],
      [43, "ok"],
      [44, "ok"],
    ]);
    expect(received[1]?.exceptions).toContain("new.example.com");
    expect(received[2]?.settings.enabled).toBe(true);
  });

  it("drops an initial read that a change event overtook", async () => {
    const { area, make } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    area.pauseGets();
    const watcher = collect(make(false));
    // A store's write would wait on the held get too, so the change is set directly as another context would.
    area.set({ [STORAGE_KEY]: { ...schemaV1, revision: 43, exceptions: ["newer.example.com"] } });
    area.releaseGets();
    await settled();
    expect(watcher.received.map((s) => s.revision)).toEqual([43]);
    expect(watcher.received[0]?.exceptions).toEqual(["newer.example.com"]);
  });

  it("drops late change events that the initial read already reflects", async () => {
    const { area, make } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const popup = make();
    area.pauseEvents();
    await popup.addException("added.example.com");
    await popup.removeException("added.example.com");
    const watcher = collect(make(false));
    await watcher.until(1);
    area.releaseEvents();
    await popup.updateSettings({ blurPx: 3 });
    expect(watcher.received.map((s) => s.revision)).toEqual([44, 45]);
    expect(watcher.received.every((s) => !s.exceptions.includes("added.example.com"))).toBe(true);
  });

  it("delivers a valid write after damaged data even with a lower revision", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const watcher = collect(store);
    await watcher.until(1);
    await area.set({ [STORAGE_KEY]: "garbage" });
    await store.addException("example.com");
    expect(watcher.received.map((s) => [s.revision, s.status])).toEqual([
      [42, "ok"],
      [0, "unreadable"],
      [1, "ok"],
    ]);
  });

  it("delivers removal of the key as defaults", async () => {
    const { area, store } = setup();
    area.seed(STORAGE_KEY, schemaV1);
    const watcher = collect(store);
    await watcher.until(1);
    area.remove(STORAGE_KEY);
    expect((await watcher.until(2))[1]).toEqual({ revision: 0, settings: DEFAULT_SETTINGS, exceptions: [], status: "empty" });
  });

  it("delivers damaged and newer values with their status", async () => {
    const { area, store } = setup();
    const watcher = collect(store);
    await watcher.until(1);
    area.set({ [STORAGE_KEY]: "garbage" });
    area.set({ [STORAGE_KEY]: { ...schemaV1, schemaVersion: 5 } });
    expect((await watcher.until(3)).map((s) => s.status)).toEqual(["empty", "unreadable", "newer"]);
  });

  it("ignores other keys and other storage areas", async () => {
    const { area, store } = setup();
    const watcher = collect(store);
    await watcher.until(1);
    await area.set({ other: 1 });
    area.emit({ [STORAGE_KEY]: { newValue: schemaV1 } }, "sync");
    area.emit({ [STORAGE_KEY]: { newValue: schemaV1 } }, "session");
    await area.set({ [STORAGE_KEY]: { ...schemaV1, revision: 1 } });
    expect(watcher.received.map((s) => s.revision)).toEqual([0, 1]);
  });

  it("stops delivering and removes its listener after unsubscribing", async () => {
    const { area, store } = setup();
    const watcher = collect(store);
    await watcher.until(1);
    watcher.stop();
    expect(area.onChanged.listenerCount()).toBe(0);
    await store.addException("example.com");
    expect(watcher.received).toHaveLength(1);
  });

  it("delivers nothing when unsubscribed before the initial read returns", async () => {
    const { area, store } = setup();
    area.pauseGets();
    const watcher = collect(store);
    watcher.stop();
    area.releaseGets();
    await settled();
    expect(watcher.received).toHaveLength(0);
  });

  it("reports a failed initial read and keeps delivering later changes", async () => {
    const { area, store } = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = Object.assign(Object.create(area) as FakeStorageArea, { get: () => Promise.reject(new Error("broken")) });
    const watcher = collect(createStore({ area: failing, areaName: "local", onChanged: area.onChanged, locks: undefined }));
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    await store.addException("example.com");
    expect(watcher.received.map((s) => s.revision)).toEqual([1]);
    error.mockRestore();
  });
});

describe("defaultStore", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubBrowser(protocol: string | undefined, withLocks = true) {
    const area = new FakeStorageArea();
    const locks = new FakeLockManager();
    vi.stubGlobal("chrome", { storage: { local: area, onChanged: area.onChanged } });
    vi.stubGlobal("location", protocol === undefined ? undefined : { protocol });
    vi.stubGlobal("navigator", withLocks ? { locks: { request: (name: string, callback: (lock: unknown) => Promise<unknown>) => locks.request(name, () => callback({ name })) } } : {});
    return area;
  }

  it("writes from extension pages and the service worker", async () => {
    const area = stubBrowser("chrome-extension:");
    expect(await defaultStore().addException("example.com")).toMatchObject({ revision: 1 });
    expect(area.peek(STORAGE_KEY)).toMatchObject({ exceptions: ["example.com"] });
  });

  it.each([["https:"], ["http:"], ["file:"], [undefined]])("refuses writes where the page scheme is %s", async (protocol) => {
    const area = stubBrowser(protocol);
    const store = defaultStore();
    expect(await code(store.addException("example.com"))).toBe("not-extension-context");
    expect(area.setCalls).toBe(0);
    area.seed(STORAGE_KEY, schemaV1);
    expect((await store.read()).revision).toBe(42);
  });

  it("refuses writes when Web Locks are missing", async () => {
    stubBrowser("chrome-extension:", false);
    expect(await code(defaultStore().addException("example.com"))).toBe("not-extension-context");
  });
});
