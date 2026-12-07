import { defaultStore } from "../storage/store";
import type { Snapshot } from "../storage/schema";
import { backgroundKind, bgTokens, canHostShadow, classify, cssBoxSize, hidingTopUrl, modeFor, OFF, PARTS, PENDING, sameMode, sheetFirst, type Mode, type Part, type PartInfo, type Size } from "./classify";
import { ACK, OFFER, READY, ROOT_EVENT } from "./channel";
import hidingCss from "./content.css";
import { Registry } from "./roots";

// Attribute names and selectors are shared with src/content/content.css.
const SHOWN = "data-imageveil-shown";
const OFF_ATTR = "data-imageveil-off";
const RELEASABLE = 'img, input[type="image"]';
const BG = "data-imageveil-bg";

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
// Background elements are observed by their border box (D-031) and measured here, where layout is clean.
let inResize = false;
const resizeObserver = new ResizeObserver((entries) => {
  inResize = true;
  try {
    // A stylesheet can apply in a rendering step before its load event; a size change it causes
    // brings this callback, which queues the rescan without waiting for that event.
    if (mode.kind !== "off") {
      if (sheetCount() !== lastSheetCount) queueRescan(document);
      inBatch(() => {
        for (const entry of entries) if (bgState.has(entry.target)) classifyBg(entry.target, entry);
      });
    }
    let probed = false;
    for (const entry of entries) {
      const target = entry.target;
      if (parserProbes.has(target)) {
        // An inline host never reports its own size; one of the open blocks around it does.
        if (!probed) for (const element of parserOpen) askOpen(element);
        probed = true;
      }
      if (bgState.has(target) || mode.kind !== "on" || !target.matches(RELEASABLE)) continue;
      setShown(target, classify(entry.contentRect.width * zoomOf(target), entry.contentRect.height * zoomOf(target), mode.maxPx));
    }
  } finally {
    inResize = false;
  }
});

