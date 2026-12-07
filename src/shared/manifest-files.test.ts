import { describe, expect, it } from "vitest";
import { readBytes, readText } from "../../tests/files.mjs";

const manifest = JSON.parse(readText("src/manifest.json")) as {
  icons: Record<string, string>;
  action: { default_icon: Record<string, string> };
};

// Width and height sit at bytes 16 to 24 of a PNG, in its IHDR chunk.
function pngSize(path: string): [number, number] {
  const bytes = readBytes(path);
  expect(String.fromCharCode(...bytes.subarray(1, 4))).toBe("PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
}

describe("manifest icons", () => {
  it.each([...Object.entries(manifest.icons), ...Object.entries(manifest.action.default_icon)])("%s px is a PNG of that size (%s)", (size, path) => {
    expect(pngSize(`src/${path}`)).toEqual([Number(size), Number(size)]);
  });
});
