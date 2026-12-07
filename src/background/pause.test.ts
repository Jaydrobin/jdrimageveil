import { describe, expect, it } from "vitest";
import { fakeSession, FakeLockManager, FakeStorageArea } from "../../tests/fakes/chrome-storage";
import type { PauseQuery } from "../shared/messages";
import { createPauseStore } from "../storage/pause";
import { createStore } from "../storage/store";
import { runCommand, TOGGLE_HIDING, TOGGLE_TAB_PAUSE } from "./commands";
import { createPauseService } from "./pause";
import { routeMessage } from "./router";

function setup(where: Record<number, string> = {}) {
  const locks = new FakeLockManager();
  const session = fakeSession();
  const store = createPauseStore({ area: session.area, areaName: "session", onChanged: session.onChanged, locks });
  const sent: { tabId: number; message: unknown; frameId?: number }[] = [];
  const badges: string[] = [];
  const service = createPauseService({
    store,
    async sendToTab(tabId, message, frameId) {
      sent.push({ tabId, message, frameId });
      if (frameId === 0) {
        const url = where[tabId];
        if (url === undefined) throw new Error("Could not establish connection. Receiving end does not exist.");
        return { url };
      }
      return undefined;
    },
    showPaused: (tabId, paused) => badges.push(`${tabId}:${paused}`),
  });
  return { store, service, sent, badges, locks };
}

const query = (topUrl: string): PauseQuery => ({ type: "pause?", topUrl });

describe("pause service", () => {
  it("pauses a tab, tells its frames, and answers its frames on the same host", async () => {
    const { service, sent, badges } = setup();
    await service.set(4, true, "https://www.example.com/a");
    expect(sent).toEqual([{ tabId: 4, message: { type: "pause", paused: true, seq: 1, site: "www.example.com" }, frameId: undefined }]);
    expect(badges).toEqual(["4:true"]);
    expect(await service.answer(query("https://www.example.com/next"), 4, 0)).toEqual({ paused: true, seq: 1 });
    expect(await service.answer(query("https://www.example.com/"), 4, 9)).toEqual({ paused: true, seq: 1 });
    expect(await service.answer(query("https://www.example.com/"), 5, 0)).toEqual({ paused: false, seq: 1 });
    // The top frame's answer sets the badge again, since Chrome clears it on navigation.
    expect(badges).toEqual(["4:true", "4:true"]);
  });

  it("ends the pause when the top document is on another host, not when a child frame is", async () => {
    const { service, store, badges } = setup();
    await service.set(4, true, "https://a.example/");
    expect(await service.answer(query("https://b.example/"), 4, 3)).toEqual({ paused: false, seq: 1 });
    expect(await store.get(4)).toEqual({ site: "a.example", seq: 1 });
    expect(await service.answer(query("https://b.example/"), 4, 0)).toEqual({ paused: false, seq: 2 });
    expect(await store.get(4)).toBeUndefined();
    expect(badges).toEqual(["4:true", "4:false"]);
    expect(await service.answer(query("https://a.example/"), 4, 0)).toEqual({ paused: false, seq: 2 });
  });

  it("orders its answer before a pause that lands while it reads", async () => {
    const session = fakeSession();
    let during: (() => Promise<void>) | null = null;
    const area = {
      ...session.area,
      async get(keys: string[]) {
        const found = await session.area.get(keys);
        const run = during;
        during = null;
        if (run !== null) await run();
        return found;
      },
    };
    const store = createPauseStore({ area, areaName: "session", onChanged: session.onChanged, locks: new FakeLockManager() });
    const notices: unknown[] = [];
    const service = createPauseService({
      store,
      async sendToTab(_tabId, message) {
        notices.push(message);
      },
      showPaused() {},
    });
    during = () => service.set(4, true, "https://a.example/");
    const answer = await service.answer(query("https://a.example/"), 4, 0);
    expect(notices).toEqual([{ type: "pause", paused: true, seq: 1, site: "a.example" }]);
    // A frame keeps whichever state carries the higher seq, so the pause must win in either order.
    expect(answer).toEqual({ paused: false, seq: 0 });
  });

  it("resumes a tab and tells its frames with a higher seq", async () => {
    const { service, sent } = setup();
    await service.set(4, true, "https://a.example/");
    await service.set(4, false, "");
    expect(sent.at(-1)).toEqual({ tabId: 4, message: { type: "pause", paused: false, seq: 2 }, frameId: undefined });
    sent.length = 0;
    await service.set(4, false, "");
    expect(sent).toEqual([]);
  });

  it("ends the pause of a tab that loaded a page with no content script or on another host", async () => {
    const where: Record<number, string> = { 4: "https://a.example/next", 5: "https://b.example/" };
    const { service, store, sent, badges } = setup(where);
    await service.set(4, true, "https://a.example/");
    await service.set(5, true, "https://a.example/");
    await service.set(6, true, "https://a.example/");
    sent.length = 0;
    badges.length = 0;
    await service.check(4);
    await service.check(5);
    await service.check(6);
    await service.check(7);
    expect(await store.get(4)).toEqual({ site: "a.example", seq: 1 });
    expect(await store.get(5)).toBeUndefined();
    expect(await store.get(6)).toBeUndefined();
    expect(sent.filter((each) => each.frameId === undefined)).toEqual([
      { tabId: 5, message: { type: "pause", paused: false, seq: 4 }, frameId: undefined },
      { tabId: 6, message: { type: "pause", paused: false, seq: 5 }, frameId: undefined },
    ]);
    expect(badges).toEqual(["5:false", "6:false"]);
    // A tab that is not paused is not asked.
    expect(sent.some((each) => each.tabId === 7)).toBe(false);
  });

  it("ties a page that is not a website to its address", async () => {
    const { service } = setup();
    await service.set(2, true, "file:///C:/a.html#x");
    expect(await service.answer(query("file:///C:/a.html"), 2, 0)).toMatchObject({ paused: true });
    expect(await service.answer(query("file:///C:/b.html"), 2, 0)).toMatchObject({ paused: false });
  });

  it("toggles from the shortcut by asking the tab's top frame where it is", async () => {
    const { service, store, sent } = setup({ 4: "https://a.example/x" });
    await service.toggle(4);
    expect(sent[0]).toEqual({ tabId: 4, message: { type: "where" }, frameId: 0 });
    expect(await store.get(4)).toEqual({ site: "a.example", seq: 1 });
    await service.toggle(4);
    expect(await store.get(4)).toBeUndefined();
  });

  it("leaves a tab with no content script alone", async () => {
    const { service, store } = setup();
    await service.toggle(8);
    expect(await store.state(8)).toEqual({ record: undefined, seq: 0 });
  });

  it("forgets a closed tab", async () => {
    const { service, store } = setup();
    await service.set(4, true, "https://a.example/");
    await service.forget(4);
    expect(await store.get(4)).toBeUndefined();
  });
});

