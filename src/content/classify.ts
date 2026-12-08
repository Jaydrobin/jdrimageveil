import { compileExceptions } from "../storage/exceptions";
import type { HidingStyle, PreviewKey, Settings, Snapshot } from "../storage/schema";

export type Mode = { kind: "pending" } | { kind: "off" } | { kind: "on"; maxPx: number | null };

export const PENDING: Mode = Object.freeze({ kind: "pending" });
export const OFF: Mode = Object.freeze({ kind: "off" });

// True releases the element. A 0 side shows nothing, so it stays hidden until it gets a size (D-008).
export function classify(width: number, height: number, maxPx: number | null): boolean {
  return maxPx !== null && width > 0 && height > 0 && width <= maxPx && height <= maxPx;
}

export function modeFor(snapshot: Snapshot | undefined, topUrl: string): Mode {
  if (snapshot === undefined) return PENDING;
  if (!snapshot.settings.enabled) return OFF;
  if (compileExceptions(snapshot.exceptions).matches(topUrl)) return OFF;
  return { kind: "on", maxPx: snapshot.settings.iconExemption ? snapshot.settings.iconMaxPx : null };
}

export function sameMode(a: Mode, b: Mode): boolean {
  return a.kind === b.kind && (a.kind !== "on" || a.maxPx === (b as { maxPx: number | null }).maxPx);
}

export interface FrameLike {
  readonly location: { readonly href: string };
  readonly parent: FrameLike;
}

// The top URL when this frame hides, null when it must not (D-009, D-019). Reading the location of
// a cross-origin window throws, so a frame hides only if it can read every ancestor up to the top;
// checking top alone would miss a same-origin frame nested inside a cross-origin one.
export function hidingTopUrl(frame: FrameLike): string | null {
  try {
    for (let current = frame; ; current = current.parent) {
      const href = current.location.href;
      if (current.parent === current) return href;
    }
  } catch {
    return null;
  }
}

// Built-in elements attachShadow accepts (DOM standard, "valid shadow host name"); the parser
// attaches a declarative root only where attachShadow would succeed. Custom element names have a hyphen.
const BUILTIN_HOSTS = new Set(["article", "aside", "blockquote", "body", "div", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "main", "nav", "p", "section", "span"]);

export function canHostShadow(localName: string): boolean {
  return localName.includes("-") || BUILTIN_HOSTS.has(localName);
}

// The elements of one batch of additions to walk so that each added subtree is walked once: a child
// added with its parent is inside the parent's subtree.
export function subtreeTops<T extends { parentElement: T | null }>(added: readonly T[]): T[] {
  const set = new Set(added);
  return [...set].filter((element) => element.parentElement === null || !set.has(element.parentElement));
}

// The list to assign so that sheet comes first, or null when it already does. Inside a root, layers
// declared in earlier adopted sheets win for !important rules (D-029).
export function sheetFirst<T>(list: readonly T[], sheet: T): T[] | null {
  return list[0] === sheet ? null : [sheet, ...list.filter((item) => item !== sheet)];
}

export type BgKind = "none" | "gradient" | "image";

