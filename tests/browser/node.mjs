// Node-only helpers for the slow tests, kept in plain JavaScript so the typecheck needs no Node
// type definitions; node.d.mts declares what the TypeScript tests use.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DIST = fileURLToPath(new URL("../../dist", import.meta.url));

export function distBuilt() {
  return existsSync(join(DIST, "manifest.json"));
}

export function env(name) {
  return process.env[name] || undefined;
}

export async function saveShot(dir, name, png) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${name}.png`), png);
}

export function readTextFile(path) {
  return readFile(path, "utf8");
}

export function toBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

const PART_PAUSE_MS = 300;

// Serves respond(pathname, query, port) on 127.0.0.1; localhost and 127.0.0.1 then act as two sites.
export async function startServer(respond) {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://server");
    const result = respond(url.pathname, url.searchParams, server.address().port);
    response.writeHead(result.status, { "content-type": result.type, "cache-control": "no-store" });
    // A body in parts is sent with a pause between parts, so the browser's parser stops between them.
    for (const [index, part] of (result.parts ?? []).entries()) {
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, PART_PAUSE_MS)); // fixed-wait: a network pause is what the scenario reproduces
      response.write(part);
    }
    response.end(result.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    port,
    url: (host, path) => `http://${host}:${port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
