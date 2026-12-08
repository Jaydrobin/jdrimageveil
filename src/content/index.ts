import { defaultStore } from "../storage/store";
import { DEFAULT_SETTINGS, type PreviewKey, type Snapshot } from "../storage/schema";
import { backgroundKind, bgTokens, canHostShadow, classify, cssBoxSize, hasCustomProperty, hasHiddenImage, hidingTopUrl, isBare, isFrameName, isPreviewKey, modeFor, modifierHeld, pickPreview, OFF, PARTS, PENDING, sameMode, sameStyle, sheetFirst, styleFor, subtreeTops, type Mode, type Part, type PartInfo, type Size, type StyleView } from "./classify";
import { ACK, OFFER, READY, ROOT_EVENT } from "./channel";
import { isPauseNotice, isPauseState, isWhereRequest, type PauseQuery, type WhereAnswer } from "../shared/messages";
import { pauseSite } from "../storage/pause";
import { createPauseTracker } from "./pause";
import hidingCss from "./content.css";
import { Registry } from "./roots";

// Attribute names and selectors are shared with src/content/content.css.
const SHOWN = "data-imageveil-shown";
const OFF_ATTR = "data-imageveil-off";
const RELEASABLE = 'img, input[type="image"]';
const BG = "data-imageveil-bg";
const STYLE_ATTR = "data-imageveil-style";
const BLUR_VAR = "--imageveil-blur";
const SOLID_VAR = "--imageveil-solid";
const OUR_VARS: ReadonlySet<string> = new Set([BLUR_VAR, SOLID_VAR]);
const NO_VARS: ReadonlySet<string> = new Set();
const PREVIEW = "data-imageveil-preview";

const topUrl = hidingTopUrl(window);
let mode: Mode = PENDING;
// Until the settings are read the html element has no data-imageveil-style: the static rule's icon.
let look: StyleView = styleFor(DEFAULT_SETTINGS);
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

// The off attribute, the style attribute and the style's values live on the html element, where the
// page can change them; each is written only when it differs, so setting one back records no change.
function syncRoot(): void {
  const root = document.documentElement;
  if (root === null) return;
  const off = mode.kind === "off";
  if (off !== root.hasAttribute(OFF_ATTR)) {
    if (off) root.setAttribute(OFF_ATTR, "");
    else root.removeAttribute(OFF_ATTR);
  }
  const name = look.style === "brokenIcon" ? null : look.style;
  if (root.getAttribute(STYLE_ATTR) !== name) {
    if (name === null) root.removeAttribute(STYLE_ATTR);
    else root.setAttribute(STYLE_ATTR, name);
  }
  // An XML document's root element may have no inline style; the fallbacks in content.css then apply.
  const declarations = (root as Partial<ElementCSSInlineStyle>).style;
  if (declarations === undefined) return;
  // Both values stay whatever the style: a changed inherited value restyles every element of the
  // page, so a style switch must change only the attribute.
  syncVar(declarations, BLUR_VAR, `${look.blurPx}px`);
  syncVar(declarations, SOLID_VAR, look.solidColor);
}

// important, so no page rule on html can change a value the rules inherit.
function syncVar(declarations: CSSStyleDeclaration, property: string, value: string): void {
  if (declarations.getPropertyValue(property) !== value || declarations.getPropertyPriority(property) !== "important") {
    declarations.setProperty(property, value, "important");
  }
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
        for (const entry of entries) {
          const state = bgState.get(entry.target);
          if (state === undefined) continue;
          if (freshlyRead.has(entry.target)) remeasureBg(entry.target, state, entry);
          else classifyBg(entry.target, entry);
        }
      });
    }
    freshlyRead.clear();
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
const NO_PART: PartInfo = { kind: "none", size: undefined, plain: false, bare: false };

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

