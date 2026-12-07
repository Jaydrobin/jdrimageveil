// Renders src/icons/icon.svg to the PNG sizes the manifest uses. Run after changing the SVG and
// commit the PNGs: the build only copies them. IMAGE_VEIL_CHROMIUM overrides the browser path.
// Usage: node tools/make-icons.mjs
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const dir = fileURLToPath(new URL("../src/icons/", import.meta.url));
const SIZES = [16, 32, 48, 128];

const svg = await readFile(`${dir}icon.svg`, "utf8");
const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const browser = await chromium.launch({ executablePath: process.env.IMAGE_VEIL_CHROMIUM || undefined });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of SIZES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}</style><img src="${source}" width="${size}" height="${size}" style="display:block">`);
    await page.waitForFunction(() => document.images[0]?.complete === true, undefined, { timeout: 10_000 });
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size }, timeout: 10_000 });
    await writeFile(`${dir}icon-${size}.png`, png);
    console.log(`icon-${size}.png`);
  }
} finally {
  await browser.close();
}
