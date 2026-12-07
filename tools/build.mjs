import { build } from "esbuild";
import { access, cp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outdir = `${root}dist`;

// Content scripts declared in the manifest cannot be ES modules, so every entry
// is bundled into its own classic script (IIFE). Vite cannot build several
// IIFE inputs in one build (see D-005).
const entryPoints = {
  background: `${root}src/background/index.ts`,
  content: `${root}src/content/index.ts`,
  "content-main": `${root}src/content/main-world.ts`,
  popup: `${root}src/popup/popup.ts`,
  options: `${root}src/options/options.ts`,
};

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await build({
  entryPoints,
  outdir,
  bundle: true,
  format: "iife",
  target: "chrome120",
  sourcemap: true,
  loader: { ".css": "text" },
  logLevel: "warning",
});
// The main-world script runs where extension APIs do not exist and must hold no settings (D-027).
const mainWorld = await readFile(`${outdir}/content-main.js`, "utf8");
if (/\bchrome\s*\./.test(mainWorld)) throw new Error("content-main.js must not use extension APIs (D-027)");

// Each shipped file is named here, so a stray file in src/ never reaches the package.
const copies = {
  "manifest.json": "src/manifest.json",
  "content.css": "src/content/content.css",
  "common.css": "src/ui/common.css",
  "popup.html": "src/popup/popup.html",
  "popup.css": "src/popup/popup.css",
  "options.html": "src/options/options.html",
  "options.css": "src/options/options.css",
  "icons/icon-16.png": "src/icons/icon-16.png",
  "icons/icon-32.png": "src/icons/icon-32.png",
  "icons/icon-48.png": "src/icons/icon-48.png",
  "icons/icon-128.png": "src/icons/icon-128.png",
};
// Each language folder ships its message list only; other files there are not copied.
for (const entry of await readdir(`${root}src/_locales`, { withFileTypes: true })) {
  if (entry.isDirectory()) copies[`_locales/${entry.name}/messages.json`] = `src/_locales/${entry.name}/messages.json`;
}
for (const [to, from] of Object.entries(copies)) {
  await mkdir(dirname(`${outdir}/${to}`), { recursive: true });
  await cp(`${root}${from}`, `${outdir}/${to}`);
}

// Chrome refuses to load an extension whose manifest names a missing file only for some fields, and
// a page that links a missing script just stays blank, so every reference is checked here.
const manifest = JSON.parse(await readFile(`${outdir}/manifest.json`, "utf8"));
const referenced = [
  manifest.background?.service_worker,
  ...(manifest.content_scripts ?? []).flatMap((script) => [...(script.js ?? []), ...(script.css ?? [])]),
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  manifest.action?.default_popup,
  manifest.options_ui?.page,
  manifest.default_locale && `_locales/${manifest.default_locale}/messages.json`,
].filter(Boolean);
for (const page of referenced.filter((path) => path.endsWith(".html"))) {
  const html = await readFile(`${outdir}/${page}`, "utf8");
  for (const [, path] of html.matchAll(/\b(?:src|href)="([^"#:]+)"/g)) referenced.push(`${dirname(page)}/${path}`.replace(/^\.\//, ""));
}
for (const path of referenced) {
  await access(`${outdir}/${path}`).catch(() => {
    throw new Error(`dist/${path} is referenced but was not built or copied`);
  });
}
console.log(`build: ${Object.keys(entryPoints).join(", ")} and ${Object.keys(copies).length} files -> dist/`);