function zoomOf(element: Element): number {
  return (element as Element & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
}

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

// Background images (D-030 to D-033). The static rule hides every part's background until it is
// released here, so classification decides only releases and icons: running late shows a sprite or
// gradient late, never a photo early. Computed style is read wherever this runs; layout only in the
// ResizeObserver callback, where it is clean.
interface BgState {
  info: Record<Part, PartInfo>;
  tokens: string;
  // The observation round in which the element was last observed (setMode starts a new one).
  round: number;
}
const bgState = new WeakMap<Element, BgState>();
let observeRound = 0;
const BG_BOX: ResizeObserverOptions = { box: "border-box" };
const SVG_NS = "http://www.w3.org/2000/svg";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const NO_PART: PartInfo = { kind: "none", size: undefined, plain: false };

function sheetCount(): number {
  return document.styleSheets.length + document.adoptedStyleSheets.length;
}
let lastSheetCount = -1;

function inline(display: string): boolean {
  return display === "inline" || display === "contents";
}

function skipsBackground(element: Element): boolean {
  const name = element.localName;
  if (name === "img" || name === "video") return true;
  if (name === "input") return (element.getAttribute("type") ?? "").toLowerCase() === "image";
  // Inside svg only the outer svg element has a CSS box.
  return element.namespaceURI === SVG_NS && name !== "svg";
}

// measured: the element's own ResizeObserver entry, where layout is clean; without it, sizes are kept
// from the last measurement and the element is observed again, so a stale size is corrected before paint.
function classifyBg(element: Element, measured?: ResizeObserverEntry): void {
  if (mode.kind === "off" || skipsBackground(element)) return;
  const old = bgState.get(element);
  const style = getComputedStyle(element);
  const zoom = measured === undefined ? 1 : zoomOf(element);
  const self: PartInfo = {
    kind: backgroundKind(style.backgroundImage),
    size: old?.info.self.size,
    plain: element === document.documentElement || element === document.body || inline(style.display),
  };
  if (self.kind !== "none" && measured !== undefined) self.size = entrySize(measured, zoom);
  const info: Record<Part, PartInfo> = { self, before: NO_PART, after: NO_PART };
  if (element.namespaceURI === HTML_NS) {
    for (const part of ["before", "after"] as const) {
      const pseudo = getComputedStyle(element, `::${part}`);
      // Without content the pseudo-element has no box, whatever its background says.
      if (pseudo.content === "none" || pseudo.content === "normal") continue;
      const kind = backgroundKind(pseudo.backgroundImage);
      if (kind === "none") continue;
      info[part] = { kind, size: measured === undefined ? old?.info[part].size : cssBoxSize(pseudo, zoom), plain: inline(pseudo.display) };
    }
  }
  if (PARTS.every((part) => info[part].kind === "none")) {
    if (old !== undefined) {
      bgState.delete(element);
      if (!parserProbes.has(element)) resizeObserver.unobserve(element);
    }
    writeBg(element, "");
    return;
  }
  const state = old ?? { info, tokens: "", round: -1 };
  state.info = info;
  state.tokens = bgTokens(info, mode);
  bgState.set(element, state);
  writeBg(element, state.tokens);
  const image = PARTS.some((part) => info[part].kind === "image");
  if (state.round !== observeRound || (measured === undefined && image)) observeBg(element, state);
}

function entrySize(entry: ResizeObserverEntry, zoom: number): Size {
  const box = entry.borderBoxSize[0];
  return box === undefined ? { width: 0, height: 0 } : { width: box.inlineSize * zoom, height: box.blockSize * zoom };
}

// Observing from inside the ResizeObserver callback would report a loop error to the page, so those
// elements, already measured, are observed in the next frame.
const deferredObserve = new Set<Element>();

function observeBg(element: Element, state: BgState): void {
  state.round = observeRound;
  if (inResize) {
    deferredObserve.add(element);
    requestFrame();
  } else {
    resizeObserver.observe(element, BG_BOX);
  }
}

// Writing an attribute invalidates style, so a read after it recalculates style: classifications in
// one batch read everything first and write at the end.
let deferredWrites: Map<Element, string> | null = null;

function inBatch(run: () => void): void {
  if (deferredWrites !== null) return run();
  const writes = new Map<Element, string>();
  deferredWrites = writes;
  try {
    run();
  } finally {
    deferredWrites = null;
    for (const [element, tokens] of writes) writeBg(element, tokens);
  }
}

function writeBg(element: Element, tokens: string): void {
  if (deferredWrites !== null) {
    deferredWrites.set(element, tokens);
    return;
  }
  if ((element.getAttribute(BG) ?? "") === tokens) return;
  if (tokens === "") element.removeAttribute(BG);
  else element.setAttribute(BG, tokens);
}

// A copied attribute (cloneNode, HTML text) or a page change is set back to what this script wants.
function syncBg(element: Element): void {
  writeBg(element, bgState.get(element)?.tokens ?? "");
}

// Visits an element, its descendants, and the registered roots they host, nested ones included.
function visit(element: Element, callback: (element: Element) => void): void {
  callback(element);
  enterRoot(element, callback);
  for (const inner of element.querySelectorAll("*")) {
    callback(inner);
    enterRoot(inner, callback);
  }
}

function enterRoot(host: Element, callback: (element: Element) => void): void {
  const root = hostRoots.get(host);
  if (root !== undefined) for (const child of root.children) visit(child, callback);
}

function rescanAll(): void {
  lastSheetCount = sheetCount();
  const root = document.documentElement;
  if (root !== null) visit(root, classifyLater);
}

// Stylesheet changes are rescanned once per frame, before that frame's style and paint.
const pendingScopes = new Set<Document | ShadowRoot>();
let frameRequested = false;

function queueRescan(scope: Node): void {
  if (mode.kind === "off") return;
  if (scope instanceof ShadowRoot) pendingScopes.add(scope);
  else if (scope === document) pendingScopes.add(document);
  else return;
  requestFrame();
}

function requestFrame(): void {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => {
    frameRequested = false;
    for (const element of deferredObserve) if (element.isConnected) resizeObserver.observe(element, BG_BOX);
    deferredObserve.clear();
    if (mode.kind === "off") {
      pendingScopes.clear();
      pendingElements.clear();
      return;
    }
    if (pendingScopes.has(document)) rescanAll();
    else for (const root of pendingScopes) for (const child of (root as ShadowRoot).children) visit(child, classifyLater);
    pendingScopes.clear();
    // Hiding never waits for this, so a large rescan is spread over frames rather than made one long task.
    const deadline = performance.now() + FRAME_BUDGET_MS;
    let count = 0;
    inBatch(() => {
      for (const element of pendingElements) {
        if (++count % 32 === 0 && performance.now() > deadline) break;
        pendingElements.delete(element);
        if (element.isConnected) classifyBg(element);
      }
    });
    if (pendingElements.size > 0) requestFrame();
  });
}

