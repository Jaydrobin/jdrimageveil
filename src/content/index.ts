import { defaultStore } from "../storage/store";
import type { Snapshot } from "../storage/schema";
import { classify, hidingTopUrl, modeFor, OFF, PENDING, sameMode, type Mode } from "./classify";

// Attribute names and selectors are shared with src/content/content.css.
const SHOWN = "data-imageveil-shown";
const OFF_ATTR = "data-imageveil-off";
const RELEASABLE = 'img, input[type="image"]';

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
const resizeObserver = new ResizeObserver((entries) => {
  if (mode.kind !== "on") return;
  for (const entry of entries) {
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

// Microtask after the page's change, before the next paint; it reads no layout.
const mutationObserver = new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === "childList") {
      if (record.target === document) syncRoot();
      for (const node of record.addedNodes) forEachReleasable(node, added);
    } else if (record.attributeName === OFF_ATTR) {
      if (record.target === document.documentElement) syncRoot();
    } else if (record.attributeName === SHOWN) {
      syncMarker(record.target as Element);
    }
  }
});
mutationObserver.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: [SHOWN, OFF_ATTR] });
// The html element can carry the off attribute in the page's markup, which no mutation reports.
syncRoot();

function setMode(next: Mode): void {
  if (sameMode(mode, next)) return;
  mode = next;
  syncRoot();
  // Rescanning gives every element a fresh initial ResizeObserver notification before the next
  // paint, so small icons are released again without blinking.
  resizeObserver.disconnect();
  shown = new WeakSet();
  for (const element of document.querySelectorAll(`[${SHOWN}]`)) element.removeAttribute(SHOWN);
  if (observing()) for (const element of document.querySelectorAll(RELEASABLE)) resizeObserver.observe(element, OBSERVE_BOX);
}

const topUrl = hidingTopUrl(window);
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
