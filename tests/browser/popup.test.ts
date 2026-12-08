import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { launch, recordState, waitOff, type Browser } from "./harness";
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

async function visible(popup: Page): Promise<string[]> {
  return popup.evaluate(() => ["add", "remove", "edit"].filter((id) => !document.getElementById(id)!.hidden));
}

describe("popup", () => {
  it("adds and removes the current site as an exception, and only that site's tabs follow", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    const b = await browser.newPage();
    await b.goto(server.url("127.0.0.1", "/page/inner"));
    await waitOff(a.page, false);
    await waitOff(b, false);

    const popup = await browser.openExtensionPage("popup.html", a.tabId);
    await popup.locator("#add").waitFor();
    expect(await popup.locator("#place").textContent()).toBe("localhost");
    expect(await visible(popup)).toEqual(["add"]);

    await popup.locator("#add").click();
    await waitOff(a.page, true);
    await popup.locator("#remove").waitFor();
    expect(await visible(popup)).toEqual(["remove"]);

    // Change events reach a tab in order, so once b shows the later global changes it has handled the
    // exception too: it ends hidden while a stays shown.
    await popup.locator("#global").click();
    await waitOff(b, true);
    await popup.locator("#global").click();
    await waitOff(b, false);
    expect(await a.page.evaluate(() => document.documentElement.hasAttribute("data-imageveil-off"))).toBe(true);

    await popup.locator("#remove").click();
    await waitOff(a.page, false);
    await popup.locator("#add").waitFor();
  });

  it("turns hiding off and on in every open tab", async () => {
    const a = await openAt(server.url("localhost", "/page/inner"));
    const b = await browser.newPage();
    await b.goto(server.url("127.0.0.1", "/page/inner"));
    const popup = await browser.openExtensionPage("popup.html", a.tabId);
    await popup.locator("#add").waitFor();
    expect(await popup.locator("#global").isChecked()).toBe(true);

    await popup.locator("#global").click();
    await waitOff(a.page, true);
    await waitOff(b, true);
    await popup.locator("#global").click();
    await waitOff(a.page, false);
    await waitOff(b, false);
    expect(await popup.locator("#global").isChecked()).toBe(true);
  });

  it("says it does not run on a browser page", async () => {
    const target = await openAt("chrome://version");
    const popup = await browser.openExtensionPage("popup.html", target.tabId);
    await popup.waitForFunction(() => document.getElementById("status")!.textContent !== "");
    expect(await popup.locator("#place").isHidden()).toBe(true);
    expect(await visible(popup)).toEqual([]);
    expect(await popup.locator("#global").isEnabled()).toBe(true);
  });

  it("shows the wildcard that makes a site an exception and leaves its removal to the options page", async () => {
    await browser.writeSettings({}, ["*.a.localhost"]);
    const target = await openAt(`http://b.a.localhost:${server.port}/page/inner`);
    await waitOff(target.page, true);
    const popup = await browser.openExtensionPage("popup.html", target.tabId);
    await popup.locator("#edit").waitFor();
    expect(await popup.locator("#place").textContent()).toBe("b.a.localhost");
    expect(await popup.locator("#status").textContent()).toContain("*.a.localhost");
    expect(await visible(popup)).toEqual(["edit"]);
  });

  it("shows a write refused for a newer schema and disables its controls", async () => {
    await browser.writeRaw({ schemaVersion: 999, revision: 1, settings: {}, exceptions: [] });
    const target = await openAt(server.url("localhost", "/page/inner"));
    const popup = await browser.openExtensionPage("popup.html", target.tabId);
    await popup.locator("#error").waitFor();
    expect(await popup.locator("#global").isDisabled()).toBe(true);
    expect(await popup.locator("#add").isDisabled()).toBe(true);
  });
});