const FRAME_BUDGET_MS = 8;

// :hover, :focus and :active change computed style with no mutation; these events come before the
// frame that shows the change, on the element under the pointer or in focus and its ancestors.
const STATE_EVENTS = ["mouseover", "mouseout", "focusin", "focusout", "mousedown", "mouseup"];

function onStateEvent(event: Event): void {
  if (mode.kind === "off") return;
  inBatch(() => {
    for (const node of event.composedPath()) if (node instanceof Element) classifyBg(node);
  });
}

function onLoad(event: Event): void {
  const target = event.target;
  if (target instanceof HTMLLinkElement) queueRescan(target.getRootNode());
}

function listenForBackgrounds(target: Document | ShadowRoot): void {
  for (const name of STATE_EVENTS) target.addEventListener(name, onStateEvent, { capture: true, passive: true });
  // load does not bubble; a capture listener on the tree root still sees it.
  target.addEventListener("load", onLoad, { capture: true, passive: true });
}

// Document CSS does not reach into shadow roots, so every root adopts this sheet, made from the same
// content.css; its :host-context selectors follow the off attribute on the document's html element.
// Frames that do not hide (D-019) register no roots.
const tracking = topUrl !== null;
const sheet = new CSSStyleSheet();
sheet.replaceSync(hidingCss);
const roots = new Registry<ShadowRoot>();
const hostRoots = new WeakMap<Element, ShadowRoot>();

function ensureSheet(root: ShadowRoot): void {
  const next = sheetFirst(root.adoptedStyleSheets, sheet);
  if (next !== null) root.adoptedStyleSheets = next;
}

function registerHost(host: Element): ShadowRoot | null {
  if (!(host instanceof HTMLElement) || host.ownerDocument !== document) return null;
  const root = chrome.dom.openOrClosedShadowRoot(host);
  if (root) registerRoot(root);
  return root ?? null;
}

// Selectors in page styles can depend on any attribute, so all of them are observed.
const OBSERVE_TREE: MutationObserverInit = { childList: true, subtree: true, attributes: true };

function registerRoot(root: ShadowRoot): void {
  ensureSheet(root);
  if (!roots.add(root)) return;
  hostRoots.set(root.host, root);
  mutationObserver.observe(root, OBSERVE_TREE);
  // Hosts inside this root report their own roots here (main-world.ts).
  root.addEventListener(ROOT_EVENT, onRootEvent);
  listenForBackgrounds(root);
  for (const element of root.querySelectorAll(RELEASABLE)) added(element);
  // Declarative roots nested in this one, and roots attached in it before it was found.
  inBatch(() => {
    for (const element of root.querySelectorAll("*")) {
      classifyLater(element);
      checkHost(element);
    }
  });
}

// Pages often change the DOM in many small steps (a custom element's connectedCallback each), and
// a classification after each would recalculate style each time. Elements are collected and
// classified in the next animation frame callback, which still runs before that frame's paint.
const pendingElements = new Set<Element>();

