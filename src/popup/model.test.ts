import { describe, expect, it } from "vitest";
import { defaultSnapshot, type Snapshot } from "../storage/schema";
import { popupView, type TabInfo } from "./model";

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
      notes: [{ key: "popupStaysThroughWildcard", args: ["*.example.com"] }],
      action: { kind: "remove", entry: "www.example.com" },
    });
  });

  it("shows a wildcard-only match and sends removal to the options page", () => {
    expect(popupView(snap(["*.example.com"]), page("https://mail.example.com/"))).toMatchObject({
      place: "mail.example.com",
      status: { key: "popupStatusWildcard", args: ["*.example.com"] },
      action: { kind: "options" },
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
  });
});
