import { describe, expect, it } from "vitest";
import { defaultSnapshot, DEFAULT_SETTINGS, type Settings, type Snapshot } from "../storage/schema";
import { backgroundKind, bgTokens, canHostShadow, classify, hasCustomProperty, hasHiddenImage, hidingTopUrl, isBare, isFrameName, isPreviewKey, modeFor, modifierHeld, OFF, PENDING, cssBoxSize, pickPreview, sameMode, sameStyle, sheetFirst, styleFor, subtreeTops, type BoxStyle, type FrameLike, type Mode, type Part, type PartInfo } from "./classify";
import hidingCss from "./content.css?raw";

describe("classify", () => {
  it.each([
    [47, 47, true],
    [48, 48, true],
    [49, 48, false],
    [48, 49, false],
    [1, 48, true],
    [0, 20, false],
    [20, 0, false],
    [0, 0, false],
    [48.5, 10, false],
    [47.5, 47.5, true],
    [600, 30, false],
  ])("%s x %s under 48 → released %s", (width, height, released) => {
    expect(classify(width, height, 48)).toBe(released);
  });

  it("releases nothing without a limit", () => {
    expect(classify(10, 10, null)).toBe(false);
  });

  it("follows the limit at 1 and 512", () => {
    expect(classify(1, 1, 1)).toBe(true);
    expect(classify(2, 1, 1)).toBe(false);
    expect(classify(512, 512, 512)).toBe(true);
    expect(classify(513, 512, 512)).toBe(false);
  });
});

function snapshot(settings: Partial<Settings> = {}, exceptions: string[] = []): Snapshot {
  return { revision: 1, settings: { ...DEFAULT_SETTINGS, ...settings }, exceptions, status: "ok" };
}

describe("modeFor", () => {
  const url = "https://news.example.com/article";

  it("stays pending without a snapshot", () => {
    expect(modeFor(undefined, url)).toEqual({ kind: "pending" });
  });

  it("is off when hiding is globally off", () => {
    expect(modeFor(snapshot({ enabled: false }), url)).toEqual({ kind: "off" });
  });

  it("is off on an exception site, judged by the URL given", () => {
    expect(modeFor(snapshot({}, ["*.example.com"]), url)).toEqual({ kind: "off" });
    expect(modeFor(snapshot({}, ["mail.example.com"]), url)).toEqual({ kind: "on", maxPx: 48 });
  });

  it("releases nothing when the icon exemption is off", () => {
    expect(modeFor(snapshot({ iconExemption: false, iconMaxPx: 100 }), url)).toEqual({ kind: "on", maxPx: null });
  });

  it("uses iconMaxPx as the limit", () => {
    expect(modeFor(snapshot({ iconMaxPx: 16 }), url)).toEqual({ kind: "on", maxPx: 16 });
  });

  it.each(["empty", "unreadable", "newer"] as const)("hides with default icons for a %s snapshot", (status) => {
    expect(modeFor(defaultSnapshot(status), url)).toEqual({ kind: "on", maxPx: 48 });
  });

  it("never treats non-http pages as exceptions", () => {
    expect(modeFor(snapshot({}, ["localhost"]), "file:///home/user/a.html")).toEqual({ kind: "on", maxPx: 48 });
  });
});

describe("sameMode", () => {
  it("compares kind and limit", () => {
    expect(sameMode({ kind: "on", maxPx: 48 }, { kind: "on", maxPx: 48 })).toBe(true);
    expect(sameMode({ kind: "on", maxPx: 48 }, { kind: "on", maxPx: 16 })).toBe(false);
    expect(sameMode({ kind: "on", maxPx: null }, { kind: "on", maxPx: 48 })).toBe(false);
    expect(sameMode({ kind: "off" }, { kind: "pending" })).toBe(false);
    expect(sameMode({ kind: "off" }, { kind: "off" })).toBe(true);
  });
});

function frame(href: string | null, parent?: FrameLike): FrameLike {
  const node = {
    get location() {
      return {
        get href(): string {
          if (href === null) throw new DOMException("Blocked a frame", "SecurityError");
          return href;
        },
      };
    },
    parent: undefined as unknown as FrameLike,
  };
  node.parent = parent ?? node;
  return node;
}

