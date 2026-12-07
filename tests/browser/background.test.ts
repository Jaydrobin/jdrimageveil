import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { bgPart, blinks, boxesDeep, boxOf, indicator, launch, recordState, redPixels, setIndicator, VIEWPORT, waitBgTokens, waitOff, waitShown, type Browser } from "./harness";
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

// Background images referenced by rendered elements hold the load event, and one more frame paints them.
async function openPage(path: string): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url("localhost", path));
  await page.waitForFunction(() => document.readyState === "complete");
  await frame(page);
  return page;
}

function frame(page: Page): Promise<void> {
  return page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

// A box outside the screenshot would count 0 and pass a check for hidden pixels by accident.
async function red(page: Page, selector: string): Promise<number> {
  const box = await boxOf(page, selector);
  if (box.x < 0 || box.y < 0 || box.x + box.width > VIEWPORT.width || box.y + box.height > VIEWPORT.height) throw new Error(`${selector} is outside the viewport`);
  const [count] = await redPixels(browser, page, [box]);
  return count!;
}

describe("background images", () => {
  it("hides a large background photo behind the icon, keeping its size, text and background color", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "hero", "icon-self");
    expect(await bgPart(page, "hero")).toEqual({ tokens: "icon-self", hidden: true, icon: true });
    expect(await page.evaluate(() => getComputedStyle(document.getElementById("hero")!).backgroundColor)).toBe("rgb(17, 34, 51)");
    expect(await boxOf(page, "#hero")).toMatchObject({ width: 600, height: 300 });
    expect(await red(page, "#hero")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("releases a small sprite and a small ::after sprite without a frame hidden", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "sprite", "shown-self");
    await waitBgTokens(page, "more", "shown-after");
    await expect.poll(() => red(page, "#sprite")).toBeGreaterThan(0);
    expect(await blinks(page)).toEqual([]);
  });

  it("releases a gradient at any size and hides a photo it gets on hover", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "bar", "shown-self");
    await expect.poll(() => red(page, "#bar")).toBeGreaterThan(0);
    await waitBgTokens(page, "hover", "shown-self");
    await page.hover("#hover");
    await waitBgTokens(page, "hover", "icon-self");
    expect(await bgPart(page, "hover")).toMatchObject({ hidden: true, icon: true });
    await frame(page);
    expect(await red(page, "#hover")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a large ::before photo", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "card", "icon-before");
    expect(await bgPart(page, "card", "::before")).toMatchObject({ hidden: true, icon: true });
    expect(await red(page, "#card")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a photo a class gives after load, and drops the icon when the class goes", async () => {
    const page = await openPage("/page/bg");
    await page.evaluate(() => document.getElementById("later")!.classList.add("photo"));
    await waitBgTokens(page, "later", "icon-self");
    await frame(page);
    expect(await red(page, "#later")).toBe(0);
    await page.evaluate(() => document.getElementById("later")!.classList.remove("photo"));
    await waitBgTokens(page, "later", "icon-self", false);
    expect(await bgPart(page, "later")).toEqual({ tokens: "", hidden: true, icon: false });
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a released ::before sprite in the frame a class makes it large while its element keeps its box", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "tag", "shown-before");
    // The element's box does not change, so the indicator's own observer is not notified; a new
    // observation is, in the next rendering step, after the extension's callback.
    await page.evaluate(() => {
      const tag = document.getElementById("tag")!;
      const probe = document.createElement("div");
      document.body.append(probe);
      new ResizeObserver(() => {
        (window as unknown as { __iv: { checkBg: (t: Element) => void } }).__iv.checkBg(tag);
        probe.remove();
      }).observe(probe);
      tag.classList.add("big");
    });
    await waitBgTokens(page, "tag", "icon-before");
    await frame(page);
    expect(await red(page, "#tag")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a photo set in an inline style after load", async () => {
    const page = await openPage("/page/bg");
    await page.evaluate(() => {
      document.getElementById("styled")!.style.backgroundImage = "url(/img?w=400&h=120)";
    });
    await waitBgTokens(page, "styled", "icon-self");
    await frame(page);
    expect(await red(page, "#styled")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("leaves an img's page background to the img rule: hidden with the img, shown with a released one", async () => {
    const page = await openPage("/page/bg");
    await waitShown(page, "imgsmall", true);
    expect(await red(page, "#imgbg")).toBe(0);
    await expect.poll(() => red(page, "#imgsmall")).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.getElementById("imgbg")!.hasAttribute("data-imageveil-bg"))).toBe(false);
  });

  it("hides background photos in open and closed shadow roots and releases a sprite there", async () => {
    const page = await openPage("/page/bg-shadow");
    for (const prefix of ["bo-", "bc-"]) {
      await waitBgTokens(page, `${prefix}hero`, "icon-self");
      await waitBgTokens(page, `${prefix}over`, "icon-before");
      await waitBgTokens(page, `${prefix}sprite`, "shown-self");
      expect(await bgPart(page, `${prefix}hero`)).toMatchObject({ hidden: true, icon: true });
      expect(await bgPart(page, `${prefix}over`, "::before")).toMatchObject({ hidden: true, icon: true });
    }
    const boxes = await boxesDeep(page, ["bo-hero", "bo-over", "bc-hero", "bc-over", "bo-sprite"]);
    await expect.poll(async () => (await redPixels(browser, page, boxes)).at(-1)).toBeGreaterThan(0);
    expect((await redPixels(browser, page, boxes)).slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("classifies backgrounds a stylesheet added after load brings", async () => {
    const page = await openPage("/page/bg-late");
    await page.evaluate(() => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/css/late";
      document.head.append(link);
    });
    await waitBgTokens(page, "late-sprite", "shown-self");
    await waitBgTokens(page, "late-hero", "icon-self");
    expect(await bgPart(page, "late-hero")).toMatchObject({ hidden: true, icon: true });
    await frame(page);
    expect(await red(page, "#late-hero")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("follows settings: off shows backgrounds, the limit and the exemption reclassify a sprite", async () => {
    const page = await openPage("/page/bg");
    await waitBgTokens(page, "sprite", "shown-self");
    await setIndicator(page, 48, false);

    await browser.writeSettings({ enabled: false });
    await waitOff(page, true);
    await waitBgTokens(page, "hero", "icon-self", false);
    await expect.poll(() => red(page, "#hero")).toBeGreaterThan(0);

    await browser.writeSettings({ enabled: true });
    await waitOff(page, false);
    await waitBgTokens(page, "hero", "icon-self");
    await frame(page);
    expect(await red(page, "#hero")).toBe(0);

    await browser.writeSettings({ iconMaxPx: 16 });
    await waitBgTokens(page, "sprite", "icon-self");
    expect(await bgPart(page, "sprite")).toMatchObject({ hidden: true, icon: true });
    await browser.writeSettings({ iconMaxPx: 48 });
    await waitBgTokens(page, "sprite", "shown-self");
    await browser.writeSettings({ iconExemption: false });
    await waitBgTokens(page, "sprite", "icon-self");
  });

  it("hides a photo an element gets after growing while it had no background of its own", async () => {
    const page = await openPage("/page/bg-swap");
    await waitBgTokens(page, "swap", "shown-self");
    await page.evaluate(() => document.getElementById("swap")!.classList.add("wide"));
    await page.waitForFunction(() => (window as unknown as { __iv: { seen: Record<string, string> } }).__iv.seen["swap"] === "400x120");
    await frame(page);
    await page.evaluate(() => {
      const swap = document.getElementById("swap")!;
      // The box does not change, so the indicator's own observer is not notified; a new observation
      // is, in the next rendering step, after the extension's callback.
      const probe = document.createElement("div");
      document.body.append(probe);
      new ResizeObserver(() => {
        (window as unknown as { __iv: { checkBg: (t: Element) => void } }).__iv.checkBg(swap);
        probe.remove();
      }).observe(probe);
      swap.classList.add("photo");
    });
    await waitBgTokens(page, "swap", "icon-self");
    await frame(page);
    expect(await red(page, "#swap")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a photo a media query gives an element whose style was read on hover", async () => {
    const page = await openPage("/page/bg-swap");
    await waitBgTokens(page, "mq", "shown-self");
    await page.hover("#mq");
    await page.mouse.move(1200, 700);
    await page.setViewportSize({ width: 900, height: 800 });
    await waitBgTokens(page, "mq", "icon-self");
    await frame(page);
    expect(await red(page, "#mq")).toBe(0);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides a released background in the frame it grows past the limit, and releases it when it shrinks", async () => {
    const page = await openPage("/page/bg-grow");
    await waitBgTokens(page, "bg-g", "shown-self");
    const resize = (side: string) =>
      page.evaluate((size) => {
        Object.assign(document.getElementById("bg-g")!.style, { width: size, height: size });
      }, side);
    await resize("200px");
    await page.waitForFunction(() => (window as unknown as { __iv: { seen: Record<string, string> } }).__iv.seen["bg-g"] === "200x200");
    expect((await indicator(page)).violations).toEqual([]);
    expect(await bgPart(page, "bg-g")).toMatchObject({ hidden: true });
    await resize("32px");
    await waitBgTokens(page, "bg-g", "shown-self");
    expect((await indicator(page)).violations).toEqual([]);
  });
});
