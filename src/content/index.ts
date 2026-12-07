import { defaultStore } from "../storage/store";
import type { Snapshot } from "../storage/schema";
import { canHostShadow, classify, hidingTopUrl, modeFor, OFF, PENDING, sameMode, sheetFirst, type Mode } from "./classify";
import { ACK, OFFER, READY, ROOT_EVENT } from "./channel";
import hidingCss from "./content.css";
import { Registry } from "./roots";

// Attribute names and selectors are shared with src/content/content.css.
const SHOWN = "data-imageveil-shown";
const OFF_ATTR = "data-imageveil-off";
const RELEASABLE = 'img, input[type="image"]';

const topUrl = hidingTopUrl(window);
let mode: Mode = PENDING;
let shown = new WeakSet<Element>();

function setShown(element: Element, release: boolean): void {
  if (release) shown.add(element);
  else shown.delete(element);
  syncMarker(element);
}

function syncMarker(element: Element): void {
  const want = shown.has(element);
  if (want === element.hasAttribute(SHOWN)) return;
  if (want) element.setAttribute(SHOWN, "");
  else element.removeAttribute(SHOWN);
}

function syncRoot(): void {
  const root = document.documentElement;
  if (root === null) return;
  const off = mode.kind === "off";
  if (off === root.hasAttribute(OFF_ATTR)) return;
  if (off) root.setAttribute(OFF_ATTR, "");
  else root.removeAttribute(OFF_ATTR);
}

function observing(): boolean {
  return mode.kind === "on" && mode.maxPx !== null;
}

// Runs after layout and before paint, so an element that grew past the limit is hidden before a
// frame shows it large. Created before any page script: page observers created later run after it.
// contentRect leaves out CSS zoom on the element and its ancestors, so it is scaled back to the
// size actually painted (currentCSSZoom is missing before Chrome 128). Elements are observed by
// their device-pixel box, which zoom changes, so a later zoom change is reported too.
// It also watches the elements the parser has open while the document loads (parserOpen below).
const resizeObserver = new ResizeObserver((entries) => {
  let probed = false;
  for (const entry of entries) {
    if (parserProbes.has(entry.target)) {
      // An inline host never reports its own size; one of the open blocks around it does.
      if (!probed) for (const element of parserOpen) registerHost(element);
      probed = true;
      continue;
    }
    if (mode.kind !== "on") continue;
    const zoom = (entry.target as Element & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    setShown(entry.target, classify(entry.contentRect.width * zoom, entry.contentRect.height * zoom, mode.maxPx));
  }
});

const OBSERVE_BOX: ResizeObserverOptions = { box: "device-pixel-content-box" };

function added(element: Element): void {
  // A marker copied by cloneNode or HTML text is not a release.
  syncMarker(element);
  if (observing()) resizeObserver.observe(element, OBSERVE_BOX);
}

function forEachReleasable(node: Node, callback: (element: Element) => void): void {
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const element = node as Element;
  if (element.matches(RELEASABLE)) callback(element);
  for (const inner of element.querySelectorAll(RELEASABLE)) callback(inner);
}

// Document CSS does not reach into shadow roots, so every root adopts this sheet, made from the same
// content.css; its :host-context selectors follow the off attribute on the document's html element.
// Frames that do not hide (D-019) register no roots.
const tracking = topUrl !== null;
const sheet = new CSSStyleSheet();
sheet.replaceSync(hidingCss);
const roots = new Registry<ShadowRoot>();

function ensureSheet(root: ShadowRoot): void {
  const next = sheetFirst(root.adoptedStyleSheets, sheet);
  if (next !== null) root.adoptedStyleSheets = next;
}

function registerHost(host: Element): void {
  if (!(host instanceof HTMLElement) || host.ownerDocument !== document) return;
  const root = chrome.dom.openOrClosedShadowRoot(host);
  if (root) registerRoot(root);
}

function registerRoot(root: ShadowRoot): void {
  ensureSheet(root);
  if (!roots.add(root)) return;
  mutationObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: [SHOWN] });
  // Hosts inside this root report their own roots here (main-world.ts).
  root.addEventListener(ROOT_EVENT, onRootEvent);
  for (const element of root.querySelectorAll(RELEASABLE)) added(element);
  // Declarative roots nested in this one, and roots attached in it before it was found.
  for (const element of root.querySelectorAll("*")) checkHost(element);
}

function checkHost(element: Element): void {
  if (canHostShadow(element.localName)) registerHost(element);
}

