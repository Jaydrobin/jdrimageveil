import { chromium, type BrowserContext, type Frame, type Page, type Worker } from "playwright";
import { DEFAULT_SETTINGS, STORAGE_KEY, toStored, type Settings } from "../../src/storage/schema";
import { DIST, distBuilt, env, saveShot, toBase64 } from "./node.mjs";

export const SHOWN = "data-imageveil-shown";
export const OFF_ATTR = "data-imageveil-off";
const STEP_TIMEOUT_MS = 10_000;

export interface Browser {
  context: BrowserContext;
  serviceWorker(): Promise<Worker>;
  newPage(): Promise<Page>;
  reset(): Promise<void>;
  writeSettings(settings: Partial<Settings>, exceptions?: string[]): Promise<void>;
  writeRaw(value: unknown): Promise<void>;
  activeTabId(): Promise<number>;
  openExtensionPage(path: string, targetTabId?: number): Promise<Page>;
  close(): Promise<void>;
  dialogs: string[];
}

// One browser per test file with a fresh temporary profile. A persistent context (needed to load
// an unpacked extension) cannot open new contexts, so scenarios reset by closing their pages and
// clearing the extension's storage instead.
export async function launch(): Promise<Browser> {
  if (!distBuilt()) throw new Error("dist/ is missing: run npm run build first");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    executablePath: env("IMAGE_VEIL_CHROMIUM"),
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  context.setDefaultTimeout(STEP_TIMEOUT_MS);
  const dialogs: string[] = [];
  let revision = 0;

  async function serviceWorker(): Promise<Worker> {
    return context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  }

  async function newPage(): Promise<Page> {
    const page = await context.newPage();
    page.on("dialog", (dialog) => {
      dialogs.push(`${dialog.type()}: ${dialog.message()}`);
      void dialog.dismiss();
    });
    return page;
  }

  return {
    context,
    dialogs,
    serviceWorker,
    newPage,
    async reset() {
      await Promise.all(context.pages().map((page) => page.close()));
      const worker = await serviceWorker();
      // Closing a paused tab makes the service worker drop its record, and the record goes last.
      await worker.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const check = async () => {
              const keys = Object.keys(await chrome.storage.session.get(null));
              if (!keys.some((key) => /^pause\.\d+$/.test(key))) {
                chrome.storage.onChanged.removeListener(check);
                resolve();
              }
            };
            chrome.storage.onChanged.addListener(check);
            void check();
          }),
      );
      await worker.evaluate(() => Promise.all([chrome.storage.local.clear(), chrome.storage.session.clear()]));
      revision = 0;
      const left = await worker.evaluate(async () => ({ ...(await chrome.storage.local.get(null)), ...(await chrome.storage.session.get(null)) }));
      if (Object.keys(left).length !== 0) throw new Error(`storage not empty after reset: ${JSON.stringify(left)}`);
    },
    async writeSettings(settings, exceptions = []) {
      revision += 1;
      const value = toStored(revision, { ...DEFAULT_SETTINGS, ...settings }, exceptions);
      await (await serviceWorker()).evaluate(([key, stored]) => chrome.storage.local.set({ [key]: stored }), [STORAGE_KEY, value] as const);
    },
    async writeRaw(value) {
      await (await serviceWorker()).evaluate(([key, stored]) => chrome.storage.local.set({ [key]: stored }), [STORAGE_KEY, value] as const);
    },
    async activeTabId() {
      const id = await (await serviceWorker()).evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id);
      if (id === undefined) throw new Error("no active tab");
      return id;
    },
    // The real popup cannot be driven (it is not a page Playwright sees), so popup.html opens as a
    // tab; with a target, its query for the active tab answers with that tab, and everything else
    // stays real.
    async openExtensionPage(path, targetTabId) {
      const worker = await serviceWorker();
      const origin = `chrome-extension://${new URL(worker.url()).host}`;
      const page = await newPage();
      if (targetTabId !== undefined) {
        await page.addInitScript((id: number) => {
          chrome.tabs.query = (async () => [{ id }]) as unknown as typeof chrome.tabs.query;
        }, targetTabId);
      }
      await page.goto(`${origin}/${path}`);
      return page;
    },
    async close() {
      // Close once, give it a few seconds, then let Playwright kill the process.
      const closing = context.close();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise((resolve) => (timer = setTimeout(resolve, 5_000))); // fixed-wait: bounded wait for one close reply
      await Promise.race([closing, limit]);
      clearTimeout(timer);
    },
  };
}