// measured: the element's own ResizeObserver entry, where layout is clean; without it, the sizes last
// measured are used.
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
  // Kept while the element has no background of its own, for one it gets later without a size change.
  if (measured !== undefined) self.size = entrySize(measured, zoom);
  const info: Record<Part, PartInfo> = { self, before: NO_PART, after: NO_PART };
  // A filter on the element would blur its pseudo-elements and become their containing block (D-035).
  let pseudoBox = false;
  if (element.namespaceURI === HTML_NS) {
    for (const part of ["before", "after"] as const) {
      const pseudo = getComputedStyle(element, `::${part}`);
      // Without content the pseudo-element has no box, whatever its background says.
      if (pseudo.content === "none" || pseudo.content === "normal") continue;
      pseudoBox = true;
      const kind = backgroundKind(pseudo.backgroundImage);
      if (kind === "none") continue;
      info[part] = { kind, size: measured === undefined ? old?.info[part].size : cssBoxSize(pseudo, zoom), plain: inline(pseudo.display), bare: pseudo.content === '""' };
    }
  }
  self.bare = !pseudoBox && !hostsRoot(element) && isBare(element.localName, element.childNodes);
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
  state.tokens = bgTokens(info, mode, look.style);
  bgState.set(element, state);
  writeBg(element, state.tokens);
  // Pseudo-element sizes are read only where layout is clean, and they can change while the
  // element's box does not, so an element with one is observed afresh for a new measurement.
  const stale = measured === undefined && PARTS.some((part) => info[part].kind === "image" && (part !== "self" || info[part].size === undefined));
  if (state.round !== observeRound || stale) {
    observeBg(element, state, stale);
    // A fresh observation brings a notification in the next rendering step, which may skip the read.
    if (measured === undefined) freshlyRead.add(element);
  }
}

// Elements whose style was read and that were observed afresh since the last ResizeObserver callback,
// with no page change since: their first notification only brings sizes, so their style is not read a
// second time. Only elements sure to be notified are kept, so an entry never outlives its frame.
const freshlyRead = new Set<Element>();

function remeasureBg(element: Element, state: BgState, entry: ResizeObserverEntry): void {
  const zoom = zoomOf(element);
  const info = state.info;
  info.self = { ...info.self, size: entrySize(entry, zoom) };
  for (const part of ["before", "after"] as const) {
    if (info[part].kind !== "none") info[part] = { ...info[part], size: cssBoxSize(getComputedStyle(element, `::${part}`), zoom) };
  }
  state.tokens = bgTokens(info, mode, look.style);
  writeBg(element, state.tokens);
}

function entrySize(entry: ResizeObserverEntry, zoom: number): Size {
  const box = entry.borderBoxSize[0];
  return box === undefined ? { width: 0, height: 0 } : { width: box.inlineSize * zoom, height: box.blockSize * zoom };
}

// Observing from inside the ResizeObserver callback would report a loop error to the page, so those
// elements, already measured, are observed in the next frame.
const deferredObserve = new Set<Element>();

