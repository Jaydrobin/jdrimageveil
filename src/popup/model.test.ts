import { describe, expect, it } from "vitest";
import { FakeLockManager, FakeStorageArea } from "../../tests/fakes/chrome-storage";
import { defaultSnapshot, type Snapshot } from "../storage/schema";
import { createStore } from "../storage/store";
import { PauseFailed, popupView, runControl, type TabInfo } from "./model";

function snap(exceptions: string[] = [], enabled = true, status: Snapshot["status"] = "ok"): Snapshot {
  const base = defaultSnapshot(status);
  return { ...base, revision: 1, exceptions, settings: { ...base.settings, enabled } };
}

const page = (url: string): TabInfo => ({ kind: "page", url });

describe("popupView", () => {
  it("shows nothing about the site until both the settings and the tab are known", () => {
    expect(popupView(undefined, page("https://a.example/")).status).toBeNull();
    expect(popupView(snap(), { kind: "loading" })).toMatchObject({ status: null, place: null, action: { kind: "none" } });
  });

  it("offers adding the exact host on a hidden site", () => {
    expect(popupView(snap(), page("https://www.example.com/a?b"))).toMatchObject({
      place: "www.example.com",
      status: { key: "popupStatusHiding", args: [] },
      notes: [],
      action: { kind: "add", entry: "www.example.com" },
    });
  });

  it("offers removing an exact-host exception", () => {
    expect(popupView(snap(["www.example.com"]), page("https://www.example.com/"))).toMatchObject({
      status: { key: "popupStatusException" },
      notes: [],
      action: { kind: "remove", entry: "www.example.com" },
    });
  });

  it("says the site stays an exception through a wildcard when the exact host is removed", () => {
    expect(popupView(snap(["*.example.com", "www.example.com"]), page("https://www.example.com/"))).toMatchObject({
      notes: [{ key: "popupStaysThroughWildcard", args: [["*.example.com"]] }],
      action: { kind: "remove", entry: "www.example.com" },
    });
  });

  it("shows a wildcard-only match and sends removal to the options page", () => {
    expect(popupView(snap(["*.example.com"]), page("https://mail.example.com/"))).toMatchObject({
      place: "mail.example.com",
      status: { key: "popupStatusWildcard", args: [["*.example.com"]] },
      action: { kind: "options" },
    });
  });

  it("names every wildcard that covers the site, in list order", () => {
    expect(popupView(snap(["*.example.com", "*.mail.example.com"]), page("https://a.mail.example.com/"))).toMatchObject({
      status: { key: "popupStatusWildcard", args: [["*.example.com", "*.mail.example.com"]] },
    });
    expect(popupView(snap(["*.mail.example.com", "mail.example.com", "*.example.com"]), page("https://mail.example.com/"))).toMatchObject({
      notes: [{ key: "popupStaysThroughWildcard", args: [["*.mail.example.com", "*.example.com"]] }],
    });
  });

  it("says hiding is off everywhere while keeping the site's exception action", () => {
    expect(popupView(snap([], false), page("https://a.example/"))).toMatchObject({
      enabled: false,
      status: { key: "popupGlobalOff" },
      action: { kind: "add", entry: "a.example" },
    });
  });

  it("shows the scheme and no exception action on a page that is not a website", () => {
    expect(popupView(snap(), page("file:///C:/notes.html"))).toMatchObject({
      place: "file:",
      status: { key: "popupStatusHiding" },
      notes: [{ key: "popupNotWebsite" }],
      action: { kind: "none" },
    });
  });

  it("says the extension does not run on a tab whose content script does not answer", () => {
    expect(popupView(snap(), { kind: "unavailable" })).toMatchObject({
      place: null,
      status: { key: "popupUnavailable" },
      notes: [{ key: "popupUnavailableHint" }],
      action: { kind: "none" },
    });
  });

  it("locks every write while the stored schema is newer", () => {
    expect(popupView(snap([], true, "newer"), page("https://a.example/")).locked).toBe(true);
    expect(popupView(snap([], true, "repaired"), page("https://a.example/")).locked).toBe(false);
  });

  it("offers pausing only where hiding runs, and always offers ending a pause", () => {
    const url = page("https://a.example/");
    expect(popupView(snap(), url).pause).toEqual({ checked: false, disabled: true });
    expect(popupView(snap(), url, false).pause).toEqual({ checked: false, disabled: false });
    expect(popupView(snap(), url, true)).toMatchObject({ status: { key: "popupStatusPaused" }, pause: { checked: true, disabled: false } });
    expect(popupView(snap([], false), url, false).pause.disabled).toBe(true);
    expect(popupView(snap(["a.example"]), url, false).pause.disabled).toBe(true);
    expect(popupView(snap(["a.example"]), url, true)).toMatchObject({ status: { key: "popupStatusException" }, pause: { checked: true, disabled: false } });
    expect(popupView(snap(["*.a.example"]), url, false).pause.disabled).toBe(true);
    expect(popupView(snap(), page("file:///x.html"), false).pause.disabled).toBe(false);
    expect(popupView(snap(), { kind: "unavailable" }, false).pause.disabled).toBe(true);
    // A tab that left the paused page for a browser page can still be resumed from here.
    expect(popupView(snap(), { kind: "unavailable" }, true).pause).toEqual({ checked: true, disabled: false });
  });
});

