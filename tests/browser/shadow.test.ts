import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Frame, Page } from "playwright";
import {
  boxesDeep,
  indicator,
  isHiddenDeep,
  launch,
  recordState,
  redPixels,
  setIndicator,
  SHOWN,
  syncChecks,
  VIEWPORT,
  waitImagesCompleteDeep,
  waitOff,
  waitShownDeep,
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

const KINDS = ["o-img", "o-pic", "o-input", "o-poster", "c-img", "c-pic", "c-input", "c-poster", "slotted"];

async function openPage(path: string, host: "localhost" | "127.0.0.1" = "localhost"): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url(host, path));
  return page;
}

async function expectHidden(scope: Page | Frame, ids: string[], hidden = true): Promise<void> {
  for (const id of ids) expect(await isHiddenDeep(scope, id), id).toBe(hidden);
}

describe("shadow roots", () => {
  it("hides img, picture, input image and video poster in open and closed roots from the moment they are added", async () => {
    const page = await openPage("/page/shadow-kinds");
    expect(await syncChecks(page)).toEqual(["o-img:true", "c-img:true"]);
    await waitImagesCompleteDeep(page);
    await expectHidden(page, KINDS);
    expect(await redPixels(browser, page, [VIEWPORT], "shadow-kinds")).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides roots attached after their host is in the document and elements upgraded by a later define", async () => {
    const page = await openPage("/page/shadow-late");
    await page.evaluate(() => {
      const w = window as unknown as { __iv: { make(host: Element, mode: string, html: string): ShadowRoot }; __defineUp(): void };
      w.__iv.make(document.getElementById("late-host")!, "open", '<img id="late-img" src="/img?w=200&h=150">');
      w.__defineUp();
    });
    expect(await syncChecks(page)).toEqual(["late-img:true", "up-open-img:true", "up-closed-img:true"]);
    await waitImagesCompleteDeep(page);
    await expectHidden(page, ["late-img", "up-open-img", "up-closed-img"]);
    expect(await redPixels(browser, page, [VIEWPORT])).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides declarative roots, open, closed and nested", async () => {
    const page = await openPage("/page/shadow-decl");
    expect(await page.evaluate(() => (window as unknown as { __iv: { roots: unknown[] } }).__iv.roots.length)).toBe(3);
    await waitImagesCompleteDeep(page);
    await expectHidden(page, ["d-open-img", "d-nested-img", "d-closed-img"]);
    expect(await redPixels(browser, page, [VIEWPORT])).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it.each([
    ["block host", ""],
    ["inline host", "?inline"],
    ["page change during the pause", "?mutate"],
  ])("hides a declarative root the parser reaches after pausing inside its host, before it paints (%s)", async (_name, query) => {
    const page = await browser.newPage();
    await page.goto(server.url("localhost", `/stream/split-declarative${query}`));
    await waitImagesCompleteDeep(page);
    expect(await isHiddenDeep(page, "split-img")).toBe(true);
    expect(await redPixels(browser, page, [VIEWPORT])).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  // Found when parsing ends at the latest; before that it can paint (a gap of the design).
  it("hides a declarative root nested in one the parser paused inside", async () => {
    const page = await browser.newPage();
    await page.goto(server.url("localhost", "/stream/split-nested"));
    await page.waitForFunction(() => document.readyState === "complete");
    await waitImagesCompleteDeep(page);
    expect(await isHiddenDeep(page, "nested-img")).toBe(true);
    expect(await redPixels(browser, page, [VIEWPORT])).toEqual([0]);
  });

  it("hides a root inside a closed root and a root attached while its host was detached", async () => {
    const page = await openPage("/page/shadow-nested");
    expect(await syncChecks(page)).toEqual(["inner-img:true"]);
    await page.evaluate(() => document.body.append((window as unknown as { __detached: Element }).__detached));
    await waitImagesCompleteDeep(page);
    await expectHidden(page, ["inner-img", "det-img"]);
    expect(await redPixels(browser, page, [VIEWPORT])).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it.each([
    ["setHTMLUnsafe", false],
    ["a clone of a clonable root", true],
  ])("hides a root whose host is below the added node, made by %s", async (_name, clone) => {
    const page = await openPage("/page/inner");
    await page.evaluate((cloned) => {
      const html = '<p><span id="deep-host"><template shadowrootmode="open" shadowrootclonable><img id="deep-img" src="/img?w=200&h=150"></template></span></p>';
      const wrap = document.createElement("section");
      if (cloned) {
        const source = document.createElement("section");
        source.setHTMLUnsafe(html);
        wrap.append(...[...source.childNodes].map((node) => node.cloneNode(true)));
      } else {
        wrap.setHTMLUnsafe(html);
      }
      (window as unknown as { __iv: { watch(root: ShadowRoot): void } }).__iv.watch(wrap.querySelector("#deep-host")!.shadowRoot!);
      document.body.append(wrap);
    }, clone);
    await waitImagesCompleteDeep(page);
    expect(await isHiddenDeep(page, "deep-img")).toBe(true);
    expect(await redPixels(browser, page, await boxesDeep(page, ["deep-img"]))).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("releases a small image in a root and hides it again in the frame it grows past the limit", async () => {
    const page = await openPage("/page/shadow-grow");
    await waitImagesCompleteDeep(page);
    await waitShownDeep(page, "sg", true);

    const resize = (size: string) =>
      page.evaluate((side) => {
        const element = (window as unknown as { __iv: { find(id: string): HTMLElement } }).__iv.find("sg");
        Object.assign(element.style, { width: side, height: side });
      }, size);
    await resize("200px");
    await page.waitForFunction(() => (window as unknown as { __iv: { seen: Record<string, string> } }).__iv.seen.sg === "200x200");
    expect((await indicator(page)).violations).toEqual([]);
    expect(await isHiddenDeep(page, "sg")).toBe(true);

    await resize("32px");
    await waitShownDeep(page, "sg", true);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("keeps hiding when the page assigns its own adoptedStyleSheets and undoes marker changes in roots", async () => {
    const page = await openPage("/page/shadow-lit");
    await waitImagesCompleteDeep(page);
    for (const id of ["lit-open-icon", "lit-closed-icon"]) await waitShownDeep(page, id, true);
    await expectHidden(page, ["lit-open-big", "lit-closed-big"]);
    const bigBoxes = await boxesDeep(page, ["lit-open-big", "lit-closed-big"]);
    expect(await redPixels(browser, page, bigBoxes)).toEqual([0, 0]);

    // Checked in the same task as the assignment: the hiding sheet is back before the page goes on.
    const afterAssign = await page.evaluate(() => {
      const w = window as unknown as { __litRoots: Record<string, ShadowRoot>; __hostile: CSSStyleSheet };
      return Object.entries(w.__litRoots).map(([id, root]) => {
        root.adoptedStyleSheets = [w.__hostile];
        return `${id}:${getComputedStyle(root.getElementById(`${id}-big`)!).objectPosition}`;
      });
    });
    expect(afterAssign).toEqual(["lit-open:-100000px -100000px", "lit-closed:-100000px -100000px"]);

    await page.evaluate((attr) => (window as unknown as { __iv: { find(id: string): Element } }).__iv.find("lit-closed-icon").removeAttribute(attr), SHOWN);
    await waitShownDeep(page, "lit-closed-icon", true);
    const afterForgery = await page.evaluate(
      (attr) =>
        new Promise<{ marked: boolean; position: string }>((resolve) => {
          const big = (window as unknown as { __iv: { find(id: string): Element } }).__iv.find("lit-closed-big");
          big.setAttribute(attr, "");
          queueMicrotask(() => resolve({ marked: big.hasAttribute(attr), position: getComputedStyle(big).objectPosition }));
        }),
      SHOWN,
    );
    expect(afterForgery).toEqual({ marked: false, position: "-100000px -100000px" });
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("shows media in roots when hiding is globally off or the site is an exception, and hides it when on again", async () => {
    let page = await openPage("/page/shadow-kinds");
    await waitImagesCompleteDeep(page);
    const ids = ["o-img", "o-input", "o-poster", "c-img", "c-input", "c-poster", "slotted"];
    const boxes = await boxesDeep(page, ids);
    expect(await redPixels(browser, page, boxes)).toEqual(boxes.map(() => 0));

    await setIndicator(page, 48, false);
    await browser.writeSettings({ enabled: false });
    await waitOff(page, true);
    await expect.poll(async () => (await redPixels(browser, page, boxes)).every((red) => red > 0)).toBe(true);
    await expectHidden(page, ids, false);

    await setIndicator(page, 48, true);
    await browser.writeSettings({ enabled: true });
    await waitOff(page, false);
    expect(await redPixels(browser, page, boxes)).toEqual(boxes.map(() => 0));
    expect((await indicator(page)).violations).toEqual([]);

    await page.close();
    await browser.writeSettings({}, ["localhost"]);
    page = await openPage("/page/shadow-kinds?nocheck");
    await waitOff(page, true);
    await waitImagesCompleteDeep(page);
    await expect.poll(async () => (await redPixels(browser, page, boxes)).every((red) => red > 0)).toBe(true);
  });

  it("applies icon limit changes to images in roots", async () => {
    const page = await openPage("/page/shadow-lit");
    await waitImagesCompleteDeep(page);
    for (const id of ["lit-open-icon", "lit-closed-icon"]) await waitShownDeep(page, id, true);

    await setIndicator(page, 16);
    await browser.writeSettings({ iconMaxPx: 16 });
    for (const id of ["lit-open-icon", "lit-closed-icon"]) await waitShownDeep(page, id, false);
    await expectHidden(page, ["lit-open-icon", "lit-closed-icon"]);

    await setIndicator(page, 48);
    await browser.writeSettings({ iconMaxPx: 48 });
    for (const id of ["lit-open-icon", "lit-closed-icon"]) await waitShownDeep(page, id, true);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides roots in same-origin frames and leaves cross-origin frames alone", async () => {
    const page = await openPage("/page/shadow-frames");
    const frame = (name: string) => {
      const found = page.frame({ name });
      if (found === null) throw new Error(`no frame ${name}`);
      return found;
    };
    const same = frame("same");
    const cross = frame("cross");
    await waitImagesCompleteDeep(same);
    await waitImagesCompleteDeep(cross);
    expect(await syncChecks(same)).toEqual(["o-img:true", "c-img:true"]);
    await expectHidden(same, KINDS);

    await waitOff(cross, true);
    await expectHidden(cross, KINDS, false);
    expect(await cross.evaluate(() => Element.prototype.attachShadow.toString().includes("[native code]"))).toBe(true);
    expect(await cross.evaluate(() => document.getElementById("open-host")!.shadowRoot!.adoptedStyleSheets.length)).toBe(0);
  });
});