const GRADIENT = /^(?:-webkit-)?(?:repeating-)?(?:linear|radial|conic)-gradient\(|^-webkit-gradient\(/i;

// From a computed background-image. A part is a gradient only if every layer is; any other image
// function (url(), image-set(), cross-fade(), paint()) can carry a photo, so it counts as an image.
export function backgroundKind(value: string): BgKind {
  let kind: BgKind = "none";
  for (const layer of splitLayers(value)) {
    if (layer === "" || layer === "none") continue;
    if (!GRADIENT.test(layer)) return "image";
    kind = "gradient";
  }
  return kind;
}

// Commas inside functions and quoted strings do not separate layers.
function splitLayers(value: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (quote !== "") {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      layers.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  layers.push(value.slice(start).trim());
  return layers;
}

export interface Size {
  width: number;
  height: number;
}

export interface BoxStyle {
  boxSizing: string;
  width: string;
  height: string;
  paddingTop: string;
  paddingRight: string;
  paddingBottom: string;
  paddingLeft: string;
  borderTopWidth: string;
  borderRightWidth: string;
  borderBottomWidth: string;
  borderLeftWidth: string;
}

// A border box in CSS px from computed style (pseudo-elements, which ResizeObserver cannot observe),
// or null when a value is not in px: an inline box reports width auto and has no box to measure.
// With box-sizing border-box the resolved width and height already include padding and border.
export function cssBoxSize(style: BoxStyle, zoom: number): Size | null {
  const px = (value: string) => (value.endsWith("px") ? Number.parseFloat(value) : Number.NaN);
  const inner = style.boxSizing !== "border-box";
  const width = px(style.width) + (inner ? px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth) : 0);
  const height = px(style.height) + (inner ? px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth) : 0);
  if (Number.isNaN(width) || Number.isNaN(height)) return null;
  return { width: width * zoom, height: height * zoom };
}

export const PARTS = ["self", "before", "after"] as const;
export type Part = (typeof PARTS)[number];

export interface PartInfo {
  kind: BgKind;
  // undefined: not measured yet; null: no measurable box.
  size: Size | null | undefined;
  // No icon: an inline box would cut it into line fragments; on html or body it would tint the page.
  plain: boolean;
  // No content of its own (D-035): a filter on the part blurs only its background and moves nothing.
  bare?: boolean;
}

// The value of data-imageveil-bg (D-030 to D-032, D-035). A gradient is released in every mode but off;
// under a size limit an image waits hidden without the icon until it is measured, so a sprite never
// shows the icon. Under blur a bare part is blurred where another part shows the icon.
export function bgTokens(parts: Readonly<Record<Part, PartInfo>>, mode: Mode, style: HidingStyle = "brokenIcon"): string {
  if (mode.kind === "off") return "";
  const tokens: string[] = [];
  for (const part of PARTS) {
    const { kind, size, plain } = parts[part];
    if (kind === "gradient") tokens.push(`shown-${part}`);
    if (kind !== "image" || mode.kind !== "on") continue;
    if (mode.maxPx !== null && size === undefined) continue;
    if (mode.maxPx !== null && size && classify(size.width, size.height, mode.maxPx)) tokens.push(`shown-${part}`);
    else if (!plain) tokens.push(`${style === "blur" && parts[part].bare === true ? "blur" : "icon"}-${part}`);
  }
  return tokens.join(" ");
}

export interface StyleView {
  style: HidingStyle;
  blurPx: number;
  solidColor: string;
}

export function styleFor(settings: Settings): StyleView {
  return { style: settings.style, blurPx: settings.blurPx, solidColor: settings.solidColor };
}

export function sameStyle(a: StyleView, b: StyleView): boolean {
  return a.style === b.style && a.blurPx === b.blurPx && a.solidColor === b.solidColor;
}

export interface ChildLike {
  readonly nodeType: number;
  readonly nodeValue: string | null;
}

// These draw content of their own that is not in their child nodes: a value, a drawing or a document.
const OWN_CONTENT = new Set(["audio", "canvas", "embed", "fencedframe", "frame", "iframe", "img", "input", "meter", "object", "progress", "select", "textarea", "video"]);

// Element children or text other than white space are content a filter would blur with the background.
export function isBare(localName: string, nodes: Iterable<ChildLike>): boolean {
  if (OWN_CONTENT.has(localName)) return false;
  for (const node of nodes) {
    if (node.nodeType === 1) return false;
    if ((node.nodeType === 3 || node.nodeType === 4) && /\S/.test(node.nodeValue ?? "")) return false;
  }
  return true;
}

// A custom property inherits, so a change to one in an inline style can restyle every descendant.
export function hasCustomProperty(names: Iterable<string>, except: ReadonlySet<string>): boolean {
  for (const name of names) if (name.startsWith("--") && !except.has(name)) return true;
  return false;
}

// Whether a part with an image background is still hidden; only those make the element worth previewing.
export function hasHiddenImage(parts: Readonly<Record<Part, PartInfo>>, tokens: string): boolean {
  const list = tokens.split(" ");
  return PARTS.some((part) => parts[part].kind === "image" && !list.includes(`shown-${part}`));
}

// The first item in hit-test order that shows something hidden; descend looks inside a shadow root the
// item hosts, whose content the outer list only reports as the host.
export function pickPreview<T>(list: Iterable<T>, descend: (item: T) => T | null, hidden: (item: T) => boolean): T | null {
  for (const item of list) {
    const inner = descend(item);
    if (inner !== null) return inner;
    if (hidden(item)) return item;
  }
  return null;
}

export interface ModifierState {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
}

export function modifierHeld(event: ModifierState, key: PreviewKey): boolean {
  return key === "alt" ? event.altKey : key === "ctrl" ? event.ctrlKey : event.shiftKey;
}

const MODIFIER_NAMES: Record<PreviewKey, string> = { alt: "Alt", ctrl: "Control", shift: "Shift" };

// KeyboardEvent.key of the preview key; macOS reports Option as Alt.
export function isPreviewKey(key: string, previewKey: PreviewKey): boolean {
  return key === MODIFIER_NAMES[previewKey];
}

// Keyboard events go to a frame inside these when it has focus, not to this document.
const FRAME_NAMES = new Set(["iframe", "frame", "object", "embed", "fencedframe"]);

export function isFrameName(localName: string): boolean {
  return FRAME_NAMES.has(localName);
}