function classifyLater(element: Element): void {
  if (mode.kind === "off") return;
  pendingElements.add(element);
  requestFrame();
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

// While the parser fills a declarative root, nodes it adds there do not move `last`, and the
// elements it has open inside are the root's last element and that element's last descendants.
function askOpen(element: Element): void {
  const root = registerHost(element);
  if (root !== null) askTail(root);
}

function askTail(root: ShadowRoot): void {
  for (let element = root.lastElementChild; element !== null; element = element.lastElementChild) {
    if (canHostShadow(element.localName)) {
      const inner = registerHost(element);
      if (inner !== null) askTail(inner);
    }
  }
}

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
    // One observation per element: a background element keeps being observed for its box.
    if (bgState.has(element)) resizeObserver.observe(element, BG_BOX);
    else resizeObserver.unobserve(element);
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
  if (!(host instanceof Element)) return;
  // A new adoptedStyleSheets list can change the backgrounds inside the root.
  const root = registerHost(host);
  if (root !== null) queueRescan(root);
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
  const batch = pendingElements;
  for (const element of parserOpen) askOpen(element);
  let last: Node | null = null;
  for (const record of records) {
    if (record.type === "childList") {
      if (record.target === document) syncRoot();
      const inDocument = record.target.getRootNode() === document;
      if (isSheetOwner(record.target)) queueRescan(record.target.getRootNode());
      for (const node of record.addedNodes) {
        forEachReleasable(node, added);
        if (node.nodeType === Node.ELEMENT_NODE) addedForBackgrounds(node as Element, batch);
        if (tracking && node.nodeType === Node.ELEMENT_NODE) checkHost(node as Element);
        if (inDocument) last = node;
      }
      for (const node of record.removedNodes) if (isSheetOwner(node)) queueRescan(record.target.getRootNode());
    } else if (record.attributeName === OFF_ATTR && record.target === document.documentElement) {
      syncRoot();
    } else if (record.attributeName === SHOWN) {
      syncMarker(record.target as Element);
    } else if (record.attributeName === BG) {
      syncBg(record.target as Element);
    } else if (mode.kind !== "off") {
      changedAttribute(record.target as Element, record.attributeName, batch);
    }
  }
  if (tracking && last !== null) setParserOpen(document.readyState === "loading" ? nextOpen(last) : []);
  if (pendingElements.size > 0) requestFrame();
});
mutationObserver.observe(document, OBSERVE_TREE);

function isSheetOwner(node: Node): boolean {
  return node instanceof HTMLStyleElement || node instanceof HTMLLinkElement;
}

function addedForBackgrounds(element: Element, batch: Set<Element>): void {
  if (mode.kind !== "off") {
    visit(element, (inner) => batch.add(inner));
    if (isSheetOwner(element) || element.querySelector("style, link") !== null) queueRescan(element.getRootNode());
  } else {
    // A copied attribute is not ours.
    if (element.hasAttribute(BG)) element.removeAttribute(BG);
    for (const inner of element.querySelectorAll(`[${BG}]`)) inner.removeAttribute(BG);
  }
}

// An inline style reaches descendants only through custom properties; other attributes can match
// selectors for the element's descendants and for the roots they host.
function changedAttribute(element: Element, name: string | null, batch: Set<Element>): void {
  if (isSheetOwner(element)) queueRescan(element.getRootNode());
  if (name === "style" && !(element.getAttribute("style") ?? "").includes("--")) batch.add(element);
  else visit(element, (inner) => batch.add(inner));
}

if (tracking) {
  listenForBackgrounds(document);
  document.addEventListener("readystatechange", () => {
    for (const element of parserOpen) askOpen(element);
    for (const element of parserPassed) askOpen(element);
    parserPassed.clear();
    setParserOpen([]);
    // The parser may have stopped anywhere inside a root before it reached a nested host's template.
    roots.forEach((root) => {
      for (const element of root.querySelectorAll("*")) checkHost(element);
    });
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
  observeRound++;
  deferredObserve.clear();
  pendingScopes.clear();
  pendingElements.clear();
  for (const element of parserOpen) resizeObserver.observe(element);
  shown = new WeakSet();
  const scopes: ParentNode[] = [document];
  roots.forEach((root) => scopes.push(root));
  for (const scope of scopes) {
    for (const element of scope.querySelectorAll(`[${SHOWN}]`)) element.removeAttribute(SHOWN);
    if (observing()) for (const element of scope.querySelectorAll(RELEASABLE)) resizeObserver.observe(element, OBSERVE_BOX);
    // A rescan spreads over frames, so parts already classified get their tokens for the new mode at
    // once from what was read before: a released sprite must not stay released past a lower limit.
    // Sizes are kept while off, so parts measured large get the icon as soon as they are reclassified.
    const marked = [...scope.querySelectorAll(`[${BG}]`)];
    if (scope === document && document.documentElement?.hasAttribute(BG)) marked.push(document.documentElement);
    for (const element of marked) {
      const state = bgState.get(element);
      if (state === undefined) {
        element.removeAttribute(BG);
        continue;
      }
      state.tokens = bgTokens(state.info, mode);
      writeBg(element, state.tokens);
      if (mode.kind !== "off") observeBg(element, state);
    }
  }
  if (mode.kind !== "off") rescanAll();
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