describe("hidingTopUrl", () => {
  it("returns the URL of a top frame", () => {
    expect(hidingTopUrl(frame("https://a.example/"))).toBe("https://a.example/");
  });

  it("returns the top URL through same-origin ancestors", () => {
    const top = frame("https://a.example/");
    expect(hidingTopUrl(frame("about:srcdoc", frame("https://a.example/inner", top)))).toBe("https://a.example/");
  });

  it("refuses a frame whose parent is cross-origin", () => {
    expect(hidingTopUrl(frame("https://b.example/", frame(null)))).toBeNull();
  });

  it("refuses a frame whose top is readable but whose parent is not", () => {
    const top = frame("https://a.example/");
    expect(hidingTopUrl(frame("https://a.example/inner", frame(null, top)))).toBeNull();
  });
});

describe("canHostShadow", () => {
  it.each(["article", "aside", "blockquote", "body", "div", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "main", "nav", "p", "section", "span", "x-a", "my-el2"])(
    "%s can host a root",
    (name) => expect(canHostShadow(name)).toBe(true),
  );

  it.each(["img", "video", "svg", "a", "template", "input", "picture", "h7", ""])("%s cannot host a root", (name) => {
    expect(canHostShadow(name)).toBe(false);
  });
});

describe("subtreeTops", () => {
  interface Node {
    name: string;
    parentElement: Node | null;
  }
  const node = (name: string, parentElement: Node | null = null): Node => ({ name, parentElement });

  it("keeps the added elements whose parent was not added with them, once each", () => {
    const page = node("body");
    const a = node("a", page);
    const b = node("b", a);
    const c = node("c", b);
    const d = node("d", page);
    const loose = node("loose");
    const names = (nodes: Node[]) => nodes.map((each) => each.name);
    // The parser reports a parent before its children, all in one batch.
    expect(names(subtreeTops([a, b, c, d]))).toEqual(["a", "d"]);
    expect(names(subtreeTops([c, b, a]))).toEqual(["a"]);
    expect(names(subtreeTops([b, d, b, loose]))).toEqual(["b", "d", "loose"]);
    // A child of an element that was there before is its own top.
    expect(names(subtreeTops([c]))).toEqual(["c"]);
  });
});

describe("sheetFirst", () => {
  it("puts a missing sheet first", () => {
    expect(sheetFirst(["a", "b"], "s")).toEqual(["s", "a", "b"]);
    expect(sheetFirst([], "s")).toEqual(["s"]);
  });

  it("leaves a list that starts with the sheet alone", () => {
    expect(sheetFirst(["s", "a"], "s")).toBeNull();
    expect(sheetFirst(["s"], "s")).toBeNull();
  });

  it("moves the sheet first when the page put its own sheets before it, keeping their order", () => {
    expect(sheetFirst(["a", "s"], "s")).toEqual(["s", "a"]);
    expect(sheetFirst(["a", "b", "s", "c"], "s")).toEqual(["s", "a", "b", "c"]);
  });
});

describe("backgroundKind", () => {
  it.each([
    ["none", "none"],
    ["", "none"],
    ["linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))", "gradient"],
    ["radial-gradient(circle, red, blue)", "gradient"],
    ["conic-gradient(from 0deg, red, blue)", "gradient"],
    ["repeating-linear-gradient(45deg, red 0px, blue 10px)", "gradient"],
    ["repeating-radial-gradient(red, blue)", "gradient"],
    ["repeating-conic-gradient(red 0deg, blue 10deg)", "gradient"],
    ["-webkit-linear-gradient(top, red, blue)", "gradient"],
    ["-webkit-radial-gradient(center, red, blue)", "gradient"],
    ["-webkit-repeating-linear-gradient(top, red, blue 10px)", "gradient"],
    ["-webkit-repeating-radial-gradient(center, red, blue 10px)", "gradient"],
    ["-webkit-gradient(linear, 0 0, 0 100%, from(red), to(blue))", "gradient"],
    ['url("https://a.example/x.png")', "image"],
    ['image-set(url("a.png") 1x, url("b.png") 2x)', "image"],
    ['-webkit-image-set(url("a.png") 1x)', "image"],
    ['cross-fade(url("a.png") 50%, linear-gradient(red, blue))', "image"],
    ["paint(checker)", "image"],
    ['linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5)), url("hero.jpg")', "image"],
    ["linear-gradient(red, blue), none, radial-gradient(red, blue)", "gradient"],
    ['url("a,linear-gradient(red, blue)")', "image"],
    ['url("a\\"),b.png")', "image"],
    ['linear-gradient(red, blue), url("x(1),y.png")', "image"],
  ])("%s → %s", (value, kind) => {
    expect(backgroundKind(value)).toBe(kind);
  });
});

