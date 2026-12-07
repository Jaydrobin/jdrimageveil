import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { HidingStyle } from "../../src/storage/schema";
import { boxOf, computed, indicator, launch, recordState, redPixels, setSweeping, STYLE_ATTR, VIEWPORT, waitBgTokens, waitStyle, type Box, type Browser } from "./harness";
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

async function openPage(path: string): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url("localhost", path));
  await page.waitForFunction(() => document.readyState === "complete" && [...document.images].every((image) => image.complete));
  await frame(page);
  return page;
}

function frame(page: Page): Promise<void> {
  return page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

const ATTR: Record<HidingStyle, string | null> = { brokenIcon: null, blur: "blur", solid: "solid" };
const HIDDEN = "-100000px -100000px";
const ICON = 'url("data:image/svg+xml';
const GRAY_FILL = "linear-gradient(rgb(128, 128, 128), rgb(128, 128, 128))";
const MEDIA = ["photo", "input", "poster"];
const PROPS = ["object-position", "filter", "clip-path", "background-color", "background-image", "background-size", "border-image-source"];

async function boxes(page: Page, selectors: string[]): Promise<Box[]> {
  return Promise.all(selectors.map((selector) => boxOf(page, selector)));
}

// Red pixels inside each box, and in the box grown by 12 px on every side, where blur would spill.
async function red(page: Page, selectors: string[]): Promise<{ inside: number[]; around: number[] }> {
  const inside = await boxes(page, selectors);
  for (const box of inside) if (box.x < 12 || box.y < 12 || box.x + box.width > VIEWPORT.width - 12 || box.y + box.height > VIEWPORT.height - 12) throw new Error("box near the edge of the viewport");
  const around = inside.map((box) => ({ x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 }));
  const counts = await redPixels(browser, page, [...inside, ...around]);
  return { inside: counts.slice(0, inside.length), around: counts.slice(inside.length) };
}

const LAID_OUT = ["#icon", "#photo", "#input", "#poster", "#thumb", "#card", "#hero"];

describe("hiding styles", () => {
  it.each(["brokenIcon", "blur", "solid"] as const)("draws %s on img, input, video and background parts, keeping every box", async (style) => {
    await browser.writeSettings({ enabled: false });
    const reference = await boxes(await openPage("/page/styles"), LAID_OUT);
    await browser.reset();
    await browser.writeSettings({ style });
    const page = await openPage("/page/styles");
    await waitStyle(page, ATTR[style]);
    await waitBgTokens(page, "hero", "icon-self");
    await waitBgTokens(page, "thumb", style === "blur" ? "blur-self" : "icon-self");
    await waitBgTokens(page, "card", style === "blur" ? "blur-before" : "icon-before");
    expect(await boxes(page, LAID_OUT)).toEqual(reference);

    for (const id of MEDIA) {
      const look = await computed(page, id, PROPS);
      if (style === "blur") {
        expect(look).toMatchObject({ "object-position": "50% 50%", filter: "blur(20px)", "clip-path": "border-box" });
      } else {
        expect(look["object-position"]).toBe(HIDDEN);
        expect(look.filter).toBe("none");
        if (style === "solid") expect(look).toMatchObject({ "background-color": "rgb(128, 128, 128)", "background-image": "none" });
        else expect(look["background-image"]!.startsWith(ICON)).toBe(true);
      }
    }
    const thumb = await computed(page, "thumb", PROPS);
    const before = await computed(page, "card", PROPS, "::before");
    const hero = await computed(page, "hero", PROPS);
    // Text over its own photo cannot be blurred apart from the photo: the hero keeps the icon under blur.
    expect(hero["background-size"]).toBe("0px 0px");
    expect(hero["background-color"]).toBe("rgb(17, 34, 51)");
    if (style === "blur") {
      expect(thumb).toMatchObject({ "background-size": "auto", filter: "blur(20px)", "clip-path": "border-box", "border-image-source": "none" });
      expect(before).toMatchObject({ "background-size": "auto", filter: "blur(20px)", "clip-path": "border-box" });
      expect(hero["border-image-source"]!.startsWith(ICON)).toBe(true);
    } else {
      for (const look of [thumb, before]) expect(look).toMatchObject({ "background-size": "0px 0px", filter: "none" });
      const source = style === "solid" ? GRAY_FILL : ICON;
      for (const look of [thumb, before, hero]) expect(look["border-image-source"]!.startsWith(source)).toBe(true);
    }

    const { inside, around } = await red(page, ["#photo", "#input", "#poster", "#thumb", "#card", "#hero"]);
    if (style === "blur") {
      // Blurred pixels show inside the boxes of the media and the bare parts, and nothing spills over.
      for (const index of [0, 1, 2, 3, 4]) expect(inside[index]).toBeGreaterThan(0);
      expect(around).toEqual(inside);
      expect(inside[5]).toBe(0);
    } else {
      expect(around).toEqual([0, 0, 0, 0, 0, 0]);
    }
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("keeps the broken-image icon until the settings are read", async () => {
    await browser.writeSettings({ style: "blur" });
    const page = await openPage("/page/styles");
    // The first page script runs in the parser task that follows the content script; the stored
    // settings arrive in a later task, so the static rule is all that applies there.
    expect((await indicator(page)).first).toEqual({ hidden: true, shown: false });
    expect(await page.evaluate(() => (window as unknown as { __iv: { firstLook: unknown } }).__iv.firstLook)).toEqual({ style: null, icon: true });
    await waitStyle(page, "blur");
    expect(await computed(page, "photo", ["filter"])).toMatchObject({ filter: "blur(20px)" });
  });

  it("applies changes of style and values in an open tab with nothing shown in between", async () => {
    const page = await openPage("/page/styles");
    await waitBgTokens(page, "thumb", "icon-self");
    await setSweeping(page, true);
    await browser.writeSettings({ style: "blur" });
    await waitStyle(page, "blur");
    await waitBgTokens(page, "thumb", "blur-self");
    await browser.writeSettings({ style: "blur", blurPx: 40 });
    await page.waitForFunction(() => getComputedStyle(document.getElementById("photo")!).filter === "blur(40px)");
    expect(await computed(page, "thumb", ["filter"])).toMatchObject({ filter: "blur(40px)" });
    await browser.writeSettings({ style: "solid", solidColor: "#336699" });
    await waitStyle(page, "solid");
    await waitBgTokens(page, "thumb", "icon-self");
    expect(await computed(page, "photo", ["background-color"])).toMatchObject({ "background-color": "rgb(51, 102, 153)" });
    expect(await computed(page, "thumb", ["border-image-source"])).toMatchObject({ "border-image-source": "linear-gradient(rgb(51, 102, 153), rgb(51, 102, 153))" });
    await browser.writeSettings({ style: "brokenIcon" });
    await waitStyle(page, null);
    // The values stay under every style, so switching styles changes only the attribute.
    expect(await page.evaluate(() => ["--imageveil-blur", "--imageveil-solid"].map((name) => document.documentElement.style.getPropertyValue(name)))).toEqual(["20px", "#808080"]);
    await frame(page);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("draws the chosen style inside open and closed roots", async () => {
    for (const style of ["blur", "solid"] as const) {
      await browser.reset();
      await browser.writeSettings({ style });
      const page = await openPage("/page/styles");
      await waitStyle(page, style);
      for (const prefix of ["so-", "sc-"]) {
        await waitBgTokens(page, `${prefix}thumb`, style === "blur" ? "blur-self" : "icon-self");
        const photo = await computed(page, `${prefix}photo`, PROPS);
        const thumb = await computed(page, `${prefix}thumb`, PROPS);
        if (style === "blur") {
          expect(photo).toMatchObject({ filter: "blur(20px)", "clip-path": "border-box" });
          expect(thumb).toMatchObject({ filter: "blur(20px)", "background-size": "auto" });
        } else {
          expect(photo).toMatchObject({ "object-position": HIDDEN, "background-color": "rgb(128, 128, 128)" });
          expect(thumb).toMatchObject({ "background-size": "0px 0px", "border-image-source": GRAY_FILL });
        }
      }
      expect((await indicator(page)).violations).toEqual([]);
    }
  });

  it("sets the style back before the next frame when the page changes it", async () => {
    await browser.writeSettings({ style: "blur", blurPx: 33 });
    const page = await openPage("/page/styles");
    await waitStyle(page, "blur");
    const after = await page.evaluate(async (attr) => {
      const html = document.documentElement;
      html.removeAttribute(attr);
      await new Promise(requestAnimationFrame);
      const restoredAttribute = html.getAttribute(attr);
      html.setAttribute("style", "color: red");
      await new Promise(requestAnimationFrame);
      const restoredValue = html.style.getPropertyValue("--imageveil-blur");
      html.style.setProperty("--imageveil-blur", "0px");
      await new Promise(requestAnimationFrame);
      return { restoredAttribute, restoredValue, overwritten: html.style.getPropertyValue("--imageveil-blur"), color: html.style.color, filter: getComputedStyle(document.getElementById("photo")!).filter };
    }, STYLE_ATTR);
    expect(after).toEqual({ restoredAttribute: "blur", restoredValue: "33px", overwritten: "33px", color: "red", filter: "blur(33px)" });
  });

  it("stops blurring an element in the same callback that gives it content", async () => {
    await browser.writeSettings({ style: "blur" });
    const page = await openPage("/page/styles");
    await waitBgTokens(page, "thumb", "blur-self");
    // The page's MutationObserver runs after the extension's, before any paint.
    const seen = await page.evaluate(
      () =>
        new Promise<string>((done) => {
          const thumb = document.getElementById("thumb")!;
          new MutationObserver(() => done(`${thumb.getAttribute("data-imageveil-bg")}|${getComputedStyle(thumb).filter}`)).observe(thumb, { childList: true });
          thumb.append("caption");
        }),
    );
    expect(seen).toBe("icon-self|none");
    await page.evaluate(() => document.getElementById("thumb")!.replaceChildren());
    await waitBgTokens(page, "thumb", "blur-self");
    // A class that gives it a ::before box is content too.
    const boxed = await page.evaluate(
      () =>
        new Promise<string>((done) => {
          const thumb = document.getElementById("thumb")!;
          new MutationObserver(() => done(`${thumb.getAttribute("data-imageveil-bg")}|${getComputedStyle(thumb).filter}`)).observe(thumb, { attributeFilter: ["class"] });
          thumb.classList.add("boxed");
        }),
    );
    expect(boxed).toBe("icon-self|none");
  });

  it("keeps the icon under blur on shadow hosts, form controls and embedded content", async () => {
    await browser.writeSettings({ style: "blur" });
    const page = await openPage("/page/styles");
    await waitBgTokens(page, "thumb", "blur-self");
    const ids = ["so-full", "sc-full", "search", "area", "board", "embedded"];
    await page.evaluate(() => {
      const bg = "display: inline-block; width: 200px; height: 150px; background: url(/img?w=200&h=150);";
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div id="so-full" style="${bg}"></div><div id="sc-full" style="${bg}"></div><input id="search" type="search" style="${bg} height: 36px;"><textarea id="area" style="${bg}"></textarea><canvas id="board" style="${bg}"></canvas><iframe id="embedded" style="${bg}"></iframe><div id="later" style="${bg}"></div>`,
      );
      document.getElementById("so-full")!.attachShadow({ mode: "open" }).innerHTML = "<p>Shadow text</p>";
      document.getElementById("sc-full")!.attachShadow({ mode: "closed" }).innerHTML = "<p>Shadow text</p>";
    });
    await page.waitForFunction((list) => list.every((id) => document.getElementById(id)!.hasAttribute("data-imageveil-bg")), ids);
    const tokens = await page.evaluate((list) => list.map((id) => document.getElementById(id)!.getAttribute("data-imageveil-bg")), ids);
    expect(tokens).toEqual(ids.map(() => "icon-self"));
    // A root attached after the host was blurred is content from the moment it exists.
    await waitBgTokens(page, "later", "blur-self");
    const later = await page.evaluate(() => {
      const host = document.getElementById("later")!;
      host.attachShadow({ mode: "closed" }).innerHTML = "<p>Shadow text</p>";
      return `${host.getAttribute("data-imageveil-bg")}|${getComputedStyle(host).filter}`;
    });
    expect(later).toBe("icon-self|none");
    expect((await indicator(page)).violations).toEqual([]);
  });
});
