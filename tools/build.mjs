import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const outdir = `${root}dist`;

// Content scripts declared in the manifest cannot be ES modules, so every entry
// is bundled into its own classic script (IIFE). Vite cannot build several
// IIFE inputs in one build (see D-005).
const entryPoints = {
  background: `${root}src/background/index.ts`,
  content: `${root}src/content/index.ts`,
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
await cp(`${root}src/manifest.json`, `${outdir}/manifest.json`);
await cp(`${root}src/content/content.css`, `${outdir}/content.css`);
console.log(`build: ${Object.keys(entryPoints).join(", ")} -> dist/`);