describe("runControl", () => {
  async function setup(exceptions: string[] = [], answer: unknown = true) {
    const area = new FakeStorageArea();
    const store = createStore({ area, areaName: "local", onChanged: area.onChanged, locks: new FakeLockManager() });
    for (const entry of exceptions) await store.addException(entry);
    const sent: unknown[] = [];
    const ports = {
      store,
      async sendMessage(message: unknown) {
        sent.push(message);
        return answer;
      },
    };
    const viewOf = async (tab: TabInfo, paused?: boolean) => popupView(await store.read(), tab, paused);
    return { store, sent, ports, viewOf };
  }

  it("turns hiding off and on everywhere", async () => {
    const { store, ports, viewOf } = await setup();
    const tab = page("https://a.example/");
    await runControl({ kind: "global", on: false }, await viewOf(tab), tab, 4, ports);
    expect((await store.read()).settings.enabled).toBe(false);
    await runControl({ kind: "global", on: true }, await viewOf(tab), tab, 4, ports);
    expect((await store.read()).settings.enabled).toBe(true);
  });

  it("adds and removes the shown site only through the action the view offers", async () => {
    const { store, ports, viewOf } = await setup();
    const tab = page("https://www.example.com/a");
    await runControl({ kind: "remove" }, await viewOf(tab), tab, 4, ports);
    await runControl({ kind: "add" }, await viewOf(tab), tab, 4, ports);
    expect((await store.read()).exceptions).toEqual(["www.example.com"]);
    await runControl({ kind: "add" }, await viewOf(tab), tab, 4, ports);
    await runControl({ kind: "remove" }, await viewOf(tab), tab, 4, ports);
    expect((await store.read()).exceptions).toEqual([]);
  });

  it("leaves a wildcard to the options page", async () => {
    const { store, ports, viewOf } = await setup(["*.example.com"]);
    const tab = page("https://mail.example.com/");
    await runControl({ kind: "remove" }, await viewOf(tab), tab, 4, ports);
    await runControl({ kind: "add" }, await viewOf(tab), tab, 4, ports);
    expect((await store.read()).exceptions).toEqual(["*.example.com"]);
  });

  it("asks the service worker to pause the tab at the address its top frame reported", async () => {
    const { sent, ports, viewOf } = await setup();
    const tab = page("https://a.example/x");
    await runControl({ kind: "pause", on: true }, await viewOf(tab, false), tab, 4, ports);
    await runControl({ kind: "pause", on: false }, await viewOf(tab, true), tab, 4, ports);
    expect(sent).toEqual([
      { type: "set-pause", tabId: 4, paused: true, url: "https://a.example/x" },
      { type: "set-pause", tabId: 4, paused: false, url: "https://a.example/x" },
    ]);
  });

  it("only resumes a tab with no content script, and does nothing where the switch is not offered", async () => {
    const { sent, ports, viewOf } = await setup(["a.example"]);
    const away: TabInfo = { kind: "unavailable" };
    await runControl({ kind: "pause", on: true }, await viewOf(away, false), away, 4, ports);
    await runControl({ kind: "pause", on: false }, await viewOf(away, true), away, 4, ports);
    const listed = page("https://a.example/");
    await runControl({ kind: "pause", on: true }, await viewOf(listed, false), listed, 4, ports);
    await runControl({ kind: "pause", on: true }, await viewOf(page("https://b.example/"), false), page("https://b.example/"), undefined, ports);
    expect(sent).toEqual([{ type: "set-pause", tabId: 4, paused: false, url: "" }]);
  });

  it("reports a pause the service worker refused", async () => {
    const { ports, viewOf } = await setup([], false);
    const tab = page("https://a.example/");
    await expect(runControl({ kind: "pause", on: true }, await viewOf(tab, false), tab, 4, ports)).rejects.toBeInstanceOf(PauseFailed);
  });
});