describe("commands", () => {
  it("toggles global hiding and the current tab's pause", async () => {
    const { service, store: pauses } = setup({ 4: "https://a.example/" });
    const area = new FakeStorageArea();
    const store = createStore({ area, areaName: "local", onChanged: area.onChanged, locks: new FakeLockManager() });
    await runCommand(TOGGLE_HIDING, 4, store, service);
    expect((await store.read()).settings.enabled).toBe(false);
    await runCommand(TOGGLE_HIDING, 4, store, service);
    expect((await store.read()).settings.enabled).toBe(true);
    await runCommand(TOGGLE_TAB_PAUSE, 4, store, service);
    expect(await pauses.get(4)).toMatchObject({ site: "a.example" });
    await runCommand(TOGGLE_TAB_PAUSE, undefined, store, service);
    await runCommand("unknown", 4, store, service);
    expect(await pauses.get(4)).toMatchObject({ site: "a.example" });
  });
});

describe("message routing", () => {
  const ID = "extension-id";
  const setPause = { type: "set-pause", tabId: 4, paused: true, url: "https://a.example/" };

  it("pauses a tab only for an extension page of this extension", async () => {
    const { service, store } = setup();
    const page = `chrome-extension://${ID}/popup.html`;
    expect(routeMessage(setPause, { id: ID, url: "https://evil.example/", tab: { id: 9 }, frameId: 0 }, ID, service)).toBeUndefined();
    expect(routeMessage(setPause, { id: ID, url: `https://evil.example/chrome-extension://${ID}/`, tab: { id: 9 } }, ID, service)).toBeUndefined();
    expect(routeMessage(setPause, { id: "other", url: page }, ID, service)).toBeUndefined();
    expect(routeMessage(setPause, { id: ID }, ID, service)).toBeUndefined();
    expect(await store.get(4)).toBeUndefined();
    expect(await routeMessage(setPause, { id: ID, url: page }, ID, service)).toBe(true);
    expect(await store.get(4)).toMatchObject({ site: "a.example" });
    expect(await routeMessage({ ...setPause, paused: false }, { id: ID, url: `chrome-extension://${ID}/options.html`, tab: { id: 2 } }, ID, service)).toBe(true);
    expect(await store.get(4)).toBeUndefined();
  });

  it("answers pause queries only from a frame in a tab", async () => {
    const { service } = setup();
    const ask = { type: "pause?", topUrl: "https://a.example/" };
    expect(routeMessage(ask, { id: ID }, ID, service)).toBeUndefined();
    expect(routeMessage(ask, { id: ID, url: `chrome-extension://${ID}/popup.html`, tab: { id: 4 } }, ID, service)).toBeUndefined();
    expect(await routeMessage(ask, { id: ID, url: "https://a.example/", tab: { id: 4 }, frameId: 0 }, ID, service)).toEqual({ paused: false, seq: 0 });
    expect(routeMessage({ type: "where" }, { id: ID, tab: { id: 4 } }, ID, service)).toBeUndefined();
    expect(routeMessage(null, { id: ID }, ID, service)).toBeUndefined();
  });
});
