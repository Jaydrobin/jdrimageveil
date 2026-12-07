// Measures main-thread long tasks while a page with many images loads, while 1000 images are
// appended, and (when the extension has a content script) while iconMaxPx changes.
// Usage: node tools/repro/perf-hide.mjs <unpacked extension dir> [label]
// Images share three cached URLs: what grows with the page is the number of elements, and thousands
// of distinct requests stall the loader of a cloud container before the page finishes.
// Compare main and a task branch by building each one's dist/ to separate folders and running this
// on both in the same environment. IMAGE_VEIL_CHROMIUM overrides the browser path.
// Criteria (verification-scope guide, "Performance measurement"): longest task at most 100 ms or
// not longer than the baseline run, and no more tasks over 50 ms than the baseline run.
import http from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const extension = resolve(process.argv[2] ?? "dist");
const label = process.argv[3] ?? extension;
const REPEAT = 5;

function pageHtml() {
  const icons = Array.from({ length: 1000 }, (_, i) => `<img src="/img?w=24&h=24" width="24" height="24" data-i="${i}">`).join("");
  const photos = Array.from({ length: 2000 }, (_, i) => `<img src="/img?w=200&h=150" width="200" height="150" data-i="${i}">`).join("");
  const videos = Array.from({ length: 20 }, (_, i) => `<video width="160" height="120" poster="/img?w=160&h=120" data-i="${i}"></video>`).join("");
  return `<!doctype html><html><head><title>perf</title></head><body>${icons}${photos}${videos}</body></html>`;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://server");
  if (url.pathname === "/img") {
    const w = url.searchParams.get("w");
    const h = url.searchParams.get("h");
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
    response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#c33"/></svg>`);
    return;
  }
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  response.end(pageHtml());
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://localhost:${server.address().port}`;

// Injected by the script, not part of the app (guide: no measurement code in the app).
const OBSERVE = () => {
  window.__perf = { tasks: [], frames: [] };
  new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__perf.tasks.push(e.duration))).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => list.getEntries().forEach((e) => window.__perf.frames.push(e.duration))).observe({ type: "long-animation-frame", buffered: true });
};

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  executablePath: process.env.IMAGE_VEIL_CHROMIUM || undefined,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
context.setDefaultTimeout(60_000);
await context.addInitScript(OBSERVE);
context.on("page", (page) =>
  page.on("dialog", (dialog) => {
    console.error(`dialog: ${dialog.type()}: ${dialog.message()}`);
    void dialog.dismiss();
  }),
);

const results = { load: [], append: [], setting: [] };
const record = (name, perf) => {
  const step = { longest: Math.max(0, ...perf.tasks), over50: perf.tasks.filter((d) => d > 50).length, loaf: Math.max(0, ...perf.frames) };
  results[name].push(step);
  console.error(`${label}: ${name} ${JSON.stringify(step)}`);
};
const settled = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const takePerf = (page) =>
  page.evaluate(() => {
    const perf = { tasks: window.__perf.tasks.splice(0), frames: window.__perf.frames.splice(0) };
    return perf;
  });

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const hasContentScript = await worker.evaluate(() => (chrome.runtime.getManifest().content_scripts ?? []).length > 0);
  const page = await context.newPage();
  for (let run = 0; run < REPEAT; run++) {
    console.error(`${label}: repetition ${run + 1}/${REPEAT}`);
    await page.goto(`${base}/?r=${run}`);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await settled(page);
    record("load", await takePerf(page));

    // Inside a page task: long tasks are not reported for work run by the DevTools protocol itself.
    await page.evaluate(
      () =>
        new Promise((done) =>
          setTimeout(() => {
            const box = document.createElement("div");
            for (let i = 0; i < 1000; i++) {
              const image = document.createElement("img");
              image.width = i % 2 ? 24 : 200;
              image.height = i % 2 ? 24 : 150;
              image.src = `/img?w=${image.width}&h=${image.height}`;
              box.append(image);
            }
            document.body.append(box);
            done();
          }),
        ),
    );
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await settled(page);
    record("append", await takePerf(page));

    if (hasContentScript) {
      const maxPx = run % 2 ? 48 : 16;
      await worker.evaluate((limit) => chrome.storage.local.set({ imageVeil: { schemaVersion: 1, revision: Date.now(), settings: { iconMaxPx: limit }, exceptions: [] } }), maxPx);
      await page.waitForFunction((limit) => {
        const icon = document.querySelector('img[width="24"]');
        return icon.hasAttribute("data-imageveil-shown") === limit >= 24;
      }, maxPx);
      await settled(page);
      record("setting", await takePerf(page));
    }
  }
} finally {
  // Close once, give it a few seconds, then end the process.
  await Promise.race([context.close(), new Promise((done) => setTimeout(done, 5_000).unref())]);
  server.close();
}

const summary = Object.fromEntries(
  Object.entries(results)
    .filter(([, runs]) => runs.length > 0)
    .map(([name, runs]) => [
      name,
      { longestTaskMs: Math.round(Math.max(...runs.map((r) => r.longest))), tasksOver50: runs.reduce((n, r) => n + r.over50, 0), longestLoafMs: Math.round(Math.max(...runs.map((r) => r.loaf))) },
    ]),
);
console.log(JSON.stringify({ label, repetitions: REPEAT, ...summary }, null, 2));
process.exit(0);
