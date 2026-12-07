import { describe, expect, it } from "vitest";
import { fakeSession, FakeLockManager } from "../../tests/fakes/chrome-storage";
import { createPauseStore, pauseSite, type PauseRecord } from "./pause";

function makeStore(locks: FakeLockManager | null = new FakeLockManager()) {
  const session = fakeSession();
  return { session, store: createPauseStore({ area: session.area, areaName: "session", onChanged: session.onChanged, locks: locks ?? undefined }) };
}

describe("pauseSite", () => {
  it.each([
    ["https://News.Example.com:8443/a?b#c", "news.example.com"],
    ["http://192.168.0.10/x", "192.168.0.10"],
    ["file:///C:/notes.html#part", "file:///C:/notes.html"],
    ["data:text/html,hi", "data:text/html,hi"],
    ["not a url", null],
  ])("ties a pause of %s to %j", (url, site) => {
    expect(pauseSite(url)).toBe(site);
  });
});

describe("pause store", () => {
  it("records a pause per tab and raises one shared counter on every change", async () => {
    const { store } = makeStore();
    expect(await store.get(1)).toBeUndefined();
    expect(await store.seq()).toBe(0);
    expect(await store.pause(1, "a.example")).toEqual({ site: "a.example", seq: 1 });
    expect(await store.pause(2, "b.example")).toEqual({ site: "b.example", seq: 2 });
    expect(await store.get(1)).toEqual({ site: "a.example", seq: 1 });
    expect(await store.resume(1)).toBe(3);
    expect(await store.get(1)).toBeUndefined();
    expect(await store.get(2)).toEqual({ site: "b.example", seq: 2 });
    expect(await store.seq()).toBe(3);
  });

  it("changes nothing when resuming a tab that is not paused or is paused on the kept site", async () => {
    const { store, session } = makeStore();
    expect(await store.resume(7)).toBeNull();
    await store.pause(7, "a.example");
    expect(await store.resume(7, "a.example")).toBeNull();
    expect(session.data.get("pause.7")).toEqual({ site: "a.example", seq: 1 });
    expect(await store.resume(7, "b.example")).toBe(2);
  });

  it("refuses to write outside extension contexts", async () => {
    const { store } = makeStore(null);
    await expect(store.pause(1, "a.example")).rejects.toMatchObject({ code: "not-extension-context" });
  });

  it("reads damaged records as no pause", async () => {
    const { store, session } = makeStore();
    session.data.set("pause.3", { site: 4, seq: "x" });
    session.data.set("pause.seq", -2);
    expect(await store.get(3)).toBeUndefined();
    expect(await store.seq()).toBe(0);
  });

  it("tells a watcher the tab's record now and on each change of that tab only", async () => {
    const { store } = makeStore();
    const seen: (PauseRecord | undefined)[] = [];
    const unwatch = store.watch(5, (record) => seen.push(record));
    await expect.poll(() => seen.length).toBe(1);
    await store.pause(6, "other.example");
    await store.pause(5, "a.example");
    await store.resume(5);
    unwatch();
    await store.pause(5, "a.example");
    expect(seen).toEqual([undefined, { site: "a.example", seq: 2 }, undefined]);
  });
});
