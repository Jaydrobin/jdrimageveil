// Measures main-thread long tasks while a page with many images loads, while many more are
// appended, and (when the extension has a content script) while iconMaxPx changes; while the pointer
// sweeps across the page in 60 steps without a key and with Alt held (with animation-frame intervals);
// and, where the build has hiding styles, while the style goes brokenIcon -> blur -> solid -> brokenIcon.
// Usage: node tools/repro/perf-hide.mjs <unpacked extension dir> [label] [images|shadow|backgrounds]
// images: 3000 img and 20 video in the document; 1000 img appended.
// shadow: 600 custom elements whose roots (half open, half closed) assign adoptedStyleSheets and hold
// a 24 px icon and a 200x150 image, plus 200 declarative roots with one image; 600 more appended.
// backgrounds: 1000 cards, each a 200x150 url() background holding a 24 px sprite, a link with a 12 px
// ::after sprite, a 200x8 gradient bar and a paragraph, plus 20 1200x300 heroes with a ::before photo;
// 500 cards appended; a class on body toggled that moves the cards' background position.
// Images share three cached URLs: what grows with the page is the number of elements, and thousands
// of distinct requests stall the loader of a cloud container before the page finishes.
// Compare main and a task branch by building each one's dist/ to separate folders and running this
// on both in the same environment. IMAGE_VEIL_CHROMIUM overrides the browser path.
// Criteria (verification-scope guide, "Performance measurement"): longest task at most 100 ms or
// not longer than the baseline run, and no more tasks over 50 ms than the baseline run.
import { readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const extension = resolve(process.argv[2] ?? "dist");
const label = process.argv[3] ?? extension;
const kind = process.argv[4] ?? "images";
const REPEAT = 5;

function imagesHtml() {
  const icons = Array.from({ length: 1000 }, (_, i) => `<img src="/img?w=24&h=24" width="24" height="24" data-i="${i}">`).join("");
  const photos = Array.from({ length: 2000 }, (_, i) => `<img src="/img?w=200&h=150" width="200" height="150" data-i="${i}">`).join("");
  const videos = Array.from({ length: 20 }, (_, i) => `<video width="160" height="120" poster="/img?w=160&h=120" data-i="${i}"></video>`).join("");
  return `<!doctype html><html><head><title>perf</title></head><body>${icons}${photos}${videos}</body></html>`;
}

function shadowHtml() {
  const cards = Array.from({ length: 600 }, (_, i) => `<x-card${i % 2 ? " data-closed" : ""}></x-card>`).join("");
  const declarative = Array.from({ length: 200 }, () => `<div><template shadowrootmode="open"><img src="/img?w=200&h=150" width="200" height="150"></template></div>`).join("");
  return `<!doctype html><html><head><title>perf</title><script>
window.__roots = [];
const cardSheet = new CSSStyleSheet();
cardSheet.replaceSync(":host { display: inline-block; }");
customElements.define("x-card", class extends HTMLElement {
  connectedCallback() {
    if (this.__made) return;
    this.__made = true;
    const root = this.attachShadow({ mode: this.hasAttribute("data-closed") ? "closed" : "open" });
    root.adoptedStyleSheets = [cardSheet];
    root.innerHTML = '<img src="/img?w=24&h=24" width="24" height="24"><img src="/img?w=200&h=150" width="200" height="150">';
    __roots.push(root);
  }
});
</script></head><body>${cards}${declarative}<script>for (const d of document.querySelectorAll("div")) if (d.shadowRoot) __roots.push(d.shadowRoot);</script></body></html>`;
}

const CARD = '<div class="card"><span class="ico"></span><a class="more" href="#">more</a><div class="bar"></div><p>card text</p></div>';

function backgroundsHtml() {
  const style = `<style>
.card { display: inline-block; width: 200px; height: 150px; margin: 2px; background: url(/img?w=200&h=150) center / cover; }
.alt .card { background-position: 10px 10px; }
.ico { display: inline-block; width: 24px; height: 24px; background: url(/img?w=24&h=24); }
.more::after { content: ""; display: inline-block; width: 12px; height: 12px; background: url(/img?w=24&h=24) 0 0 / 12px 12px; }
.bar { width: 200px; height: 8px; background: linear-gradient(#ccc, #eee); }
.hero { position: relative; width: 1200px; height: 300px; }
.hero::before { content: ""; position: absolute; inset: 0; background: url(/img?w=200&h=150) center / cover; }
</style>`;
  const heroes = Array.from({ length: 20 }, () => '<div class="hero"></div>').join("");
  return `<!doctype html><html><head><title>perf</title>${style}</head><body>${heroes}${CARD.repeat(1000)}</body></html>`;
}

// Each kind's page, its append action, the wait for all its images, and the icon whose marker
// shows that a settings change has been applied. The functions run in the page.
const KINDS = {
  images: {
    html: imagesHtml,
    append: () => {
      const box = document.createElement("div");
      for (let i = 0; i < 1000; i++) {
        const image = document.createElement("img");
        image.width = i % 2 ? 24 : 200;
        image.height = i % 2 ? 24 : 150;
        image.src = `/img?w=${image.width}&h=${image.height}`;
        box.append(image);
      }
      document.body.append(box);
    },
    complete: () => [...document.images].every((image) => image.complete),
    icon: () => document.querySelector('img[width="24"]'),
  },
  shadow: {
    html: shadowHtml,
    append: () => {
      const box = document.createElement("div");
      for (let i = 0; i < 600; i++) {
        const card = document.createElement("x-card");
        if (i % 2) card.setAttribute("data-closed", "");
        box.append(card);
      }
      document.body.append(box);
    },
    complete: () => [...document.images, ...window.__roots.flatMap((root) => [...root.querySelectorAll("img")])].every((image) => image.complete),
    icon: () => window.__roots[0].querySelector('img[width="24"]'),
  },
  backgrounds: {
    html: backgroundsHtml,
    append: new Function(`const box = document.createElement("div"); box.innerHTML = ${JSON.stringify(CARD)}.repeat(500); document.body.append(box);`),
    complete: () => document.readyState === "complete",
    icon: () => document.querySelector(".ico"),
    released: (element) => (element.getAttribute("data-imageveil-bg") ?? "").split(" ").includes("shown-self"),
    toggle: () => document.body.classList.toggle("alt"),
    hides: (dir) => readFileSync(`${dir}/content.css`, "utf8").includes("data-imageveil-bg"),
  },
};
const scenario = KINDS[kind];
if (scenario === undefined) throw new Error(`unknown page kind ${kind}`);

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
  response.end(scenario.html());
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://localhost:${server.address().port}`;

// Injected by the script, not part of the app (guide: no measurement code in the app).
const OBSERVE = () => {
  window.__perf = { tasks: [], frames: [], raf: [] };
  let last = 0;
  const tick = (now) => {
    if (last > 0) window.__perf.raf.push(now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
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

const results = { load: [], append: [], toggle: [], setting: [], style: [], sweep: [], sweepAlt: [] };
const percentile = (values, p) => (values.length === 0 ? 0 : [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))]);
const record = (name, perf) => {
  const step = { longest: Math.max(0, ...perf.tasks), over50: perf.tasks.filter((d) => d > 50).length, loaf: Math.max(0, ...perf.frames) };
  if (name.startsWith("sweep")) Object.assign(step, { rafP95: percentile(perf.raf, 0.95), rafMax: Math.max(0, ...perf.raf) });
  results[name].push(step);
  console.error(`${label}: ${name} ${JSON.stringify(step)}`);
};
const settled = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const takePerf = (page) =>
  page.evaluate(() => {
    const perf = { tasks: window.__perf.tasks.splice(0), frames: window.__perf.frames.splice(0), raf: window.__perf.raf.splice(0) };
    return perf;
  });

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // A settings change can only be waited for where the build hides this page's images: any content
  // script for the document, the main-world script too for shadow roots.
  const scripts = await worker.evaluate(() => (chrome.runtime.getManifest().content_scripts ?? []).map((entry) => entry.world ?? "ISOLATED"));
  const hasContentScript = (kind === "shadow" ? scripts.includes("MAIN") : scripts.length > 0) && (scenario.hides?.(extension) ?? true);
  const released = (scenario.released ?? ((element) => element.hasAttribute("data-imageveil-shown"))).toString();
  const hasStyles = hasContentScript && readFileSync(`${extension}/content.css`, "utf8").includes("data-imageveil-style");
  const page = await context.newPage();
  for (let run = 0; run < REPEAT; run++) {
    console.error(`${label}: repetition ${run + 1}/${REPEAT}`);
    await page.goto(`${base}/?r=${run}`);
    await page.waitForFunction(scenario.complete);
    await settled(page);
    record("load", await takePerf(page));

    // Inside a page task: long tasks are not reported for work run by the DevTools protocol itself.
    await page.evaluate(
      (source) =>
        new Promise((done) =>
          setTimeout(() => {
            new Function(`(${source})()`)();
            done();
          }),
        ),
      scenario.append.toString(),
    );
    await page.waitForFunction(scenario.complete);
    await settled(page);
    record("append", await takePerf(page));

    if (scenario.toggle) {
      await page.evaluate((source) => new Promise((done) => setTimeout(() => { new Function(`(${source})()`)(); done(); })), scenario.toggle.toString());
      await settled(page);
      record("toggle", await takePerf(page));
    }

    const maxPx = run % 2 ? 48 : 16;
    if (hasContentScript) {
      await worker.evaluate((limit) => chrome.storage.local.set({ imageVeil: { schemaVersion: 1, revision: Date.now(), settings: { iconMaxPx: limit }, exceptions: [] } }), maxPx);
      await page.waitForFunction(
        ([source, test, limit]) => new Function(`return (${test})`)()(new Function(`return (${source})()`)()) === limit >= 24,
        [scenario.icon.toString(), released, maxPx],
      );
      await settled(page);
      record("setting", await takePerf(page));
    }

    if (hasStyles) {
      for (const [style, attribute] of [["blur", "blur"], ["solid", "solid"], ["brokenIcon", null]]) {
        await worker.evaluate(([value, limit]) => chrome.storage.local.set({ imageVeil: { schemaVersion: 1, revision: Date.now(), settings: { style: value, iconMaxPx: limit }, exceptions: [] } }), [style, maxPx]);
        await page.waitForFunction((want) => document.documentElement.getAttribute("data-imageveil-style") === want, attribute);
        await settled(page);
      }
      record("style", await takePerf(page));
    }

    for (const [name, key] of [["sweep", null], ["sweepAlt", "Alt"]]) {
      await page.mouse.move(10, 10);
      await settled(page);
      await takePerf(page);
      if (key) await page.keyboard.down(key);
      await page.mouse.move(1270, 790, { steps: 60 });
      if (key) await page.keyboard.up(key);
      await settled(page);
      record(name, await takePerf(page));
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
      {
        longestTaskMs: Math.round(Math.max(...runs.map((r) => r.longest))),
        tasksOver50: runs.reduce((n, r) => n + r.over50, 0),
        longestLoafMs: Math.round(Math.max(...runs.map((r) => r.loaf))),
        ...(name.startsWith("sweep") ? { rafP95Ms: Math.round(Math.max(...runs.map((r) => r.rafP95))), rafMaxMs: Math.round(Math.max(...runs.map((r) => r.rafMax))) } : {}),
      },
    ]),
);
console.log(JSON.stringify({ label, kind, repetitions: REPEAT, ...summary }, null, 2));
process.exit(0);