// Called when a scenario fails: what was on screen when the failing step stopped.
export async function recordState(browser: Browser, name: string): Promise<void> {
  const shots = env("IMAGE_VEIL_SHOTS");
  for (const [index, page] of browser.context.pages().entries()) {
    console.error(`state after failure in "${name}": page ${index} at ${page.url()}; dialogs: ${browser.dialogs.join(" | ") || "none"}`);
    if (shots) await saveShot(shots, `failed-${name.replace(/\W+/g, "-")}-${index}`, await page.screenshot());
  }
}

export type Scope = Page | Frame;

export async function waitShown(scope: Scope, id: string, shown: boolean): Promise<void> {
  await scope.waitForFunction(
    ([elementId, attr, want]) => document.getElementById(elementId as string)?.hasAttribute(attr as string) === want,
    [id, SHOWN, shown] as const,
  );
}

export async function waitOff(scope: Scope, off: boolean): Promise<void> {
  await scope.waitForFunction(([attr, want]) => document.documentElement.hasAttribute(attr as string) === want, [OFF_ATTR, off] as const);
}

export async function waitImagesComplete(scope: Scope): Promise<void> {
  await scope.waitForFunction(() => [...document.images].every((image) => image.complete));
}

// Appends a small image after everything loaded and waits for its release: its ResizeObserver
// notification comes in a rendering step after every earlier layout change, so all of those have
// been classified by then. Only meaningful while small images are released.
export async function settle(scope: Scope): Promise<void> {
  await waitImagesComplete(scope);
  await scope.evaluate(() => {
    const sentinel = document.createElement("img");
    sentinel.id = "sentinel";
    sentinel.src = "/img?w=12&h=12&c=00aa00";
    document.body.append(sentinel);
  });
  await waitImagesComplete(scope);
  await waitShown(scope, "sentinel", true);
}

export async function isHidden(scope: Scope, selector: string): Promise<boolean> {
  return scope.evaluate(
    ([sel, attr]) => {
      const element = document.querySelector(sel as string);
      if (element === null) throw new Error(`missing ${sel}`);
      return getComputedStyle(element).objectPosition === "-100000px -100000px" && !element.hasAttribute(attr as string);
    },
    [selector, SHOWN] as const,
  );
}

export async function indicator(page: Scope): Promise<{ first: { hidden: boolean; shown: boolean }; violations: unknown[] }> {
  return page.evaluate(() => {
    const iv = (window as unknown as { __iv: { first: { hidden: boolean; shown: boolean }; violations: unknown[] } }).__iv;
    return { first: iv.first, violations: iv.violations };
  });
}

export async function setIndicator(page: Scope, limit: number, check = true): Promise<void> {
  await page.evaluate(
    ([max, on]) => {
      const iv = (window as unknown as { __iv: { limit: number; check: boolean } }).__iv;
      iv.limit = max as number;
      iv.check = on as boolean;
    },
    [limit, check] as const,
  );
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`no box for ${selector}`);
  return box;
}

// Counts pure red pixels (the test images' color) inside each box of a fresh screenshot. The
// screenshot is decoded by the browser itself in a canvas, so no image library is needed.
export async function redPixels(browser: Browser, page: Page, boxes: Box[], name?: string): Promise<number[]> {
  const png = await page.screenshot();
  const shots = env("IMAGE_VEIL_SHOTS");
  if (shots && name) await saveShot(shots, name, png);
  const decoder = await browser.context.newPage();
  try {
    return await decoder.evaluate(
      async ([base64, areas]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, image.width, image.height).data;
        return (areas as Box[]).map((box) => {
          let red = 0;
          for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(image.height, box.y + box.height); y++) {
            for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(image.width, box.x + box.width); x++) {
              const i = (y * image.width + x) * 4;
              if (data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! < 60) red++;
            }
          }
          return red;
        });
      },
      [toBase64(png), boxes] as const,
    );
  } finally {
    await decoder.close();
  }
}

export const VIEWPORT: Box = { x: 0, y: 0, width: 1280, height: 800 };

// Elements inside shadow roots, open or closed, that the test page watches (__iv.find in pages.ts).
type DeepWindow = { __iv: { find(id: string): Element | null; roots: ShadowRoot[]; sync: string[] } };

export async function isHiddenDeep(scope: Scope, id: string): Promise<boolean> {
  return scope.evaluate(
    ([elementId, attr]) => {
      const element = (window as unknown as DeepWindow).__iv.find(elementId as string);
      if (element === null) throw new Error(`missing #${elementId}`);
      return getComputedStyle(element).objectPosition === "-100000px -100000px" && !element.hasAttribute(attr as string);
    },
    [id, SHOWN] as const,
  );
}

