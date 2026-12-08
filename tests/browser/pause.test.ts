import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { launch, PREVIEW, recordState, waitOff, type Browser } from "./harness";
import { startServer, type TestServer } from "./node.mjs";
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

async function openAt(url: string): Promise<{ page: Page; tabId: number }> {
  const page = await browser.newPage();
  await page.goto(url);
  await page.bringToFront();
  return { page, tabId: await browser.activeTabId() };
}

async function badge(tabId?: number): Promise<string> {
  const worker = await browser.serviceWorker();
  return worker.evaluate((id) => chrome.action.getBadgeText(id === undefined ? {} : { tabId: id }), tabId);
}

async function record(tabId: number): Promise<unknown> {
  const worker = await browser.serviceWorker();
  return worker.evaluate(async (id) => (await chrome.storage.session.get(`pause.${id}`))[`pause.${id}`], tabId);
}

function isOff(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.hasAttribute("data-imageveil-off"));
}

describe("tab pause", () => {
  it("reveals only the paused tab, keeps it through reloads and new frames on its host, and hides again at once", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    const b = await browser.newPage();
    await b.goto(server.url("localhost", "/page/inner"));
    const popup = await browser.openExtensionPage("popup.html", a.tabId);
    await popup.waitForFunction(() => !(document.getElementById("pause") as HTMLInputElement).disabled);

    await popup.locator("#pause").click();
    await waitOff(a.page, true);
    expect(await badge(a.tabId)).toBe("II");
    // b hears the global change after anything that could have reached it before: it was never paused.
    await popup.locator("#global").click();
    await waitOff(b, true);
    await popup.locator("#global").click();
    await waitOff(b, false);
    expect(await isOff(a.page)).toBe(true);

    await a.page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.name = "late";
      frame.src = "/page/inner";
      document.body.append(frame);
    });
    await a.page.waitForFunction(() => (document.querySelector("iframe[name=late]") as HTMLIFrameElement | null)?.contentDocument?.readyState === "complete");
    await waitOff(a.page.frame({ name: "late" })!, true);

    await a.page.reload();
    await waitOff(a.page, true);
    expect(await badge(a.tabId)).toBe("II");
    expect(await popup.locator("#pause").isChecked()).toBe(true);

    await popup.locator("#pause").click();
    await waitOff(a.page, false);
    expect(await record(a.tabId)).toBeUndefined();
    expect(await badge(a.tabId)).toBe("");
    await popup.waitForFunction(() => !(document.getElementById("pause") as HTMLInputElement).checked);
    // The off badge that shows on the tab once hiding is off everywhere has the global color.
    const worker = await browser.serviceWorker();
    expect(await worker.evaluate((id) => chrome.action.getBadgeBackgroundColor({ tabId: id }), a.tabId)).toEqual(await worker.evaluate(() => chrome.action.getBadgeBackgroundColor({})));
  });

  it("ends when the tab goes to another host", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    const popup = await browser.openExtensionPage("popup.html", a.tabId);
    await popup.waitForFunction(() => !(document.getElementById("pause") as HTMLInputElement).disabled);
    await popup.locator("#pause").click();
    await waitOff(a.page, true);

    await a.page.goto(server.url("127.0.0.1", "/page/inner"));
    await expect.poll(() => record(a.tabId)).toBeUndefined();
    await popup.waitForFunction(() => !(document.getElementById("pause") as HTMLInputElement).checked);
    expect(await isOff(a.page)).toBe(false);
    await a.page.goto(server.url("localhost", "/page/inner"));
    await a.page.waitForFunction(() => document.readyState === "complete");
    expect(await isOff(a.page)).toBe(false);
  });

  it("ends when the tab goes to a page with no content script", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    const popup = await browser.openExtensionPage("popup.html", a.tabId);
    await popup.waitForFunction(() => !(document.getElementById("pause") as HTMLInputElement).disabled);
    await popup.locator("#pause").click();
    await waitOff(a.page, true);

    await a.page.goto("chrome://version/");
    await expect.poll(() => record(a.tabId)).toBeUndefined();
    await a.page.goto(server.url("localhost", "/page/inner"));
    await a.page.waitForFunction(() => document.readyState === "complete");
    expect(await isOff(a.page)).toBe(false);
  });

  it("ends a preview in progress when the tab is paused", async () => {
    const a = await browser.newPage();
    await a.goto(server.url("localhost", "/page/preview"));
    await a.waitForFunction(() => document.readyState === "complete" && [...document.images].every((image) => image.complete));
    await a.bringToFront();
    const tabId = await browser.activeTabId();
    // Opened before the preview starts; driving it by script moves no focus.
    const helper = await browser.openExtensionPage("popup.html", tabId);
    await a.bringToFront();

    const box = (await a.locator("#a").boundingBox())!;
    await a.mouse.move(5, 5);
    await a.keyboard.down("Alt");
    await a.mouse.move(box.x + 30, box.y + 30, { steps: 2 });
    await a.waitForFunction((attr) => document.getElementById("a")!.getAttribute(attr) === "", PREVIEW);

    const url = server.url("localhost", "/page/preview");
    expect(await helper.evaluate(([id, href]) => chrome.runtime.sendMessage({ type: "set-pause", tabId: id, paused: true, url: href }), [tabId, url] as const)).toBe(true);
    await waitOff(a, true);
    await a.waitForFunction((attr) => document.getElementById("a")!.getAttribute(attr) !== "", PREVIEW);
    await a.keyboard.up("Alt");
  });

  it("binds both shortcuts to their suggested keys", async () => {
    const worker = await browser.serviceWorker();
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    const keys = Object.fromEntries(commands.map((command) => [command.name, command.shortcut]));
    // Chromium leaves a suggested key it refuses unassigned without an error.
    expect(keys).toMatchObject({ "toggle-hiding": "Alt+Shift+H", "toggle-tab-pause": "Alt+Shift+J" });
  });

  it("shows the off badge on every tab while hiding is off everywhere", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    expect(await badge()).toBe("");
    await browser.writeSettings({ enabled: false });
    await expect.poll(() => badge()).toBe("OFF");
    expect(await badge(a.tabId)).toBe("OFF");
    await browser.writeSettings({ enabled: true });
    await expect.poll(() => badge()).toBe("");
  });
});