describe("cssBoxSize", () => {
  const box = (over: Partial<BoxStyle> = {}): BoxStyle => ({
    boxSizing: "content-box",
    width: "12px",
    height: "10px",
    paddingTop: "1px",
    paddingRight: "2px",
    paddingBottom: "3px",
    paddingLeft: "4px",
    borderTopWidth: "1px",
    borderRightWidth: "1px",
    borderBottomWidth: "1px",
    borderLeftWidth: "1px",
    ...over,
  });

  it("adds padding and border to the content size", () => {
    expect(cssBoxSize(box(), 1)).toEqual({ width: 20, height: 16 });
  });

  it("takes border-box sizes as they are", () => {
    expect(cssBoxSize(box({ boxSizing: "border-box" }), 1)).toEqual({ width: 12, height: 10 });
    expect(cssBoxSize(box({ boxSizing: "border-box", width: "auto" }), 1)).toBeNull();
  });

  it("scales by zoom", () => {
    expect(cssBoxSize(box(), 2)).toEqual({ width: 40, height: 32 });
  });

  it("has no size when a value is not in px", () => {
    expect(cssBoxSize(box({ width: "auto" }), 1)).toBeNull();
    expect(cssBoxSize(box({ height: "auto" }), 1)).toBeNull();
  });

  it("keeps fractions", () => {
    expect(cssBoxSize(box({ width: "10.5px", paddingLeft: "0px", paddingRight: "0px", borderLeftWidth: "0px", borderRightWidth: "0px" }), 1)?.width).toBe(10.5);
  });
});