// Observing an element again with the same options brings no notification in Chrome, so an element
// that needs a size is observed afresh.
function observeBg(element: Element, state: BgState, renew = false): void {
  state.round = observeRound;
  if (renew) resizeObserver.unobserve(element);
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

// Pages change the DOM in many small steps (the parser adds each node, a custom element's
// connectedCallback each), and a classification after each would recalculate style each time. The
// MutationObserver callback only records the changed subtrees; the next animation frame callback,
// which still runs before that frame's paint, walks and classifies them.
interface Work {
  node: Element | ShadowRoot;
  gen: number;
  deep: boolean;
}
const work: Work[] = [];
let workAt = 0;
let walker: TreeWalker | null = null;
// Work queued at generation g needs each element it covers classified after g. Frames stamp the
// elements they classify, so overlapping subtrees are classified once; a subtree queued at g or later
// covers the same need, so it is not queued again.
let workGen = 1;
const classifiedAt = new WeakMap<Element, number>();
const queuedAt = new WeakMap<Node, number>();
let frameRequested = false;

function queueWork(node: Element | ShadowRoot, deep = true): void {
  if (mode.kind === "off") return;
  if (deep) {
    if ((queuedAt.get(node) ?? 0) >= workGen) return;
    queuedAt.set(node, workGen);
  }
  work.push({ node, gen: workGen, deep });
  requestFrame();
}

function clearWork(): void {
  work.length = 0;
  workAt = 0;
  walker = null;
  workGen++;
}

function rescanAll(): void {
  lastSheetCount = sheetCount();
  const root = document.documentElement;
  if (root !== null) queueWork(root);
}

// Stylesheet changes are rescanned in the next frame, before that frame's style and paint.
function queueRescan(scope: Node): void {
  if (scope instanceof ShadowRoot) queueWork(scope);
  else if (scope === document) rescanAll();
}

function requestFrame(): void {
  if (frameRequested) return;
  frameRequested = true;
  requestAnimationFrame(() => {
    frameRequested = false;
    freshlyRead.clear();
    for (const element of deferredObserve) if (element.isConnected && bgState.has(element)) resizeObserver.observe(element, BG_BOX);
    deferredObserve.clear();
    if (mode.kind === "off") return clearWork();
    // Hiding never waits for this, so a large rescan is spread over frames rather than made one long task.
    const stamp = workGen++;
    const deadline = performance.now() + FRAME_BUDGET_MS;
    let done = false;
    inBatch(() => {
      done = walkWork(stamp, deadline);
    });
    if (!done) requestFrame();
  });
}

// Returns false when the time ran out first; the walker keeps its place for the next frame.
function walkWork(stamp: number, deadline: number): boolean {
  let count = 0;
  const step = (element: Element, gen: number, deep: boolean): boolean => {
    if ((classifiedAt.get(element) ?? 0) < gen) {
      classifiedAt.set(element, stamp);
      classifyBg(element);
    }
    const root = deep ? hostRoots.get(element) : undefined;
    if (root !== undefined && (queuedAt.get(root) ?? 0) < gen) {
      queuedAt.set(root, gen);
      work.push({ node: root, gen, deep: true });
    }
    return ++count % 32 !== 0 || performance.now() <= deadline;
  };
  for (let item = work[workAt]; item !== undefined; item = work[workAt]) {
    const { node, gen, deep } = item;
    // A walker whose place the page removed would leave the rest of its subtree unvisited.
    if (walker !== null && !node.contains(walker.currentNode)) walker = null;
    if (walker === null) {
      if (!node.isConnected) {
        workAt++;
        continue;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (!deep || element.firstElementChild === null) {
          workAt++;
          if (!step(element, gen, deep)) return false;
          continue;
        }
        walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
        if (!step(element, gen, true)) return false;
      } else {
        walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
      }
    }
    for (let next = walker.nextNode(); next !== null; next = walker.nextNode()) {
      if (!step(next as Element, gen, true)) return false;
    }
    walker = null;
    workAt++;
  }
  work.length = 0;
  workAt = 0;
  return true;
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

// These events are composed, and from an open root their whole path reaches the document's
// listener; a closed root's part of the path is hidden there.
function listenForBackgrounds(target: Document | ShadowRoot): void {
  if (!(target instanceof ShadowRoot) || target.mode === "closed") {
    for (const name of STATE_EVENTS) target.addEventListener(name, onStateEvent, { capture: true, passive: true });
  }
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

// A shadow root's content is the host's own content, though no child node holds it.
function hostsRoot(element: Element): boolean {
  return element instanceof HTMLElement && Boolean(chrome.dom.openOrClosedShadowRoot(element));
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
  // A copy carried in by HTML text or a cloned root, which no mutation reports.
  for (const element of root.querySelectorAll(`[${PREVIEW}]`)) syncPreview(element);
  // Declarative roots nested in this one, and roots attached in it before it was found.
  for (const element of root.querySelectorAll("*")) checkHost(element);
  queueWork(root);
  // The root's content would be blurred with the host's background from the next paint (D-035).
  if (bgState.get(root.host)?.tokens.includes("blur-self") === true) {
    urgentElements.add(root.host);
    classifyUrgent();
  }
}

// A released part that the page changes could now hold a large photo, and a blurred one could now
// have a ::before or ::after box, so the changed element itself is classified at the end of the
// MutationObserver callback rather than left for a frame.
function classifySoon(element: Element): void {
  const tokens = bgState.get(element)?.tokens;
  if (tokens !== undefined && (tokens.includes("shown-") || tokens.includes("blur-"))) urgentElements.add(element);
}

const urgentElements = new Set<Element>();

function classifyUrgent(): void {
  if (urgentElements.size === 0) return;
  inBatch(() => {
    for (const element of urgentElements) if (element.isConnected) classifyBg(element);
  });
  urgentElements.clear();
}

function checkHost(element: Element): void {
  if (canHostShadow(element.localName)) registerHost(element);
}

// Roots made without attachShadow (setHTMLUnsafe, clones of clonable roots) can sit on any host in an
// added subtree, and no mutation reports them.
function checkHostsIn(element: Element): void {
  checkHost(element);
  if (element.firstElementChild === null) return;
  for (const inner of element.querySelectorAll("*")) checkHost(inner);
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
  for (const element of parserOpen) askOpen(element);
  let last: Node | null = null;
  let foreign = false;
  const addedElements: Element[] = [];
  for (const record of records) {
    if (record.type === "childList") {
      foreign = true;
      if (record.target === document) syncRoot();
      const inDocument = record.target.getRootNode() === document;
      if (isSheetOwner(record.target)) queueRescan(record.target.getRootNode());
      // Work already queued for the parent walks these nodes too.
      const covered = (queuedAt.get(record.target) ?? 0) >= workGen;
      for (const node of record.addedNodes) {
        forEachReleasable(node, added);
        if (node.nodeType === Node.ELEMENT_NODE) addedForBackgrounds(node as Element, covered);
        if (tracking && node.nodeType === Node.ELEMENT_NODE) addedElements.push(node as Element);
        if (inDocument) last = node;
      }
      for (const node of record.removedNodes) if (isSheetOwner(node)) queueRescan(record.target.getRootNode());
      if (mode.kind !== "off") contentChanged(record.target);
    } else if ((record.attributeName === OFF_ATTR || record.attributeName === STYLE_ATTR) && record.target === document.documentElement) {
      syncRoot();
    } else if (record.attributeName === SHOWN) {
      syncMarker(record.target as Element);
    } else if (record.attributeName === BG) {
      syncBg(record.target as Element);
    } else if (record.attributeName === PREVIEW) {
      syncPreview(record.target as Element);
    } else {
      // The page rewriting html's style attribute can drop the style's values.
      if (record.attributeName === "style" && record.target === document.documentElement) syncRoot();
      if (mode.kind !== "off") {
        foreign = true;
        changedAttribute(record.target as Element, record.attributeName);
      }
    }
  }
  // When a batch is read, its elements already hold the children added after them in the same batch.
  for (const element of subtreeTops(addedElements)) checkHostsIn(element);
  if (tracking && last !== null) setParserOpen(document.readyState === "loading" ? nextOpen(last) : []);
  // Style read in this frame's classification may be stale once the page has changed the DOM.
  if (foreign) freshlyRead.clear();
  classifyUrgent();
});
mutationObserver.observe(document, OBSERVE_TREE);

// By name: instanceof across the isolated world costs more, and the parser reports every node.
function isSheetOwner(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const name = (node as Element).localName;
  return name === "style" || name === "link";
}

function addedForBackgrounds(element: Element, covered: boolean): void {
  // A copy carried in by cloneNode or HTML text is not a preview.
  if (element.hasAttribute(PREVIEW)) syncPreview(element);
  if (mode.kind !== "off") {
    if (!covered) queueWork(element);
    classifySoon(element);
    // The parser adds elements one by one, before their children: most have nothing below them yet.
    const owns = element.firstElementChild === null ? isSheetOwner(element) : scanAdded(element) || isSheetOwner(element);
    if (owns) queueRescan(element.getRootNode());
  } else {
    // A copied attribute is not ours.
    if (element.hasAttribute(BG)) element.removeAttribute(BG);
    for (const inner of element.querySelectorAll(`[${BG}]`)) inner.removeAttribute(BG);
  }
}

// One walk of an added subtree finds the stylesheets in it and copies of the preview attribute.
function scanAdded(element: Element): boolean {
  let owns = false;
  for (const inner of element.querySelectorAll(`style, link, [${PREVIEW}]`)) {
    if (isSheetOwner(inner)) owns = true;
    if (inner.hasAttribute(PREVIEW)) syncPreview(inner);
  }
  return owns;
}

// Children added or removed decide whether the element's own background may be blurred (D-035). A
// blurred element that gets content is classified before any paint, so the content is never blurred
// with it and the filter never holds a containing block for it.
function contentChanged(target: Node): void {
  if (target.nodeType !== Node.ELEMENT_NODE) return;
  const state = bgState.get(target as Element);
  if (state === undefined || state.info.self.kind !== "image") return;
  if (state.tokens.includes("blur-self")) urgentElements.add(target as Element);
  else queueWork(target as Element, false);
}

// An inline style reaches descendants only through custom properties; other attributes can match
// selectors for the element's descendants and for the roots they host.
function changedAttribute(element: Element, name: string | null): void {
  if (isSheetOwner(element)) queueRescan(element.getRootNode());
  queueWork(element, name !== "style" || pageVars(element));
  classifySoon(element);
}

// The style's own values on html reach no page rule, so they never call for a deep rescan.
function pageVars(element: Element): boolean {
  const declarations = (element as Partial<ElementCSSInlineStyle>).style;
  if (declarations === undefined) return (element.getAttribute("style") ?? "").includes("--");
  return hasCustomProperty(declarations, element === document.documentElement ? OUR_VARS : NO_VARS);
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
// The html element can carry the off or style attribute, or style values, in the page's markup, which no
// mutation reports.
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
  clearWork();
  urgentElements.clear();
  freshlyRead.clear();
  for (const element of parserOpen) resizeObserver.observe(element);
  shown = new WeakSet();
  const scopes: ParentNode[] = [document];
  roots.forEach((root) => scopes.push(root));
  for (const scope of scopes) {
    for (const element of scope.querySelectorAll(`[${SHOWN}]`)) element.removeAttribute(SHOWN);
    // Copies that came in while hiding was off, when added nodes are not searched.
    for (const element of scope.querySelectorAll(`[${PREVIEW}]`)) syncPreview(element);
    if (observing()) for (const element of scope.querySelectorAll(RELEASABLE)) resizeObserver.observe(element, OBSERVE_BOX);
    // A rescan spreads over frames, so parts already classified get their tokens for the new mode at
    // once from what was read before: a released sprite must not stay released past a lower limit.
    // Sizes are kept while off, so parts measured large get the icon as soon as they are reclassified.
    for (const element of scope.querySelectorAll(`[${BG}]`)) {
      const state = bgState.get(element);
      if (state === undefined) {
        element.removeAttribute(BG);
        continue;
      }
      state.tokens = bgTokens(state.info, mode, look.style);
      writeBg(element, state.tokens);
      if (mode.kind !== "off") observeBg(element, state);
    }
  }
  if (mode.kind !== "off") rescanAll();
}

// Preview (D-038, D-039): while the preview key is held, the topmost hidden element under the pointer
// is shown, with its ::before and ::after. Only a pointer move starts it, so a shortcut or Alt+Tab with
// the pointer resting on an image shows nothing; and only in the frame that gets the keyboard, so the
// keyup that ends it cannot go to another frame. Every way out of it ends it, from any source.
let previewKey: PreviewKey | null = null;
let previewed: Element | null = null;
let pointer: { x: number; y: number } | null = null;
let previewFrame = false;
// An ended preview keeps the attribute as "end" through one rendered frame: the hiding rules apply
// again while the rule that keeps transitions off still holds, so no page transition starts on the
// way back into hiding. The value is whether the element has been through an animation frame.
const ending = new Map<Element, boolean>();
let endingFrame = false;

function setPreview(next: Element | null): void {
  if (previewed === next) return;
  const old = previewed;
  previewed = next;
  if (old !== null) {
    ending.set(old, false);
    syncPreview(old);
    requestEndingFrame();
  }
  if (next === null) return;
  ending.delete(next);
  syncPreview(next);
  requestPreviewFrame();
}

function syncPreview(element: Element): void {
  const want = element === previewed ? "" : ending.has(element) ? "end" : null;
  if (element.getAttribute(PREVIEW) === want) return;
  if (want === null) element.removeAttribute(PREVIEW);
  else element.setAttribute(PREVIEW, want);
}

function requestEndingFrame(): void {
  if (endingFrame) return;
  endingFrame = true;
  requestAnimationFrame(() => {
    endingFrame = false;
    for (const [element, aged] of ending) {
      if (!aged) {
        ending.set(element, true);
        continue;
      }
      ending.delete(element);
      syncPreview(element);
    }
    if (ending.size > 0) requestEndingFrame();
  });
}

function endPreview(): void {
  setPreview(null);
}

// Keyboard events go to the focused frame; a frame element holding focus takes them from this document.
function keyboardHere(): boolean {
  if (!document.hasFocus()) return false;
  let active = document.activeElement;
  for (let inner = active === null ? null : hostRoots.get(active)?.activeElement; inner; inner = hostRoots.get(inner)?.activeElement) active = inner;
  return active === null || !isFrameName(active.localName);
}

// html and body carry the page's own background, behind everything.
function previewable(element: Element): boolean {
  if (element === document.documentElement || element === document.body) return false;
  if (element.matches(RELEASABLE)) return !shown.has(element);
  if (element.localName === "video") return true;
  const state = bgState.get(element);
  return state !== undefined && hasHiddenImage(state.info, state.tokens);
}

// The document sees a shadow root's content as its host, so a registered root is searched itself.
function pickAt(x: number, y: number): Element | null {
  const pick = (scope: Document | ShadowRoot): Element | null =>
    pickPreview(
      scope.elementsFromPoint(x, y).filter((element) => element.getRootNode() === scope),
      (element) => {
        const root = hostRoots.get(element);
        return root === undefined ? null : pick(root);
      },
      previewable,
    );
  return pick(document);
}

// Scrolling, a carousel or a removed element changes what is under a resting pointer; each frame
// picks again before it paints.
function requestPreviewFrame(): void {
  if (previewFrame) return;
  previewFrame = true;
  requestAnimationFrame(() => {
    previewFrame = false;
    if (previewed === null) return;
    if (pointer === null || previewKey === null || !keyboardHere()) return endPreview();
    setPreview(pickAt(pointer.x, pointer.y));
    if (previewed !== null) requestPreviewFrame();
  });
}

function onPointerMove(event: MouseEvent): void {
  if (previewKey === null) return;
  if (!modifierHeld(event, previewKey)) return endPreview();
  // Events a page script dispatches never show anything.
  if (!event.isTrusted) return;
  pointer = { x: event.clientX, y: event.clientY };
  if (!keyboardHere()) return endPreview();
  setPreview(pickAt(pointer.x, pointer.y));
}

function onKeyDown(event: KeyboardEvent): void {
  if (previewed !== null && (previewKey === null || !isPreviewKey(event.key, previewKey))) endPreview();
}

function onKeyUp(event: KeyboardEvent): void {
  if (previewed !== null && (previewKey === null || !modifierHeld(event, previewKey))) endPreview();
}

function onPointerOut(event: MouseEvent): void {
  if (event.relatedTarget !== null) return;
  pointer = null;
  endPreview();
}

if (tracking) {
  const options = { capture: true, passive: true };
  addEventListener("mousemove", onPointerMove, options);
  addEventListener("keydown", onKeyDown, options);
  addEventListener("keyup", onKeyUp, options);
  // Not in the capture phase, where the blur of every focused element in the page would pass too.
  addEventListener("blur", (event) => {
    if (event.target === window) endPreview();
  });
  document.addEventListener("mouseout", onPointerOut, options);
  document.addEventListener("visibilitychange", endPreview, options);
}

// The attribute, the values and every background token change in one run, so the page's next style
// recalculation sees the new style whole: no frame shows a part that neither style hides (D-008).
function setStyle(next: StyleView): void {
  if (sameStyle(look, next)) return;
  const blurChanged = (look.style === "blur") !== (next.style === "blur");
  look = next;
  syncRoot();
  if (!blurChanged || mode.kind === "off") return;
  const scopes: ParentNode[] = [document];
  roots.forEach((root) => scopes.push(root));
  for (const scope of scopes) {
    for (const element of scope.querySelectorAll(`[${BG}]`)) {
      const state = bgState.get(element);
      if (state === undefined) continue;
      state.tokens = bgTokens(state.info, mode, look.style);
      writeBg(element, state.tokens);
    }
  }
}

// The popup and the service worker learn the tab's address from its top frame (D-041); the listener
// lives in the isolated world, so the page cannot answer for it.
if (window === window.top) {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse: (answer: WhereAnswer) => void) => {
    if (isWhereRequest(message)) sendResponse({ url: location.href });
  });
}