export async function waitShownDeep(scope: Scope, id: string, shown: boolean): Promise<void> {
  await scope.waitForFunction(
    ([elementId, attr, want]) => (window as unknown as DeepWindow).__iv.find(elementId as string)?.hasAttribute(attr as string) === want,
    [id, SHOWN, shown] as const,
  );
}

export async function waitImagesCompleteDeep(scope: Scope): Promise<void> {
  await scope.waitForFunction(() => {
    const iv = (window as unknown as DeepWindow).__iv;
    const images = [...document.images, ...iv.roots.flatMap((root) => [...root.querySelectorAll("img")])];
    return images.every((image) => image.complete);
  });
}

export async function boxesDeep(page: Page, ids: string[]): Promise<Box[]> {
  return page.evaluate((elementIds) => {
    const iv = (window as unknown as DeepWindow).__iv;
    return elementIds.map((elementId) => {
      const element = iv.find(elementId);
      if (element === null) throw new Error(`missing #${elementId}`);
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
  }, ids);
}

export async function syncChecks(page: Scope): Promise<string[]> {
  return page.evaluate(() => (window as unknown as DeepWindow).__iv.sync);
}

export const BG = "data-imageveil-bg";

export interface BgPart {
  tokens: string;
  // Every background layer of the part is sized 0 (hidden).
  hidden: boolean;
  icon: boolean;
}

// The state of an element's part (element itself, ::before or ::after), also inside watched roots.
export async function bgPart(scope: Scope, id: string, part: "" | "::before" | "::after" = ""): Promise<BgPart> {
  return scope.evaluate(
    ([elementId, pseudo, attr]) => {
      const element = (window as unknown as DeepWindow).__iv.find(elementId as string);
      if (element === null) throw new Error(`missing #${elementId}`);
      const style = getComputedStyle(element, (pseudo as string) || null);
      return {
        tokens: element.getAttribute(attr as string) ?? "",
        hidden: style.backgroundSize.split(",").every((size) => size.trim() === "0px 0px"),
        icon: style.borderImageSource.startsWith('url("data:image/svg+xml'),
      };
    },
    [id, part, BG] as const,
  );
}

export async function waitBgTokens(scope: Scope, id: string, has: string, present = true): Promise<void> {
  await scope.waitForFunction(
    ([elementId, attr, token, want]) => {
      const element = (window as unknown as DeepWindow).__iv.find(elementId as string);
      return element !== null && (element.getAttribute(attr as string) ?? "").split(" ").includes(token as string) === want;
    },
    [id, BG, has, present] as const,
  );
}

export async function blinks(scope: Scope): Promise<string[]> {
  return scope.evaluate(() => (window as unknown as { __iv: { blinks: string[] } }).__iv.blinks);
}

export const STYLE_ATTR = "data-imageveil-style";
export const PREVIEW = "data-imageveil-preview";

// Computed values of an element or its pseudo-element, also inside watched roots, with its tokens.
export async function computed(scope: Scope, id: string, properties: string[], part: "" | "::before" | "::after" = ""): Promise<Record<string, string>> {
  return scope.evaluate(
    ([elementId, pseudo, names, attr]) => {
      const element = (window as unknown as DeepWindow).__iv.find(elementId as string);
      if (element === null) throw new Error(`missing #${elementId}`);
      const style = getComputedStyle(element, (pseudo as string) || null);
      const values: Record<string, string> = { tokens: element.getAttribute(attr as string) ?? "" };
      for (const name of names as string[]) values[name] = style.getPropertyValue(name);
      return values;
    },
    [id, part, properties, BG] as const,
  );
}

// The html element's style attribute: null for the broken-image icon.
export async function waitStyle(scope: Scope, style: string | null): Promise<void> {
  await scope.waitForFunction(([attr, want]) => document.documentElement.getAttribute(attr as string) === want, [STYLE_ATTR, style] as const);
}

export async function setSweeping(scope: Scope, on: boolean, blur = 20): Promise<void> {
  await scope.evaluate(
    ([sweeping, radius]) => {
      const iv = (window as unknown as { __iv: { sweeping: boolean; blur: number } }).__iv;
      iv.sweeping = sweeping as boolean;
      iv.blur = radius as number;
    },
    [on, blur] as const,
  );
}
