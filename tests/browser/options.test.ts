import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { DEFAULT_SETTINGS, STORAGE_KEY, toStored, type StoredData } from "../../src/storage/schema";
import { launch, recordState, waitOff, waitShown, waitStyle, type Browser } from "./harness";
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

async function stored(): Promise<StoredData | undefined> {
  const worker = await browser.serviceWorker();
  return worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key] as StoredData | undefined, STORAGE_KEY);
}

async function openOptions(): Promise<Page> {
  const options = await browser.openExtensionPage("options.html");
  await options.waitForFunction(() => (document.getElementById("enabled") as HTMLInputElement).checked);
  return options;
}

async function htmlValue(page: Page, name: string): Promise<string> {
  return page.evaluate((property) => document.documentElement.style.getPropertyValue(property), name);
}

describe("options page", () => {
  it("applies style, blur strength, solid color, icon limit and preview key to an open tab", async () => {
    const tab = await browser.newPage();
    await tab.goto(server.url("localhost", "/page/inner"));
    await waitShown(tab, "icon", true);
    const options = await openOptions();

    await options.locator('input[name="style"][value="blur"]').check();
    await waitStyle(tab, "blur");
    expect(await options.locator("#blur-row").isVisible()).toBe(true);
    expect(await options.locator("#solid-row").isHidden()).toBe(true);

    await options.locator("#blur").evaluate((element: HTMLInputElement) => {
      element.value = "35";
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await tab.waitForFunction(() => document.documentElement.style.getPropertyValue("--imageveil-blur") === "35px");

    await options.locator('input[name="style"][value="solid"]').check();
    await waitStyle(tab, "solid");
    await options.locator("#solid").evaluate((element: HTMLInputElement) => {
      element.value = "#123456";
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await tab.waitForFunction(() => document.documentElement.style.getPropertyValue("--imageveil-solid") === "#123456");
    await options.locator("#solid-reset").click();
    await tab.waitForFunction(() => document.documentElement.style.getPropertyValue("--imageveil-solid") === "#808080");

    await options.locator("#icon-max").fill("16");
    await options.locator("#icon-max").press("Enter");
    await waitShown(tab, "icon", false);
    await options.locator("#icon-exemption").click();
    await options.waitForFunction(() => (document.getElementById("icon-max") as HTMLInputElement).disabled);
    await options.locator("#icon-exemption").click();
    await options.locator("#icon-max").fill("48");
    await options.locator("#icon-max").press("Enter");
    await waitShown(tab, "icon", true);

    await options.locator("#preview-key").selectOption("shift");
    await expect.poll(async () => (await stored())?.settings.previewKey).toBe("shift");

    await options.locator('input[name="style"][value="brokenIcon"]').check();
    await waitStyle(tab, null);
    expect(await htmlValue(tab, "--imageveil-solid")).toBe("#808080");
  });

  it("writes the blur strength once per release of the slider", async () => {
    await browser.writeSettings({ style: "blur" });
    const options = await openOptions();
    await options.locator("#blur-row").waitFor();
    const before = (await stored())!.revision;
    await options.locator("#blur").evaluate((element: HTMLInputElement) => {
      for (const value of ["21", "30", "44", "60"]) {
        element.value = value;
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    expect(await options.locator("#blur-value").textContent()).toContain("60");
    await options.locator("#blur").evaluate((element: HTMLInputElement) => element.dispatchEvent(new Event("change", { bubbles: true })));
    await expect.poll(async () => (await stored())?.settings.blurPx).toBe(60);
    expect((await stored())!.revision).toBe(before + 1);
  });

  it("writes a real drag of the slider, and follows stored changes after a drag that ends where it began", async () => {
    await browser.writeSettings({ style: "blur", blurPx: 20 });
    const options = await openOptions();
    await options.locator("#blur-row").waitFor();
    await options.waitForFunction(() => (document.getElementById("blur") as HTMLInputElement).value === "20");
    const box = (await options.locator("#blur").boundingBox())!;
    const y = box.y + box.height / 2;
    const at = (value: number) => box.x + 8 + ((box.width - 16) * (value - 1)) / 99;

    await options.mouse.move(at(20), y);
    await options.mouse.down();
    await options.mouse.move(at(70), y, { steps: 4 });
    await options.mouse.up();
    await expect.poll(async () => (await stored())?.settings.blurPx).toBeGreaterThan(50);
    const dragged = (await stored())!.settings.blurPx;
    expect(await options.locator("#blur").inputValue()).toBe(String(dragged));

    // Released at its starting value: the slider fires input but no change.
    await options.mouse.move(at(dragged), y);
    await options.mouse.down();
    await options.mouse.move(at(90), y, { steps: 3 });
    await options.mouse.move(at(dragged), y, { steps: 3 });
    await options.mouse.up();
    // The page's own write raised the revision past the harness's count.
    const current = (await stored())!;
    await browser.writeRaw(toStored(current.revision + 1, { ...DEFAULT_SETTINGS, style: "blur", blurPx: 33 }, []));
    await options.waitForFunction(() => (document.getElementById("blur") as HTMLInputElement).value === "33");
  });

  it("adds a typed wildcard, refuses invalid input without writing, and removes entries", async () => {
    const tab = await browser.newPage();
    await tab.goto(`http://b.a.localhost:${server.port}/page/inner`);
    await waitOff(tab, false);
    const options = await openOptions();

    await options.locator("#exception-input").fill("*.com");
    await options.locator("#add-form button").click();
    await options.locator("#input-error").waitFor();
    expect(await stored()).toBeUndefined();

    await options.locator("#exception-input").fill("  *.A.localhost ");
    await options.locator("#add-form button").click();
    await waitOff(tab, true);
    await options.locator("#exceptions li").first().waitFor();
    expect(await options.locator("#exceptions .entry").allTextContents()).toEqual(["*.a.localhost"]);
    expect(await options.locator("#exception-input").inputValue()).toBe("");
    expect(await options.locator("#input-error").isHidden()).toBe(true);

    const revision = (await stored())!.revision;
    await options.locator("#exception-input").fill("*.a.localhost");
    await options.locator("#add-form button").click();
    await options.locator("#exceptions li.highlight").waitFor();
    expect((await stored())!.revision).toBe(revision);
    expect(await options.locator("#exception-input").inputValue()).toBe("");
    await options.locator("#exception-input").pressSequentially("x");
    await options.locator("#exceptions li.highlight").waitFor({ state: "detached" });

    await options.locator("#exceptions li button").click();
    await waitOff(tab, false);
    await options.locator("#exceptions li").waitFor({ state: "detached" });
    expect((await stored())!.exceptions).toEqual([]);
  });

  it("shows a change made in the popup without reloading", async () => {
    const options = await openOptions();
    const target = await browser.newPage();
    await target.goto(server.url("localhost", "/page/inner"));
    await target.bringToFront();
    const popup = await browser.openExtensionPage("popup.html", await browser.activeTabId());
    await popup.locator("#add").click();
    await options.locator("#exceptions li").waitFor();
    expect(await options.locator("#exceptions .entry").allTextContents()).toEqual(["localhost"]);
    await popup.locator("#global").click();
    await options.waitForFunction(() => !(document.getElementById("enabled") as HTMLInputElement).checked);
  });
});
