import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import {
  boxOf,
  indicator,
  isHidden,
  launch,
  recordState,
  OFF_ATTR,
  redPixels,
  setIndicator,
  settle,
  SHOWN,
  VIEWPORT,
  waitImagesComplete,
  waitOff,
  waitShown,
  type Browser,
} from "./harness";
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

const KINDS = ["#img", "#pic", "#input", "#poster", "#stream"];

async function openPage(path: string, host: "localhost" | "127.0.0.1" = "localhost"): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url(host, path));
  return page;
}

async function waitStream(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const video = document.getElementById("stream") as HTMLVideoElement;
    return video.readyState >= 2 && video.currentTime > 0;
  });
}

async function kindBoxes(page: Page) {
  return Promise.all(KINDS.map((selector) => boxOf(page, selector)));
}

describe("hide first", () => {
  it.each([
    ["light", "?nocheck"],
    ["dark", "?nocheck&dark"],
  ])("hides img, picture, input image, video poster and frames, and later images (%s page)", async (theme, query) => {
    await browser.writeSettings({ enabled: false });
    const page = await openPage(`/page/kinds${query}`);
    const first = await indicator(page);
    expect(first.first).toEqual({ hidden: true, shown: false });

    // Shown first, so the hidden check below runs on content that has certainly painted.
    await waitOff(page, true);
    await waitImagesComplete(page);
    await waitStream(page);
    const boxes = await kindBoxes(page);
    await expect.poll(async () => (await redPixels(browser, page, boxes)).every((red) => red > 0)).toBe(true);

    await setIndicator(page, 48, true);
    await browser.writeSettings({ enabled: true });
    await waitOff(page, false);
    await waitShown(page, "icon", true);
    await page.evaluate(() => {
      const late = document.createElement("img");
      late.id = "late";
      late.src = "/img?w=300&h=200";
      document.body.append(late);
    });
    await settle(page);

    for (const selector of [...KINDS, "#late"]) expect(await isHidden(page, selector), selector).toBe(true);
    expect(await redPixels(browser, page, [VIEWPORT], `kinds-${theme}`)).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("releases images up to the limit in both sides and keeps the rest hidden", async () => {
    const page = await openPage("/page/sizes");
    await settle(page);
    for (const id of ["s24", "s48", "input"]) expect(await isHidden(page, `#${id}`), id).toBe(false);
    for (const id of ["w49", "h49", "s60", "zero", "banner", "big"]) expect(await isHidden(page, `#${id}`), id).toBe(true);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it.each([
    ["plain", ""],
    ["hostile", "?hostile"],
  ])("hides a released image again in the frame it grows past the limit (%s styles)", async (_name, query) => {
    const page = await openPage(`/page/grow${query}`);
    await waitImagesComplete(page);
    await waitShown(page, "g", true);
    expect(await isHidden(page, "#g")).toBe(false);

    await page.evaluate(() => Object.assign(document.getElementById("g")!.style, { width: "200px", height: "200px" }));
    await page.waitForFunction(() => (window as unknown as { __iv: { seen: Record<string, string> } }).__iv.seen.g === "200x200");
    expect((await indicator(page)).violations).toEqual([]);
    expect(await isHidden(page, "#g")).toBe(true);

    await page.evaluate(() => Object.assign(document.getElementById("g")!.style, { width: "32px", height: "32px" }));
    await waitShown(page, "g", true);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("keeps an element's size the same hidden and released, so it settles in one state", async () => {
    const page = await openPage("/page/viewbox");
    await settle(page);
    const hiddenSize = await page.evaluate(() => {
      const element = document.getElementById("vb")!;
      return `${element.clientWidth}x${element.clientHeight}`;
    });
    expect(await isHidden(page, "#vb")).toBe(true);
    expect(await redPixels(browser, page, [await boxOf(page, "#vb")])).toEqual([0]);
    await browser.writeSettings({ enabled: false });
    await waitOff(page, true);
    const shownSize = await page.evaluate(() => {
      const element = document.getElementById("vb")!;
      return `${element.clientWidth}x${element.clientHeight}`;
    });
    expect(hiddenSize).toBe(shownSize);
  });

  it("removes an off attribute the page's own markup carries, before settings arrive", async () => {
    const page = await openPage("/page/forgedoff");
    expect((await indicator(page)).first).toEqual({ hidden: true, shown: false });
  });

  it("counts CSS zoom in the rendered size", async () => {
    const page = await openPage("/page/zoom");
    await settle(page);
    expect(await isHidden(page, "#zoomed")).toBe(true);
    expect((await indicator(page)).violations).toEqual([]);

    await page.evaluate(() => ((document.getElementById("zoomed")!.parentElement as HTMLElement).style.zoom = "1"));
    await waitShown(page, "zoomed", true);
    await page.evaluate(() => ((document.getElementById("zoomed")!.parentElement as HTMLElement).style.zoom = "5"));
    await waitShown(page, "zoomed", false);
  });

  it("shows every image when hiding is globally off and hides them when it is on again", async () => {
    const page = await openPage("/page/kinds");
    await waitShown(page, "icon", true);
    await waitImagesComplete(page);
    await waitStream(page);
    const boxes = await kindBoxes(page);
    expect(await redPixels(browser, page, boxes)).toEqual(boxes.map(() => 0));

    await setIndicator(page, 48, false);
    await browser.writeSettings({ enabled: false });
    await waitOff(page, true);
    await expect.poll(async () => (await redPixels(browser, page, boxes)).every((red) => red > 0)).toBe(true);
    expect(await page.locator(`[${SHOWN}]`).count()).toBe(0);
    for (const selector of KINDS) expect(await page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundImage), selector).toBe("none");

    await setIndicator(page, 48, true);
    await browser.writeSettings({ enabled: true });
    await waitOff(page, false);
    await waitShown(page, "icon", true);
    expect(await redPixels(browser, page, boxes)).toEqual(boxes.map(() => 0));
  });

  it("hides in same-origin frames, never in cross-origin ones, and judges exceptions by the top page", async () => {
    let page = await openPage("/page/frames");
    const frame = (name: string) => {
      const found = page.frame({ name });
      if (found === null) throw new Error(`no frame ${name}`);
      return found;
    };
    await settle(page);
    for (const name of ["same", "srcdoc"]) {
      await waitShown(frame(name), "icon", true);
      expect(await isHidden(frame(name), "#big"), name).toBe(true);
    }
    for (const name of ["cross", "back"]) {
      await waitOff(frame(name), true);
      expect(await isHidden(frame(name), "#big"), name).toBe(false);
    }
    expect(await isHidden(page, "#big")).toBe(true);

    await page.close();
    await browser.writeSettings({}, ["localhost"]);
    page = await openPage("/page/frames");
    await waitOff(page, true);
    for (const name of ["same", "srcdoc", "cross", "back"]) {
      await waitOff(frame(name), true);
      expect(await isHidden(frame(name), "#big"), name).toBe(false);
    }
    expect(await isHidden(page, "#big")).toBe(false);
  });

  it("applies setting changes to an open tab at once", async () => {
    const page = await openPage("/page/sizes");
    await settle(page);

    await setIndicator(page, 16);
    await browser.writeSettings({ iconMaxPx: 16 });
    await waitShown(page, "s24", false);
    await waitShown(page, "sentinel", true);
    expect(await isHidden(page, "#s24")).toBe(true);
    expect(await isHidden(page, "#sentinel")).toBe(false);

    await browser.writeSettings({ iconMaxPx: 64 });
    await waitShown(page, "s60", true);
    await setIndicator(page, 64);
    expect(await isHidden(page, "#s24")).toBe(false);
    expect(await isHidden(page, "#banner")).toBe(true);

    await setIndicator(page, 0);
    await browser.writeSettings({ iconMaxPx: 64, iconExemption: false });
    await page.waitForFunction((attr) => document.querySelector(`[${attr}]`) === null, SHOWN);
    for (const id of ["s24", "s48", "s60", "sentinel"]) expect(await isHidden(page, `#${id}`), id).toBe(true);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides with default settings when the stored value is damaged", async () => {
    await browser.writeRaw("not settings");
    const page = await openPage("/page/sizes");
    await settle(page);
    expect(await isHidden(page, "#s24")).toBe(false);
    expect(await isHidden(page, "#big")).toBe(true);
  });

  it("undoes marker changes by the page", async () => {
    const page = await openPage("/page/sizes");
    await settle(page);

    await page.evaluate((attr) => document.getElementById("s24")!.removeAttribute(attr), SHOWN);
    await waitShown(page, "s24", true);

    // The page's microtask runs after the content script's MutationObserver callback, before paint.
    const afterForgery = await page.evaluate(
      (attr) =>
        new Promise<{ marked: boolean; position: string }>((resolve) => {
          const big = document.getElementById("big")!;
          big.setAttribute(attr, "");
          queueMicrotask(() => resolve({ marked: big.hasAttribute(attr), position: getComputedStyle(big).objectPosition }));
        }),
      SHOWN,
    );
    expect(afterForgery).toEqual({ marked: false, position: "-100000px -100000px" });

    await page.evaluate((attr) => document.documentElement.setAttribute(attr, ""), OFF_ATTR);
    await waitOff(page, false);
    expect(await isHidden(page, "#big")).toBe(true);
  });

  it("keeps hiding and the off state when the page rewrites itself with document.open", async () => {
    let page = await openPage("/page/sizes");
    await settle(page);
    await page.evaluate(() => {
      document.open();
      document.write('<!doctype html><html><body><img id="big" src="/img?w=300&h=200"><img id="small" src="/img?w=20&h=20"></body></html>');
      document.close();
    });
    await waitShown(page, "small", true);
    expect(await isHidden(page, "#big")).toBe(true);

    await page.close();
    await browser.writeSettings({ enabled: false });
    page = await openPage("/page/sizes");
    await waitOff(page, true);
    await page.evaluate(() => {
      document.open();
      document.write('<!doctype html><html><body><img id="big" src="/img?w=300&h=200"></body></html>');
      document.close();
    });
    await waitOff(page, true);
    expect(await isHidden(page, "#big")).toBe(false);
    expect(browser.dialogs).toEqual([]);
  });
});