// The parser attaches a declarative root when it reaches <template shadowrootmode>, and nothing
// reports it. When it stops inside a host before the template, the host is among the elements it
// still has open: the last node added to the document and that node's ancestors. While the document
// loads, those are asked again at the next callback and watched by the ResizeObserver meanwhile,
// since a root that gets content changes the size of the open blocks around it and the callback
// runs before that frame paints. A node a script adds during the pause can come before the parser's
// position or in a root, so an open element is let go only once a node is added after it and outside
// it; one let go too early is asked again when parsing ends.
let parserOpen: Element[] = [];
const parserProbes = new WeakSet<Element>();
const parserPassed = new Set<Element>();

function nextOpen(last: Node): Element[] {
  const next = openChain(last);
  for (const element of parserOpen) {
    if (next.includes(element)) continue;
    const position = element.compareDocumentPosition(last);
    const passed = (position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && (position & Node.DOCUMENT_POSITION_CONTAINED_BY) === 0;
    if (!element.isConnected || passed) parserPassed.add(element);
    else next.push(element);
  }
  return next;
}

function openChain(node: Node): Element[] {
  const chain: Element[] = [];
  for (let current: Node | null = node; current !== null; current = current instanceof ShadowRoot ? current.host : current.parentNode) {
    if (current.nodeType === Node.ELEMENT_NODE && canHostShadow((current as Element).localName)) chain.push(current as Element);
  }
  return chain;
}

function setParserOpen(next: Element[]): void {
  for (const element of parserOpen) {
    if (next.includes(element)) continue;
    parserProbes.delete(element);
    resizeObserver.unobserve(element);
  }
  for (const element of next) {
    if (parserProbes.has(element)) continue;
    parserProbes.add(element);
    resizeObserver.observe(element);
  }
  parserOpen = next;
}

// main-world.ts reports roots made by attachShadow and assignments of adoptedStyleSheets during the
// page's call. The event carries the host as relatedTarget; events the page forges can only make
// this script hide a root it would hide anyway.
function onRootEvent(event: Event): void {
  const host = (event as MouseEvent).relatedTarget;
  if (host instanceof Element) registerHost(host);
}

// The two worlds share only the DOM. This detached node is offered to the main world before any
// page script runs, whichever of the two scripts runs first; it carries the reports from then on.
if (tracking) {
  const channel = document.createElement("span");
  const offer = () => document.dispatchEvent(new MouseEvent(OFFER, { relatedTarget: channel }));
  channel.addEventListener(ROOT_EVENT, onRootEvent);
  channel.addEventListener(ACK, () => document.removeEventListener(READY, offer), { once: true });
  document.addEventListener(READY, offer);
  offer();
}

// Microtask after the page's change, before the next paint; it reads no layout.
const mutationObserver = new MutationObserver((records) => {
  for (const element of parserOpen) registerHost(element);
  let last: Node | null = null;
  for (const record of records) {
    if (record.type === "childList") {
      if (record.target === document) syncRoot();
      const inDocument = record.target.getRootNode() === document;
      for (const node of record.addedNodes) {
        forEachReleasable(node, added);
        if (tracking && node.nodeType === Node.ELEMENT_NODE) checkHost(node as Element);
        if (inDocument) last = node;
      }
    } else if (record.attributeName === OFF_ATTR) {
      if (record.target === document.documentElement) syncRoot();
    } else if (record.attributeName === SHOWN) {
      syncMarker(record.target as Element);
    }
  }
  if (tracking && last !== null) setParserOpen(document.readyState === "loading" ? nextOpen(last) : []);
});
mutationObserver.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: [SHOWN, OFF_ATTR] });
if (tracking) {
  document.addEventListener("readystatechange", () => {
    for (const element of parserOpen) registerHost(element);
    for (const element of parserPassed) registerHost(element);
    parserPassed.clear();
    setParserOpen([]);
  });
}
// The html element can carry the off attribute in the page's markup, which no mutation reports.
syncRoot();

function setMode(next: Mode): void {
  if (sameMode(mode, next)) return;
  mode = next;
  syncRoot();
  // Rescanning gives every element a fresh initial ResizeObserver notification before the next
  // paint, so small icons are released again without blinking.
  resizeObserver.disconnect();
  for (const element of parserOpen) resizeObserver.observe(element);
  shown = new WeakSet();
  const scopes: ParentNode[] = [document];
  roots.forEach((root) => scopes.push(root));
  for (const scope of scopes) {
    for (const element of scope.querySelectorAll(`[${SHOWN}]`)) element.removeAttribute(SHOWN);
    if (observing()) for (const element of scope.querySelectorAll(RELEASABLE)) resizeObserver.observe(element, OBSERVE_BOX);
  }
}

if (topUrl === null) {
  setMode(OFF);
} else {
  const store = defaultStore();
  const apply = (snapshot: Snapshot) => setMode(modeFor(snapshot, topUrl));
  let unwatch = store.watch(apply);
  // Change events may not reach a page while it sits in the back/forward cache.
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    unwatch();
    unwatch = store.watch(apply);
  });
}
