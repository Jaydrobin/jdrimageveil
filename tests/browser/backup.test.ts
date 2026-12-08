import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseBackup } from "../../src/storage/backup";
import { DEFAULT_SETTINGS, STORAGE_KEY, toStored, type StoredData } from "../../src/storage/schema";
import { launch, recordState, waitOff, waitStyle, type Browser } from "./harness";
import { readTextFile, startServer, type TestServer } from "./node.mjs";
import { respond } from "./pages";

let browser: Browser;
let server: TestServer;

beforeAll(async () => {
  server = await startServer(respond);
  browser = await launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

beforeEach(async () => {
  await browser.reset();
});

afterEach(async ({ task }) => {
  if (task.result?.state === "fail") await recordState(browser, task.name);
});

async function stored(): Promise<StoredData | undefined> {
  const worker = await browser.serviceWorker();
  return worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key] as StoredData | undefined, STORAGE_KEY);
}

// Opens the options page; with hold, its storage change listeners can be held back on demand
// (window.__held), so a write can land in storage before the page has heard of it.
async function openOptions(hold = false): Promise<Page> {
  const worker = await browser.serviceWorker();
  const page = await browser.newPage();
  if (hold) {
    await page.addInitScript(() => {
      const scope = window as unknown as { __held: (() => void)[] | null };
      scope.__held = null;
      const add = chrome.storage.onChanged.addListener.bind(chrome.storage.onChanged);
      chrome.storage.onChanged.addListener = ((listener: (...args: unknown[]) => void) =>
        add((...args: unknown[]) => (scope.__held ? scope.__held.push(() => listener(...args)) : listener(...args)))) as typeof chrome.storage.onChanged.addListener;
    });
  }
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  await page.waitForFunction(() => document.getElementById("version")?.textContent !== "" && document.querySelector('input[name="style"]:checked') !== null);
  return page;
}

