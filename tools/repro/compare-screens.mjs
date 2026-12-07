// Shows that a change leaves screens as they were: shoots the same synthetic pages with two unpacked
// builds and compares the screenshots pixel by pixel, decoded in a page canvas as the slow tests do.
// Usage: node tools/repro/compare-screens.mjs <baseline extension dir> <new extension dir>
// Pages: img, picture, input[type=image], video poster, a released icon, a background hero with text,
// a sprite, a gradient, a ::before photo, and an img and a background in an open and a closed root;
// each on a light and a dark page, with the default settings and with hiding off.
// One browser per build, since the extension is fixed at startup. Prints, per screen, the number of
// differing pixels and their bounding box; exits 1 if any screen differs.
// IMAGE_VEIL_CHROMIUM overrides the browser path.
import http from "node:http";
import { resolve } from "node:path";
import { chromium } from "playwright";

const builds = process.argv.slice(2, 4).map((dir) => resolve(dir));
if (builds.length !== 2) throw new Error("usage: compare-screens.mjs <baseline dir> <new dir>");
const STEP_MS = 10_000;

// Two colors per image, so a moved or scaled image differs too.
const image = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#c33"/><rect width="50%" height="50%" fill="#36c"/></svg>`;

const SHADOW = (p) => `<style>.bg { width: 200px; height: 100px; background: url(/img?w=200&h=100); }</style><img id="${p}img" src="/img?w=160&h=100"><div class="bg" data-check></div>`;

function pageHtml(dark) {
  const colors = dark ? "background:#121212;color:#ddd" : "background:#fff;color:#222";
  return `<!doctype html><html><head><style>
body { margin: 16px; font: 14px sans-serif; ${colors} }
img, video, input { margin: 4px; vertical-align: top; }
.hero { width: 400px; height: 160px; background: #123 url(/img?w=400&h=160); color: #fff; }
.sprite { display: inline-block; width: 24px; height: 24px; background: url(/img?w=24&h=24); }
.bar { width: 300px; height: 20px; background: linear-gradient(#c33, #36c); }
.card { position: relative; width: 240px; height: 120px; display: inline-block; }
.card::before { content: ""; position: absolute; inset: 0; background: url(/img?w=240&h=120); }
</style></head><body>
<p><img id="icon" src="/img?w=20&h=20"> <img src="/img?w=200&h=150"> <picture><source srcset="/img?w=160&h=120"><img src="/img?w=10&h=10"></picture>
<input type="image" src="/img?w=120&h=90" alt=""> <video width="160" height="120" poster="/img?w=160&h=120"></video></p>
<div class="hero" id="hero">Headline over a photo</div>
<p><span class="sprite"></span> <span class="card">card</span></p><div class="bar"></div>
<p><span id="open-host"></span> <span id="closed-host"></span></p>
<script>
document.getElementById("open-host").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(SHADOW("o-"))};
window.__closed = document.getElementById("closed-host").attachShadow({ mode: "closed" });
window.__closed.innerHTML = ${JSON.stringify(SHADOW("c-"))};
</script></body></html>`;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://server");
  if (url.pathname === "/img") {
    response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" });
    response.end(image(url.searchParams.get("w"), url.searchParams.get("h")));
    return;
  }
  response.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" });
  response.end(pageHtml(url.searchParams.has("dark")));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://localhost:${server.address().port}`;

const SCREENS = [
  { name: "light, defaults", query: "", settings: null },
  { name: "dark, defaults", query: "?dark", settings: null },
  { name: "light, hiding off", query: "", settings: { enabled: false } },
  { name: "dark, hiding off", query: "?dark", settings: { enabled: false } },
];

// Ready when every image has loaded and the extension has finished: off applied, or the hero's icon
// drawn and the small icon released; then two frames so everything is painted.
const READY = (off) => {
  const html = document.documentElement;
  const images = [...document.images, ...document.getElementById("open-host").shadowRoot.querySelectorAll("img"), ...window.__closed.querySelectorAll("img")];
  if (!images.every((element) => element.complete) || document.readyState !== "complete") return false;
  if (off) return html.hasAttribute("data-imageveil-off");
  return (document.getElementById("hero").getAttribute("data-imageveil-bg") ?? "").includes("icon-self") && document.getElementById("icon").hasAttribute("data-imageveil-shown");
};

async function shoot(extension) {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    executablePath: process.env.IMAGE_VEIL_CHROMIUM || undefined,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  context.setDefaultTimeout(STEP_MS);
  context.on("page", (page) => page.on("dialog", (dialog) => console.error(`dialog: ${dialog.type()}: ${dialog.message()}`)));
  const shots = [];
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    for (const screen of SCREENS) {
      await worker.evaluate((settings) => (settings ? chrome.storage.local.set({ imageVeil: { schemaVersion: 1, revision: 1, settings, exceptions: [] } }) : chrome.storage.local.clear()), screen.settings);
      const page = await context.newPage();
      await page.goto(`${base}/${screen.query}`);
      await page.waitForFunction(READY, screen.settings !== null);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      shots.push(await page.screenshot());
      await page.close();
      console.error(`${extension}: ${screen.name} shot`);
    }
    return { shots, context };
  } catch (error) {
    await context.close();
    throw error;
  }
}

const baseline = await shoot(builds[0]);
await Promise.race([baseline.context.close(), new Promise((done) => setTimeout(done, 5_000).unref())]);
const changed = await shoot(builds[1]);
let differ = 0;
try {
  const decoder = await changed.context.newPage();
  for (const [index, screen] of SCREENS.entries()) {
    const result = await decoder.evaluate(
      async ([a, b]) => {
        const pixels = async (base64) => {
          const element = new Image();
          element.src = `data:image/png;base64,${base64}`;
          await element.decode();
          const canvas = new OffscreenCanvas(element.width, element.height);
          const context = canvas.getContext("2d");
          context.drawImage(element, 0, 0);
          return { width: element.width, height: element.height, data: context.getImageData(0, 0, element.width, element.height).data };
        };
        const [one, two] = [await pixels(a), await pixels(b)];
        if (one.width !== two.width || one.height !== two.height) return { size: [one.width, one.height, two.width, two.height] };
        let count = 0;
        let box = null;
        for (let y = 0; y < one.height; y++) {
          for (let x = 0; x < one.width; x++) {
            const i = (y * one.width + x) * 4;
            if (one.data[i] === two.data[i] && one.data[i + 1] === two.data[i + 1] && one.data[i + 2] === two.data[i + 2] && one.data[i + 3] === two.data[i + 3]) continue;
            count++;
            box = box === null ? [x, y, x, y] : [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
          }
        }
        return { count, box };
      },
      [baseline.shots[index].toString("base64"), changed.shots[index].toString("base64")],
    );
    if (result.size || result.count > 0) differ++;
    console.log(`${screen.name}: ${result.size ? `sizes differ ${result.size}` : `${result.count} pixels differ${result.box ? ` in x ${result.box[0]}..${result.box[2]}, y ${result.box[1]}..${result.box[3]}` : ""}`}`);
  }
} finally {
  await Promise.race([changed.context.close(), new Promise((done) => setTimeout(done, 5_000).unref())]);
  server.close();
}
process.exit(differ === 0 ? 0 : 1);