describe("bgTokens", () => {
  const none: PartInfo = { kind: "none", size: undefined, plain: false };
  const parts = (over: Partial<Record<Part, PartInfo>>) => ({ self: none, before: none, after: none, ...over });
  const image = (size: PartInfo["size"], plain = false): PartInfo => ({ kind: "image", size, plain });
  const gradient: PartInfo = { kind: "gradient", size: undefined, plain: false };
  const on = (maxPx: number | null): Mode => ({ kind: "on", maxPx });

  it("writes nothing for parts without a background", () => {
    expect(bgTokens(parts({}), on(48))).toBe("");
  });

  it("writes nothing in mode off", () => {
    expect(bgTokens(parts({ self: gradient, before: image({ width: 10, height: 10 }) }), OFF)).toBe("");
  });

  it("releases gradients at any size, pending included", () => {
    expect(bgTokens(parts({ self: gradient }), PENDING)).toBe("shown-self");
    expect(bgTokens(parts({ after: gradient }), on(null))).toBe("shown-after");
    expect(bgTokens(parts({ before: { kind: "gradient", size: { width: 900, height: 900 }, plain: false } }), on(48))).toBe("shown-before");
  });

  it("keeps images hidden without the icon while pending", () => {
    expect(bgTokens(parts({ self: image({ width: 10, height: 10 }) }), PENDING)).toBe("");
  });

  it("keeps images hidden without the icon until measured", () => {
    expect(bgTokens(parts({ self: image(undefined) }), on(48))).toBe("");
  });

  it.each([
    [{ width: 48, height: 48 }, "shown-self"],
    [{ width: 49, height: 48 }, "icon-self"],
    [{ width: 48, height: 49 }, "icon-self"],
    [{ width: 0, height: 0 }, "icon-self"],
    [{ width: 0, height: 20 }, "icon-self"],
    [null, "icon-self"],
  ])("measured %j under 48 → %s", (size, tokens) => {
    expect(bgTokens(parts({ self: image(size) }), on(48))).toBe(tokens);
  });

  it("draws no icon on plain parts", () => {
    expect(bgTokens(parts({ self: image({ width: 300, height: 200 }, true) }), on(48))).toBe("");
    expect(bgTokens(parts({ self: image(undefined, true) }), on(null))).toBe("");
    expect(bgTokens(parts({ self: image({ width: 10, height: 10 }, true) }), on(48))).toBe("shown-self");
  });

  it("draws the icon on every image without a limit, measured or not", () => {
    expect(bgTokens(parts({ self: image(undefined), after: image({ width: 10, height: 10 }) }), on(null))).toBe("icon-self icon-after");
  });

  it("lists each part on its own", () => {
    expect(bgTokens(parts({ self: image({ width: 300, height: 200 }), before: gradient, after: image({ width: 12, height: 12 }) }), on(48))).toBe("icon-self shown-before shown-after");
  });

  const bare = (size: PartInfo["size"], plain = false): PartInfo => ({ kind: "image", size, plain, bare: true });

  it("blurs bare hidden parts under blur and keeps the icon on the others", () => {
    const big = { width: 300, height: 200 };
    expect(bgTokens(parts({ self: bare(big), before: image(big), after: bare(big) }), on(48), "blur")).toBe("blur-self icon-before blur-after");
    expect(bgTokens(parts({ self: bare(undefined) }), on(null), "blur")).toBe("blur-self");
  });

  it("changes nothing else under blur", () => {
    expect(bgTokens(parts({ self: bare({ width: 10, height: 10 }) }), on(48), "blur")).toBe("shown-self");
    expect(bgTokens(parts({ self: bare(undefined) }), on(48), "blur")).toBe("");
    expect(bgTokens(parts({ self: bare({ width: 300, height: 200 }, true) }), on(48), "blur")).toBe("");
    expect(bgTokens(parts({ self: bare({ width: 300, height: 200 }) }), PENDING, "blur")).toBe("");
    expect(bgTokens(parts({ self: bare({ width: 300, height: 200 }) }), OFF, "blur")).toBe("");
  });

  it.each(["brokenIcon", "solid"] as const)("draws the icon token on bare parts under %s", (style) => {
    expect(bgTokens(parts({ self: bare({ width: 300, height: 200 }) }), on(48), style)).toBe("icon-self");
  });
});

describe("styleFor", () => {
  it("takes each style and its values", () => {
    for (const style of ["brokenIcon", "blur", "solid"] as const) {
      expect(styleFor({ ...DEFAULT_SETTINGS, style, blurPx: 7, solidColor: "#123456" })).toEqual({ style, blurPx: 7, solidColor: "#123456" });
    }
  });

  it("compares every field", () => {
    const base = styleFor(DEFAULT_SETTINGS);
    expect(sameStyle(base, { ...base })).toBe(true);
    expect(sameStyle(base, { ...base, style: "solid" })).toBe(false);
    expect(sameStyle(base, { ...base, blurPx: 21 })).toBe(false);
    expect(sameStyle(base, { ...base, solidColor: "#000000" })).toBe(false);
  });
});

describe("isBare", () => {
  const node = (nodeType: number, nodeValue: string | null = null) => ({ nodeType, nodeValue });

  it("counts no children, white space and comments as bare", () => {
    expect(isBare("div", [])).toBe(true);
    expect(isBare("span", [node(3, " \n\t "), node(8, "comment"), node(3, "")])).toBe(true);
  });

  it("counts an element child or text as content", () => {
    expect(isBare("div", [node(3, " "), node(1)])).toBe(false);
    expect(isBare("div", [node(3, " a ")])).toBe(false);
    expect(isBare("div", [node(4, "x")])).toBe(false);
  });

  it("counts form controls, drawings and embedded documents as content without children", () => {
    for (const name of ["input", "textarea", "select", "canvas", "iframe", "frame", "object", "embed", "fencedframe", "img", "video", "audio", "meter", "progress"]) expect(isBare(name, [])).toBe(false);
    expect(isBare("button", [])).toBe(true);
  });
});