// The file reaches the page's input as a picked file does; only the native dialog is skipped.
async function pickFile(page: Page, content: string): Promise<void> {
  await page.evaluate((text) => {
    const input = document.getElementById("import-file") as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], "image-veil-backup-test.json", { type: "application/json" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, content);
}

const listed = (page: Page, id: string) => page.locator(`#${id} li`).count();

describe("settings backup", () => {
  it("exports a file named for today and restores it after the settings are gone", async () => {
    await browser.writeSettings({ style: "blur", blurPx: 33, iconMaxPx: 64 }, ["localhost", "*.corp.example.org"]);
    const options = await openOptions();
    const downloading = options.waitForEvent("download");
    await options.locator("#export").click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^image-veil-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const content = await readTextFile((await download.path())!);
    const parsed = parseBackup(content);
    expect(parsed.ok && parsed.backup.settings).toEqual({ ...DEFAULT_SETTINGS, style: "blur", blurPx: 33, iconMaxPx: 64 });
    expect(parsed.ok && parsed.backup.exceptions).toEqual(["localhost", "*.corp.example.org"]);
    expect(await options.locator("#backup-status").textContent()).toContain(download.suggestedFilename());

    await browser.reset();
    const tab = await browser.newPage();
    await tab.goto(server.url("localhost", "/page/inner"));
    await waitOff(tab, false);
    const restore = await openOptions();
    // The button opens the browser's file chooser; the downloaded file itself is picked.
    const choosing = restore.waitForEvent("filechooser");
    await restore.locator("#import").click();
    await (await choosing).setFiles((await download.path())!);
    await restore.locator("#preview").waitFor();
    expect(await listed(restore, "preview-settings")).toBe(3);
    expect(await listed(restore, "preview-added")).toBe(2);
    expect(await restore.locator("#preview-removed-box").isHidden()).toBe(true);
    // A double click must import once and report success, not a conflict with its own first write.
    await restore.locator("#preview-confirm").dblclick();

    await waitOff(tab, true);
    await restore.locator("#backup-status").waitFor();
    expect(await restore.locator("#backup-error").isHidden()).toBe(true);
    expect((await stored())!.revision).toBe(1);
    expect(await restore.locator("#preview").isHidden()).toBe(true);
    const after = (await stored())!;
    expect(after.settings).toEqual({ ...DEFAULT_SETTINGS, style: "blur", blurPx: 33, iconMaxPx: 64 });
    expect(after.exceptions).toEqual(["localhost", "*.corp.example.org"]);
    await restore.waitForFunction(() => (document.querySelector('input[name="style"]:checked') as HTMLInputElement).value === "blur");

    const other = await browser.newPage();
    await other.goto(server.url("127.0.0.1", "/page/inner"));
    await waitStyle(other, "blur");
  });

  it("refuses a damaged, incomplete or oversized file and changes nothing", async () => {
    await browser.writeSettings({ style: "solid" }, ["keep.example.com"]);
    const before = JSON.stringify(await stored());
    const options = await openOptions();
    const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete settings.iconMaxPx;

    for (const [content, says] of [
      ['{"format": "image-veil-backup", "formatVersion": 1, "settings": {', null],
      [JSON.stringify({ format: "image-veil-backup", formatVersion: 1, settings, exceptions: [] }), "iconMaxPx"],
      [JSON.stringify({ format: "image-veil-backup", formatVersion: 1, settings: DEFAULT_SETTINGS, exceptions: ["*.com"] }), "*.com"],
      ["x".repeat(1_048_577), null],
      [JSON.stringify({ format: "image-veil-backup", formatVersion: 1, settings: DEFAULT_SETTINGS, exceptions: ["placeholder"] }).replace('"placeholder"', `${"[".repeat(200_000)}${"]".repeat(200_000)}`), "[]"],
    ] as const) {
      await options.evaluate(() => ((document.getElementById("backup-error") as HTMLElement).hidden = true));
      await pickFile(options, content);
      await options.locator("#backup-error").waitFor();
      if (says !== null) expect(await options.locator("#backup-error").textContent()).toContain(says);
      expect(await options.locator("#preview").isHidden()).toBe(true);
    }
    expect(JSON.stringify(await stored())).toBe(before);
  });

  it("closes an open preview when a newer version's data arrives", async () => {
    await browser.writeSettings({}, []);
    const options = await openOptions();
    await pickFile(options, JSON.stringify({ format: "image-veil-backup", formatVersion: 1, settings: { ...DEFAULT_SETTINGS, style: "blur" }, exceptions: [] }));
    await options.locator("#preview").waitFor();
    const current = (await stored())!;
    await browser.writeRaw({ ...toStored(current.revision + 1, current.settings, []), schemaVersion: 99 });
    await options.waitForFunction(() => (document.getElementById("export") as HTMLButtonElement).disabled);
    expect(await options.locator("#preview").isHidden()).toBe(true);
  });

  it("follows a change made in the popup while the preview is open, and refuses a click that crosses a write", async () => {
    await browser.writeSettings({}, ["gone.example.com"]);
    const tab = await browser.newPage();
    await tab.goto(server.url("127.0.0.1", "/page/inner"));
    await waitOff(tab, false);
    const tabId = await browser.activeTabId();
    const options = await openOptions(true);
    const file = { format: "image-veil-backup", formatVersion: 1, settings: { ...DEFAULT_SETTINGS, style: "blur" }, exceptions: ["new.example.com"] };
    await pickFile(options, JSON.stringify(file));
    await options.locator("#preview").waitFor();
    expect(await listed(options, "preview-settings")).toBe(1);

    const popup = await browser.openExtensionPage("popup.html", tabId);
    await popup.waitForFunction(() => (document.getElementById("global") as HTMLInputElement).checked);
    await popup.locator("#global").click();
    await options.waitForFunction(() => document.querySelectorAll("#preview-settings li").length === 2);

    // A write the page has not heard of yet: the click applies to the preview it shows, so nothing is written.
    await options.evaluate(() => ((window as unknown as { __held: unknown[] }).__held = []));
    const current = (await stored())!;
    await browser.writeRaw(toStored(current.revision + 1, current.settings, ["late.example.com"]));
    await options.waitForFunction(() => ((window as unknown as { __held: unknown[] }).__held ?? []).length > 0);
    await options.locator("#preview-confirm").click();
    await options.locator("#backup-error").waitFor();
    expect((await stored())!.exceptions).toEqual(["late.example.com"]);
    expect((await stored())!.revision).toBe(current.revision + 1);

    await options.evaluate(() => {
      const scope = window as unknown as { __held: (() => void)[] | null };
      const held = scope.__held ?? [];
      scope.__held = null;
      for (const deliver of held) deliver();
    });
    await options.waitForFunction(() => document.getElementById("preview-removed")?.textContent === "late.example.com");
    await options.locator("#preview-confirm").click();
    await options.locator("#backup-status").waitFor();
    const after = (await stored())!;
    expect(after.settings).toEqual(file.settings);
    expect(after.exceptions).toEqual(["new.example.com"]);
    await waitStyle(tab, "blur");
  });
});
