# Hide media inside shadow roots (task 7)

Grade: Risky. It changes the page-hiding path of the content scripts (src/content/) that AGENTS.md section 11 lists, and adds a second entry to content_scripts in src/manifest.json, a field that section lists too.

## Goal

img (inside picture too), input[type=image] and video inside shadow roots are hidden and released by the same rules as in the document (D-020 to D-023, D-011): open and closed roots, roots attached after their host is in the document, roots the parser builds from `<template shadowrootmode>`, and roots inside roots. Inside a root, too, hiding is in place before the media's first paint, and an element whose classification is pending or failed stays hidden (D-008). Global off and exception sites release media inside roots as they do in the document, and the frame rule (D-019) is unchanged.

## Platform facts

Sources: probes run in this container on Chromium 158.0.8127.88 with throwaway unpacked extensions and synthetic local pages; the archived source of the official extension docs (GitHub GoogleChrome/developer.chrome.com, frozen in November 2023); Chromium's extensions/common/api/_api_features.json (GitHub chromium/chromium, main); the reference text in @types/chrome 0.3.10. developer.chrome.com itself does not resolve from this container.

| Fact | Status |
|---|---|
| Document CSS, the content-script CSS included, does not reach img inside open or closed shadow roots | probe (task 2, again here) |
| The document's MutationObserver (childList, subtree) reports nothing that happens inside a shadow root; attaching a root to an element already in the document produces no record at all | probe |
| A custom element defined after its elements are in the document is upgraded later; its constructor attaches the root with no mutation record | probe |
| `chrome.dom.openOrClosedShadowRoot(element)` works in an isolated-world content script with no permission, returns open and closed roots, and null for the browser's own roots (video controls, input range) | probe; `"dom": { "contexts": ["privileged_extension", "content_script"] }` in _api_features.json; "@since Chrome 88" in @types/chrome |
| One `chrome.dom.openOrClosedShadowRoot` call costs about 1.4 µs; the `shadowRoot` getter about 0.02 µs (10 000 elements, three passes) | probe |
| A content script with `"world": "MAIN"` at document_start runs before the first page script in head; its replacement of `Element.prototype.attachShadow` is in place there and visible to the page (`toString()` no longer says native code) | probe; `world` is documented for manifest content scripts in the archived docs |
| The main-world script also runs in same-origin iframes and about:srcdoc frames, and in a script-created about:blank frame before the creating script can reach its `attachShadow` | probe (all_frames, match_origin_as_fallback) |
| Manifest content scripts with `world` work from Chrome 111 | assumption (not in the archived docs; below the manifest's minimum 120 if true) |
| `CustomEvent.detail` set in the main world reads as null in the isolated world, for a node and for an object holding one | probe |
| `InputEvent.getTargetRanges()` drops a StaticRange whose container is inside a shadow tree | probe |
| A `MouseEvent` whose `relatedTarget` is the host, dispatched on the host's own tree root (a ShadowRoot, or for a host in the document or in a detached light tree, any node outside shadow trees), reaches an isolated-world listener on that node with `relatedTarget` equal to the host; dispatched anywhere else, `relatedTarget` is retargeted to the outermost host | probe |
| Of two content scripts declared for the same frame at document_start, the one listed first runs first; neither runs after a page script | probe (both orders); the ordering itself is an assumption, and the design does not rely on it |
| A parser-built root exists when the parser reaches `<template shadowrootmode>`, while the document is still loading; nothing reports it. If the host's insertion and the template's start tag fall in one parser batch, the document's MutationObserver callback for the host already sees the root and its parsed children | probe (with a server that pauses between `<div id=host>` and the template, the root and its image exist and paint with nothing reported) |
| A constructed CSSStyleSheet made in the isolated world can be adopted into open and closed roots from there; assigning `adoptedStyleSheets` from the isolated world does not run a main-world replacement of the setter | probe |
| `ShadowRoot.prototype` has an own `adoptedStyleSheets` accessor whose setter the main world can replace | probe |
| Inside a root, an `!important` rule in a cascade layer of an adopted sheet beats unlayered page `!important` rules in the root's `<style>` and in adopted sheets, and layered page `!important` rules in adopted sheets listed after it; it loses to layered page `!important` rules in the root's `<style>` (adopted sheets come after `<style>` elements), to a page layer of the same name, and to inline `!important` | probe |
| A `<style>` placed as the root's first child beats layered page `!important` rules in later `<style>` elements | probe |
| `:host-context(html:not([attr]))` inside roots, nested roots included, follows the attribute on the document's html element at once in both directions | probe |
| A document stylesheet whose selector list also holds `:host-context(...)` selectors still applies its other selectors in the document | probe |
| A ResizeObserver created in the isolated world observes elements inside closed roots, reports 0x0 for a detached one and its size once inserted | probe |

## How roots are found

Roots come into being by three paths, and each one is caught where it happens:

1. `attachShadow`, the only imperative path (custom element constructors, connectedCallback, upgrades after a late `customElements.define`, any later call). The main-world script replaces `Element.prototype.attachShadow` with a wrapper that calls the original and then tells the isolated script about the host, synchronously, before returning the root to the page. The isolated script puts the hiding sheet into the root at that moment, while it is still empty, so whatever the page adds to it is hidden from the start, connected or not.
2. The parser's declarative roots (`<template shadowrootmode>`, in the document or in parsed content of a root already found). The document's MutationObserver, and the same observer on every root already found, checks each added element that can host a root with `chrome.dom.openOrClosedShadowRoot`. The callback runs in the microtask after the parser's batch, before the next paint.
3. Roots inside a root found by path 2: when a root is registered, its current subtree is searched for hosts once, so declarative roots nested inside it and roots attached inside it before it was registered are found in the same callback.

`canHostShadow(localName)` filters elements before the `chrome.dom` call: only custom element names (with a hyphen) and the built-in elements that may host a root (article, aside, blockquote, body, div, footer, h1 to h6, header, main, nav, p, section, span) are asked. img, video, a, li and the rest never are.

While the document is loading, each callback of the document's observer also asks the last element added in the previous callback and its ancestors. Those are the elements the parser still had open when it stopped, so a declarative root whose template start tag fell after a parser pause is found at the parser's next batch; until then its media can paint (see "Gaps").

## Channel between the two worlds

The isolated world cannot see the main world's objects, and the main world cannot use extension APIs, so the two talk only through DOM events, and the main world holds no settings or data:

- Handshake, before any page script: the isolated script makes a detached `span`, the channel, and offers it on `document` as the `relatedTarget` of a `MouseEvent`, once when it starts and again when the main-world script announces itself; the main-world script keeps the first offer and acknowledges on the channel itself, after which the isolated script stops listening on `document`. Both scripts run at document_start before the page's scripts, in either order, so the page never sees the handshake.
- Notification: the main world dispatches a `MouseEvent` named `imageveil-root` whose `relatedTarget` is the host, on the host's tree root when that is a ShadowRoot, and on the channel otherwise. The isolated script listens on the channel and on every root it has registered. A host inside a root from path 1 always finds a listener there, since such roots register as they are attached; a host inside a declarative root that is not registered yet goes unheard, and the search of that root's subtree at registration (path 3) finds it in the same callback.
- The main-world script reads `dispatchEvent`, `getRootNode`, the `host` getter, `MouseEvent` and the originals it replaces once at start, so later page changes to those prototypes do not reach the channel.
- Events the page forges on its own roots can only make the isolated script look at a host's root, which it would hide anyway; a host from another document is ignored.

## Hiding inside a root

- The isolated script makes one constructed CSSStyleSheet from the text of src/content/content.css, which the build places into content.js, and puts it first in every registered root's `adoptedStyleSheets`. One sheet object serves all roots.
- content.css holds each hiding selector twice: `html:not([data-imageveil-off]) img:not([data-imageveil-shown])` for the document and `:host-context(html:not([data-imageveil-off])) img:not([data-imageveil-shown])` for roots, in one selector list inside the same `@layer imageveil` rule. In the document the `:host-context` selectors match nothing, and in a root the `html` selectors match nothing, so the document stylesheet from the manifest and the root sheet are the same file, and the declarations stay in one place. Everything else about the rule (properties, icon, layer, why it leaves layout alone) is unchanged from task 2.
- The off state reaches roots through `:host-context(html:not([data-imageveil-off]))`, which looks across shadow boundaries to the document's html element, so the one attribute the isolated script already keeps in place turns hiding off and on in the document and in every root at once.
- Pages replace a root's `adoptedStyleSheets` (Lit and FAST assign their styles right after `attachShadow`). The main-world script also replaces the `ShadowRoot.prototype.adoptedStyleSheets` setter with one that calls the original and then sends the same notification for the root's host; the isolated script puts its sheet back first in the list before the setter returns to the page.
- Released elements inside roots carry `data-imageveil-shown` like those in the document, and the same rule hides everything else; if the script has not reached the root yet, nothing in it is released.

## Content script

src/content/index.ts keeps task 2's structure: one MutationObserver and one ResizeObserver, created at start and never recreated, so page observers created later still run after them. Changes:

1. Registration of a root (first sight by any path): put the sheet first in its `adoptedStyleSheets`; add it to the registry; `mutationObserver.observe(root, …)` with the same options as the document (child list, subtree, the release marker); listen for `imageveil-root` on it; then, as for added nodes, sync markers and observe every img and input[type=image] in it when the mode releases icons, and search it for hosts (path 3). A root seen again only gets its sheet checked.
2. The registry holds the roots as `WeakRef`s with a `WeakSet` for membership, so removed components are not kept alive; dead references are dropped when a mode change walks the list and whenever the list has doubled since the last walk.
3. MutationObserver callback: records from roots are handled like records from the document (added releasable elements observed, copied markers removed, page changes to the marker undone); each added element that `canHostShadow` is also asked for a root (path 2); while loading, the last-added tail check above; the off attribute still lives only on the document's html element.
4. Mode change: markers are removed and releasable elements observed in the document and in every registered root.
5. The ResizeObserver callback and the size rule are unchanged; elements inside roots are observed by the same observer.

src/content/main-world.ts, bundled as content-main.js, runs in the main world at document_start: the frame check (`hidingTopUrl`, the same pure function the isolated script uses; a frame that does not hide installs nothing), the handshake, and the two replacements. It imports nothing else, reads no storage and adds no global.

## Frames

Both scripts run in all frames with `match_origin_as_fallback`. A frame that does not hide under D-019 gets no main-world replacements and no roots registered. Same-origin frames, about:srcdoc and about:blank frames handle their own roots with their own scripts.

## Manifest

```json
"content_scripts": [
  {
    "matches": ["<all_urls>"],
    "css": ["content.css"],
    "js": ["content.js"],
    "run_at": "document_start",
    "all_frames": true,
    "match_origin_as_fallback": true
  },
  {
    "matches": ["<all_urls>"],
    "js": ["content-main.js"],
    "run_at": "document_start",
    "all_frames": true,
    "match_origin_as_fallback": true,
    "world": "MAIN"
  }
]
```

No permission, host_permissions or web_accessible_resources change. The second entry has the same matches as the first, so the install warning should stay "Read and change all your data on all websites" (assumption for the user's install check).

## Build

tools/build.mjs adds the main-world entry and loads `.css` imports as text for content.js (`loader: { ".css": "text" }`, with a `*.css` module declaration for TypeScript); content.css is still copied to dist/ for the manifest. No dependency is added.

## What the page can see

- `Element.prototype.attachShadow` and the `adoptedStyleSheets` setter are not native functions: their `toString()` shows the wrapper, and an error thrown by the original (for example `attachShadow` on an element that cannot host a root) carries a stack frame with the extension's `chrome-extension://<id>/content-main.js` URL, which reveals the extension's ID. Nothing in the extension is fetchable with that ID, since nothing is web-accessible (D-023).
- The extension's sheet appears in `adoptedStyleSheets` of open roots, and of closed roots to the page code that holds them.
- `imageveil-root` events dispatched on the page's own roots can be heard by a listener the page puts on that root for that name.
- Release markers inside roots, as in the document.
- Nothing is added to `window`, and the handshake happens before page scripts run.

## Cost

- Every `attachShadow` call: one event dispatch and one registration in the page's call; on a page that builds hundreds of components in one task this is in that task (estimate: tens of microseconds per root; measured below).
- Every added element that can host a root: one `chrome.dom` call (about 1.4 µs); a page of 10 000 divs pays about 14 ms over its whole load, spread over the parser's batches. Added subtrees are not searched, except a root's own subtree when it is registered.
- One sheet shared by all roots; one MutationObserver and one ResizeObserver with more targets; a settings change walks the registry once.

## Gaps

- A declarative root whose template start tag comes in a later parser batch than its host (a network pause or parser yield between `<host>` and `<template shadowrootmode>`) paints its media until the parser's next batch inserts anything into the document; then the tail check finds it.
- Roots made without `attachShadow` and outside the parser are found only if their host is added to the document or a registered root after the root exists, and only if the host itself is the added node: `setHTMLUnsafe` and `parseHTMLUnsafe` with declarative templates, and `cloneNode`/`importNode` of a host whose root is clonable.
- A root attached through another frame's `attachShadow` (`otherFrame.Element.prototype.attachShadow.call(element)`) is not reported to this frame; it is found only as above.
- A page that removes the extension's sheet by changing the array in place (`root.adoptedStyleSheets.splice(…)`, `length = 0`) rather than assigning it shows that root's media until its next assignment.
- Inside a root, a layered page `!important` rule in the root's `<style>`, a page layer named `imageveil`, and inline `!important` beat the hiding rule.
- Media inside roots depends on the scripts running: if the content scripts fail before a root is registered, its media shows. The document's static stylesheet has no such dependency, and nothing static reaches roots.
- `:host-context` is supported by Chromium only; another browser would need another way to follow the off state (none is in scope, D-012).
- The gaps of task 2 apply inside roots too.

## Slow tests

The test pages get helpers in their first script, next to task 2's indicator: `__iv.watch(root)` makes the indicator's ResizeObserver and a MutationObserver of its own follow img, input[type=image] and video inside a root the page holds. Imperative roots are passed by the page code that attaches them; open declarative roots through `host.shadowRoot`; closed declarative roots through `ElementInternals.shadowRoot` of a custom element that keeps its internals. The indicator still runs after the extension's observers, since both of the page's observers are created later.

Scenarios (new file tests/browser/shadow.test.ts; task 2's scenarios run unchanged):

1. Kinds in roots: img, img in picture, input[type=image], video poster inside an open and a closed root are hidden (computed style where the test can reach the root, no red pixels everywhere); an img slotted from the light DOM is hidden by the document rule. Right after `attachShadow` and `innerHTML` in one page script, the new img computes as hidden.
2. Late roots: a root attached to a host already in the document, and custom elements upgraded by a `customElements.define` after load, are hidden with the indicator log empty.
3. Declarative roots: open and closed, and a declarative root nested inside one, hidden with the indicator log empty.
4. Roots in roots: an imperative root inside a closed root, and a host attached while detached and inserted later, hidden.
5. Size rule in roots: a 24 px img in a root is released; grown to 200 px it is hidden in the same frame and the indicator log stays empty; shrunk, released again.
6. Page interference: a Lit-style component that assigns its `adoptedStyleSheets` right after `attachShadow`, and again later, stays hidden; a forged or removed marker inside a root is undone; hostile unlayered `!important` rules in the root stay beaten.
7. Settings: global off releases media in roots (red pixels present) and on hides it again; an exception site shows media in roots; changing `iconMaxPx` reclassifies an icon in a root.
8. Frames: roots in a same-origin iframe are hidden; roots in a cross-origin frame inside a page that is not excepted are shown.

The chunked declarative gap is not a scenario; it is recorded above.

## Unit tests

- `canHostShadow`: each built-in host name, custom names (`x-a`, `my-el2`), names that cannot host (`img`, `video`, `svg`, `a`, `template`), the empty string.
- The root registry with plain objects: add, no duplicate on a second add, walk visits live entries, pruning drops collected ones (by replacing the WeakRef factory in the test), the doubling rule.
- `sheetFirst(list, sheet)`: missing → prepended; present anywhere → unchanged.

## Verification

Completion criteria and why this scope:

- Fast tests, `npm run typecheck`, `python3 tools/check_code.py`, `npm run build`, and all slow tests (task 2's and the new file).
- The scenarios above, because the behavior depends on cascade order, rendering order and how pages create roots, which only a real browser shows. Axes, each kept because behavior branches on it: how the root is made (imperative before or after insertion, upgrade, declarative, nested), open or closed (chrome.dom versus `shadowRoot`), size against the limit, settings mode, frame origin. Light and dark are not repeated: the root sheet is the same rule as task 2's.
- Performance, criteria fixed before measuring: tools/repro/perf-hide.mjs gains a page argument. The new page has 600 custom elements whose constructors attach a root (half open, half closed), assign `adoptedStyleSheets` and add one 24 px icon and one 200x150 image, plus 200 declarative roots with one 200x150 image each, sharing three cached image URLs. Actions in one run, each five times: load; append 600 more components in one batch; and change `iconMaxPx`. Task 2's page (3000 img, 20 video) is measured again too, since the document's observer does more for every added element. Main's dist/ and this branch's, once each, same browser and order. Pass: longest task at most 100 ms or not longer than baseline, and no more tasks over 50 ms than baseline; the settings change passes with a longest task at most 100 ms.
- Rollback: going back to main removes hiding inside roots and nothing else; this task stores nothing and changes no stored format.
- Not checked here: real sites built from web components, slow networks, the install warning text (the user's check in desktop Chrome).
- Expected checking time: about 120 minutes (slow tests 60, performance 30, reviews 30).

## Files

- src/content/content.css: `:host-context` selectors beside the document ones.
- src/content/classify.ts: `canHostShadow`, `sheetFirst`. Tests next to it.
- src/content/roots.ts: the registry. Tests next to it.
- src/content/index.ts: root registration, the channel's isolated side, the changes to the observers and mode change.
- src/content/main-world.ts: the main-world script.
- src/content/css.d.ts: the `*.css` text module declaration.
- src/manifest.json, tools/build.mjs.
- tests/browser/: pages, harness helpers, shadow.test.ts.
- tools/repro/perf-hide.mjs.
- docs/decisions.md, docs/roadmap.md (task 7 done).

## Commit order

Each commit passes the fast tests and machine checks, and from step 4 on the slow tests too.

1. This design doc.
2. Decision entries.
3. `canHostShadow`, `sheetFirst`, the registry, and their unit tests.
4. content.css `:host-context` selectors, CSS text in the build, the isolated script's root handling (paths 2 and 3, the tail check, registry, mode change): declarative roots and roots that exist when their host is inserted are hidden.
5. main-world.ts, its build entry and the manifest entry, and the channel's isolated side: imperative, late and nested roots are hidden.
6. Slow-test helpers and scenarios.
7. perf-hide.mjs page argument and the shadow-root page.
8. docs/roadmap.md: task 7 done.

## Open decisions

1. How roots are found. Recommendation: (c) both worlds, as above: a main-world wrapper of `attachShadow` reports imperative roots the moment they exist, and the isolated script finds declarative roots with `chrome.dom.openOrClosedShadowRoot` and reaches closed roots with it.
   - (a) Main world only: the main world cannot reach closed declarative roots (only `ElementInternals` of the page's own element can), and would need the settings and the size rule passed to it, which puts settings on the page's side.
   - (b) Isolated world only: no mutation record exists for a root attached to a connected host or for a custom element upgraded after `define`, so those roots, which are the common case for components defined by deferred or module scripts, would never be found; searching every element on every mutation would still miss them, since attaching changes nothing that is reported.
   - What changes with the pick: (b) removes the manifest entry and main-world.ts, and leaves late and upgraded roots visible; (a) moves registration and release into the main world.
   - Rests on verified facts (probes for each of the above).
2. How hiding goes into a root. Recommendation: a constructed sheet first in `adoptedStyleSheets`, put back by the main-world setter replacement when the page assigns the list.
   - A `<style>` element as the root's first child, put back by the MutationObserver when the page removes it: beats layered page rules in the root's `<style>` too, and needs no setter replacement; but it is a node in the page's root, so it changes `:first-child` and `:nth-child` matches, `firstElementChild`, `children` and the root's `innerHTML`, which can break the component's own styling and code.
   - What changes with the pick: "Hiding inside a root", the second replacement in main-world.ts, the in-place splice gap (gone with `<style>`), the layered-`<style>` gap (gone with `<style>`), scenario 6.
   - Rests on verified facts for cascade order and the setter; on an assumption that changes to the root's child nodes break more pages than layered `!important` rules on images inside roots.
3. Whether to accept what the page can see (section "What the page can see"), for open and closed roots alike. Recommendation: accept; it is needed to meet D-008 inside roots, and it exposes no file and no settings.
   - Leave closed roots out: closed roots skip the sheet and the release logic, so their media stays visible; the page still sees the replaced functions.
   - Do the whole task without the main world: option (b) of decision 1, with its gaps.
   - What changes with the pick: the scope of "How roots are found" and the scenarios for closed roots.
   - Rests on verified facts (probes of `toString`, the events and the sheet list); whether any site reacts to the replaced functions is an assumption for the user's check on real sites.
4. How the off state reaches roots. Recommendation: `:host-context(html:not([data-imageveil-off]))` selectors in content.css, so the one off attribute and one file serve both.
   - Disable the shared sheet (`sheet.disabled`) on mode change: no `:host-context`, but the off state then has two switches to keep in step, and the root sheet would be a separate rule text built from content.css by rewriting selectors.
   - Inherited custom property with a container style query: works across boundaries, but harder to read and only for custom properties.
   - What changes with the pick: content.css, the build step, mode change in index.ts.
   - Rests on verified facts (probe of `:host-context` in nested roots and of the selector list in the document).

New decision entries to add once approved:

- D-027 | active | Shadow roots: a MAIN-world script wraps attachShadow and the adoptedStyleSheets setter and tells the isolated script by DOM events; it holds no settings or data | PR
- D-028 | active | Declarative and nested roots are found by the content script's MutationObserver with chrome.dom.openOrClosedShadowRoot on elements that can host a root | PR
- D-029 | active | In shadow roots, hiding is one constructed sheet from content.css, first in adoptedStyleSheets; :host-context(html) follows the off attribute | PR
