// Node-only file reading for unit tests, kept in plain JavaScript so the typecheck needs no Node
// type definitions; files.d.mts declares it. Paths are relative to the repository root.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function readText(path) {
  return readFileSync(join(ROOT, path), "utf8");
}

export function readBytes(path) {
  return new Uint8Array(readFileSync(join(ROOT, path)));
}

export function isDirectory(path) {
  try {
    return statSync(join(ROOT, path)).isDirectory();
  } catch {
    return false;
  }
}

// Files under dir whose names end with suffix, as root-relative paths, test files excluded.
export function listFiles(dir, suffix) {
  const out = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = `${dir}/${name}`;
    if (isDirectory(path)) out.push(...listFiles(path, suffix));
    else if (name.endsWith(suffix) && !name.includes(".test.")) out.push(path);
  }
  return out;
}

export function listDirectories(dir) {
  return readdirSync(join(ROOT, dir)).filter((name) => isDirectory(`${dir}/${name}`));
}