describe("hasCustomProperty", () => {
  it("finds a custom property other than the excepted ones", () => {
    const ours = new Set(["--imageveil-blur", "--imageveil-solid"]);
    expect(hasCustomProperty(["overflow", "--imageveil-blur", "--imageveil-solid"], ours)).toBe(false);
    expect(hasCustomProperty(["--imageveil-blur", "--page-gap"], ours)).toBe(true);
    expect(hasCustomProperty(["--imageveil-blur"], new Set())).toBe(true);
    expect(hasCustomProperty([], ours)).toBe(false);
  });
});

describe("hasHiddenImage", () => {
  const none: PartInfo = { kind: "none", size: undefined, plain: false };
  const image: PartInfo = { kind: "image", size: undefined, plain: false };
  const gradient: PartInfo = { kind: "gradient", size: undefined, plain: false };

  it("finds an image part that is not released", () => {
    expect(hasHiddenImage({ self: image, before: none, after: none }, "icon-self")).toBe(true);
    expect(hasHiddenImage({ self: none, before: image, after: none }, "")).toBe(true);
    expect(hasHiddenImage({ self: image, before: none, after: image }, "shown-self blur-after")).toBe(true);
  });

  it("ignores released images and gradients", () => {
    expect(hasHiddenImage({ self: image, before: gradient, after: none }, "shown-self shown-before")).toBe(false);
    expect(hasHiddenImage({ self: none, before: none, after: none }, "")).toBe(false);
  });
});

describe("pickPreview", () => {
  const hidden = (item: string) => item.startsWith("h");
  const noRoot = () => null;

  it("takes the first hidden item in hit-test order", () => {
    expect(pickPreview(["text", "h1", "h2"], noRoot, hidden)).toBe("h1");
  });

  it("takes what a host's root holds before the host itself", () => {
    expect(pickPreview(["host", "h2"], (item) => (item === "host" ? "hInner" : null), hidden)).toBe("hInner");
    expect(pickPreview(["hHost", "h2"], () => null, hidden)).toBe("hHost");
  });

  it("gives null when nothing is hidden", () => {
    expect(pickPreview(["a", "b"], noRoot, hidden)).toBeNull();
    expect(pickPreview([], noRoot, hidden)).toBeNull();
  });
});

describe("preview keys", () => {
  const state = (altKey: boolean, ctrlKey: boolean, shiftKey: boolean) => ({ altKey, ctrlKey, shiftKey });

  it.each([
    ["alt", state(true, false, false), true],
    ["alt", state(false, true, true), false],
    ["ctrl", state(false, true, false), true],
    ["ctrl", state(true, false, true), false],
    ["shift", state(false, false, true), true],
    ["shift", state(true, true, false), false],
  ] as const)("%s held in %j → %s", (key, event, held) => {
    expect(modifierHeld(event, key)).toBe(held);
  });

  it("names each key as KeyboardEvent.key does", () => {
    expect(isPreviewKey("Alt", "alt")).toBe(true);
    expect(isPreviewKey("Control", "ctrl")).toBe(true);
    expect(isPreviewKey("Shift", "shift")).toBe(true);
    expect(isPreviewKey("Alt", "shift")).toBe(false);
    expect(isPreviewKey("a", "alt")).toBe(false);
  });

  it("knows the elements that take keyboard focus away from the document", () => {
    for (const name of ["iframe", "frame", "object", "embed", "fencedframe"]) expect(isFrameName(name)).toBe(true);
    for (const name of ["img", "div", "a", ""]) expect(isFrameName(name)).toBe(false);
  });
});
// A missing custom property falls back to these, so they must say what the defaults say.
describe("content.css fallbacks", () => {
  it("use the default blur radius and solid color", () => {
    const blur = [...hidingCss.matchAll(/var\(--imageveil-blur,\s*([^)]*)\)/g)].map((match) => match[1]);
    const solid = [...hidingCss.matchAll(/var\(--imageveil-solid,\s*([^)]*)\)/g)].map((match) => match[1]);
    expect(blur.length).toBeGreaterThan(0);
    expect(solid.length).toBeGreaterThan(0);
    expect(new Set(blur)).toEqual(new Set([`${DEFAULT_SETTINGS.blurPx}px`]));
    expect(new Set(solid)).toEqual(new Set([DEFAULT_SETTINGS.solidColor]));
    expect(hidingCss).not.toMatch(/var\(--imageveil-[a-z-]+\)/);
  });
});