if (topUrl === null) {
  setMode(OFF);
} else {
  const store = defaultStore();
  let snapshot: Snapshot | undefined;
  // Tab pause (D-042): hiding starts from the settings alone and turns off when the service worker
  // says the tab is paused; an answer that never comes leaves hiding on (D-008).
  const pause = createPauseTracker();
  // The settings and the pause meet here only, so every change of either ends a preview (D-039).
  const refresh = () => {
    if (snapshot === undefined) return;
    endPreview();
    setStyle(styleFor(snapshot.settings));
    setMode(pause.paused ? OFF : modeFor(snapshot, topUrl));
    previewKey = mode.kind === "on" ? snapshot.settings.previewKey : null;
  };
  const apply = (next: Snapshot) => {
    snapshot = next;
    refresh();
  };
  // The top address now: a page that is not a website is paused by its whole address, which
  // history.pushState can change after this script started.
  const currentTopUrl = () => hidingTopUrl(window) ?? topUrl;
  const askPause = () => {
    const query: PauseQuery = { type: "pause?", topUrl: currentTopUrl() };
    // A script left behind by a reloaded extension throws here instead of rejecting.
    try {
      chrome.runtime.sendMessage(query).then(
        (answer: unknown) => {
          if (isPauseState(answer) && pause.answer(answer)) refresh();
        },
        () => undefined,
      );
    } catch {
      // Hiding stays on: a page back from the cache forgot its pause first.
    }
  };
  chrome.runtime.onMessage.addListener((message: unknown) => {
    if (!isPauseNotice(message)) return;
    const step = pause.notice(message, pauseSite(currentTopUrl()));
    if (step === "changed") refresh();
    else if (step === "ask") askPause();
  });
  let unwatch = store.watch(apply);
  askPause();
  // Change events and pause notices may not reach a page while it sits in the back/forward cache.
  addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    if (pause.forget()) refresh();
    unwatch();
    unwatch = store.watch(apply);
    askPause();
  });
}
