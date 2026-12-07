import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { boxesDeep, boxOf, computed, indicator, launch, PREVIEW, recordState, redPixels, waitBgTokens, waitStyle, type Box, type Browser } from "./harness";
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

async function openPreview(): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url("localhost", "/page/preview"));
  await page.waitForFunction(() => document.readyState === "complete" && [...document.images].every((image) => image.complete));
  await waitBgTokens(page, "bgphoto", "icon-self");
  await waitBgTokens(page, "hero2", "icon-self");
  await page.waitForFunction(() => document.getElementById("icon2")!.hasAttribute("data-imageveil-shown"));
  await frames(page);
  return page;
}

function frames(page: Page): Promise<void> {
  return page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

// Every element shown as the preview, in the document and in watched roots.
async function previewed(page: Page): Promise<string[]> {
  return page.evaluate((attr) => {
    const iv = (window as unknown as { __iv: { roots: ShadowRoot[] } }).__iv;
    return [document, ...iv.roots].flatMap((scope) => [...scope.querySelectorAll(`[${attr}=""]`)].map((element) => element.id));
  }, PREVIEW);
}

async function waitPreviewed(page: Page, ids: string[]): Promise<void> {
  await expect.poll(() => previewed(page)).toEqual(ids);
}

// Points inside an element, away from its edges.
async function pointAt(page: Page, id: string, dx = 30, dy = 30): Promise<{ x: number; y: number }> {
  const [box] = await boxesDeep(page, [id]);
  return { x: box!.x + dx, y: box!.y + dy };
}

async function moveTo(page: Page, id: string, dx?: number, dy?: number): Promise<void> {
  const { x, y } = await pointAt(page, id, dx, dy);
  await page.mouse.move(x, y, { steps: 2 });
}

async function red(page: Page, ids: string[]): Promise<number[]> {
  const boxes: Box[] = await boxesDeep(page, ids);
  return redPixels(browser, page, boxes);
}

describe("preview", () => {
  it("shows only the image under the pointer while the key is held, and hides it on keyup", async () => {
    const page = await openPreview();
    await page.mouse.move(5, 5);
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await waitPreviewed(page, ["a"]);
    await frames(page);
    const [a, b, linked] = await red(page, ["a", "b", "linked"]);
    expect(a).toBeGreaterThan(0);
    expect([b, linked]).toEqual([0, 0]);
    await page.keyboard.up("Alt");
    await waitPreviewed(page, []);
    await frames(page);
    expect(await red(page, ["a"])).toEqual([0]);
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("follows the pointer to a neighbor and ends over empty space", async () => {
    const page = await openPreview();
    // html and body hold the page's own background, behind everything: never previewed.
    await page.evaluate(() => {
      document.documentElement.style.background = "url(/img?w=300&h=200)";
      document.body.style.background = "url(/img?w=300&h=150)";
    });
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await waitPreviewed(page, ["a"]);
    await moveTo(page, "b");
    await waitPreviewed(page, ["b"]);
    await page.mouse.move(1200, 780, { steps: 2 });
    await waitPreviewed(page, []);
    await page.keyboard.up("Alt");
  });

  it("ends on window blur, on visibilitychange and on a move without the key (a lost keyup)", async () => {
    const page = await openPreview();
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await waitPreviewed(page, ["a"]);
    await page.evaluate(() => (document.getElementById("frame") as HTMLIFrameElement).contentWindow!.focus());
    await waitPreviewed(page, []);
    // Focus in the frame takes the keyboard away from this document: moving does not start again.
    await moveTo(page, "b");
    await frames(page);
    expect(await previewed(page)).toEqual([]);
    await page.evaluate(() => (document.getElementById("field") as HTMLInputElement).focus());
    await moveTo(page, "a", 40, 40);
    await waitPreviewed(page, ["a"]);
    // A headless tab never becomes hidden, so the event is dispatched by the page.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await waitPreviewed(page, []);
    await moveTo(page, "a", 50, 50);
    await waitPreviewed(page, ["a"]);
    // The browser reports the key released on the next pointer move, as when its keyup went elsewhere.
    const session = await browser.context.newCDPSession(page);
    const { x, y } = await pointAt(page, "a", 60, 60);
    await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers: 0 });
    await waitPreviewed(page, []);
    await page.keyboard.up("Alt");
  });

  it("ends when the pointer leaves the window and when the settings change", async () => {
    const page = await openPreview();
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await waitPreviewed(page, ["a"]);
    // Ending events are taken from any source.
    await page.evaluate(() => document.getElementById("a")!.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: null })));
    await waitPreviewed(page, []);
    await moveTo(page, "b");
    await waitPreviewed(page, ["b"]);
    await browser.writeSettings({ style: "solid" });
    await waitPreviewed(page, []);
    await page.keyboard.up("Alt");
    expect((await indicator(page)).violations).toEqual([]);
  });

  it("hides an ended preview at once, whatever transition the page sets", async () => {
    const page = await openPreview();
    // An inline box gets no icon or blur token: only the rule that stops its layers hides it again.
    await page.evaluate(() =>
      document.body.insertAdjacentHTML("beforeend", `<p><span id="inline" style="background: url(/img?w=300&h=200) 0 0 / 300px 200px; transition: background-size 2s linear; padding: 40px 120px;">Inline</span></p>`),
    );
    await frames(page);
    await frames(page);
    await page.keyboard.down("Alt");
    await moveTo(page, "inline", 60, 20);
    await waitPreviewed(page, ["inline"]);
    await frames(page);
    await page.keyboard.up("Alt");
    const sizes = await page.evaluate(
      () =>
        new Promise<string[]>((done) => {
          const inline = document.getElementById("inline")!;
          const seen: string[] = [];
          const step = () => {
            seen.push(getComputedStyle(inline).backgroundSize);
            if (seen.length < 4) requestAnimationFrame(step);
            else done(seen);
          };
          requestAnimationFrame(step);
        }),
    );
    expect(sizes).toEqual(["0px 0px", "0px 0px", "0px 0px", "0px 0px"]);
    expect(await previewed(page)).toEqual([]);
  });

  it("shows nothing for the key alone, for page-dispatched moves, and ends on another key", async () => {
    const page = await openPreview();
    await moveTo(page, "a");
    await page.keyboard.down("Alt");
    await frames(page);
    expect(await previewed(page)).toEqual([]);
    await page.keyboard.up("Alt");
    const { x, y } = await pointAt(page, "a", 40, 40);
    await page.evaluate(([cx, cy]) => {
      document.getElementById("a")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, composed: true, altKey: true, clientX: cx, clientY: cy }));
    }, [x, y] as const);
    await frames(page);
    expect(await previewed(page)).toEqual([]);
    await page.keyboard.down("Alt");
    await moveTo(page, "a", 50, 50);
    await waitPreviewed(page, ["a"]);
    await page.keyboard.press("c");
    await waitPreviewed(page, []);
    await page.keyboard.up("Alt");
  });

  it("shows the topmost hidden element where elements overlap", async () => {
    const page = await openPreview();
    await page.keyboard.down("Alt");
    for (const [target, at, dx, dy] of [
      ["linked", "linked", 30, 30],
      ["onbg", "onbg", 30, 30],
      ["bgphoto", "bgphoto", 250, 150],
      ["under", "overlay", 30, 30],
      // The released icon shows already; the photo behind it is what is hidden.
      ["hero2", "icon2", 5, 5],
      ["vid", "vid", 30, 30],
    ] as const) {
      await moveTo(page, at, dx, dy);
      await waitPreviewed(page, [target]);
    }
    await page.keyboard.up("Alt");
    await waitPreviewed(page, []);
  });

  it("shows one image inside an open or a closed root", async () => {
    const page = await openPreview();
    await page.keyboard.down("Alt");
    for (const id of ["po-img", "pc-img"]) {
      await moveTo(page, id);
      await waitPreviewed(page, [id]);
      await frames(page);
      const [inside, other] = await red(page, [id, id === "po-img" ? "pc-img" : "po-img"]);
      expect(inside).toBeGreaterThan(0);
      expect(other).toBe(0);
    }
    await page.keyboard.up("Alt");
    await waitPreviewed(page, []);
  });

  it("shows a blurred image sharp and a background without its icon", async () => {
    await browser.writeSettings({ style: "blur" });
    const page = await openPreview();
    await waitStyle(page, "blur");
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await waitPreviewed(page, ["a"]);
    expect(await computed(page, "a", ["filter", "object-position", "transition-property"])).toMatchObject({ filter: "none", "object-position": "50% 50%", "transition-property": "none" });
    expect(await computed(page, "b", ["filter"])).toMatchObject({ filter: "blur(20px)" });
    await moveTo(page, "bgphoto", 250, 150);
    await waitPreviewed(page, ["bgphoto"]);
    expect(await computed(page, "bgphoto", ["background-size", "border-image-source"])).toMatchObject({ "background-size": "auto", "border-image-source": "none" });
    await page.keyboard.up("Alt");
  });

  it.each([
    ["ctrl", "Control"],
    ["shift", "Shift"],
  ] as const)("uses %s as the preview key, and then Alt does nothing", async (previewKey, key) => {
    await browser.writeSettings({ previewKey });
    const page = await openPreview();
    await page.keyboard.down("Alt");
    await moveTo(page, "a");
    await frames(page);
    expect(await previewed(page)).toEqual([]);
    await page.keyboard.up("Alt");
    await page.keyboard.down(key);
    await moveTo(page, "a", 40, 40);
    await waitPreviewed(page, ["a"]);
    await page.keyboard.up(key);
    await waitPreviewed(page, []);
  });

  it("removes a preview attribute the page forges or copies", async () => {
    const page = await openPreview();
    const forged = await page.evaluate(
      (attr) =>
        new Promise<boolean>((done) => {
          const b = document.getElementById("b")!;
          // The page's observer runs after the extension's, before any paint.
          new MutationObserver(() => done(b.hasAttribute(attr))).observe(b, { attributes: true });
          b.setAttribute(attr, "");
        }),
      PREVIEW,
    );
    expect(forged).toBe(false);
    await page.keyboard.down("Alt");
    await moveTo(page, "linked");
    await waitPreviewed(page, ["linked"]);
    const copied = await page.evaluate(
      (attr) =>
        new Promise<boolean>((done) => {
          const copy = document.getElementById("link")!.cloneNode(true) as Element;
          copy.querySelector("img")!.id = "copy";
          new MutationObserver(() => done(copy.querySelector("img")!.hasAttribute(attr))).observe(document.body, { childList: true });
          document.body.append(copy);
        }),
      PREVIEW,
    );
    expect(copied).toBe(false);
    // Elements already inside a root when it is found are reported by no mutation.
    const declarative = await page.evaluate(
      (attr) =>
        new Promise<boolean>((done) => {
          const holder = document.body.appendChild(document.createElement("div"));
          new MutationObserver(() => done(holder.firstElementChild!.shadowRoot!.getElementById("dsd")!.hasAttribute(attr))).observe(holder, { childList: true });
          holder.setHTMLUnsafe(`<div><template shadowrootmode="open"><img id="dsd" ${attr} src="/img?w=200&h=150"></template></div>`);
        }),
      PREVIEW,
    );
    expect(declarative).toBe(false);
    expect(await previewed(page)).toEqual(["linked"]);
    await page.keyboard.up("Alt");
    await waitPreviewed(page, []);
    expect(await boxOf(page, "#copy")).toMatchObject({ width: 200, height: 150 });
  });
});
