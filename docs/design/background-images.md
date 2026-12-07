# Hide CSS background images (task 3)

Grade: Risky. It changes the page-hiding path of the content scripts (src/content/), including the CSS injected at document_start and the logic that releases small icons, which AGENTS.md section 11 lists.

## Goal

Photos painted as CSS background images (hero banners, card thumbnails, page backgrounds), on elements and on their ::before and ::after pseudo-elements, in the document and inside shadow roots, are hidden from document_start, and a hidden background larger than the small-icon limit shows the broken-image icon. Small backgrounds (sprite icons) are released by task 2's size rule, and backgrounds made only of gradients stay as the page draws them. Backgrounds that appear or change after load, through class changes, inline styles, late stylesheets or new nodes, are covered by the same rule. Hiding changes only paint properties, so layout, clicks and the text inside a hidden element stay as they are (D-010).

## Platform facts

Sources: probes run in this container on Chromium 158.0.8127.88 with synthetic local pages and a throwaway unpacked extension; task 2's and task 7's platform facts (docs/design/hide-first.md, docs/design/shadow-roots.md) still hold.

| Fact | Status |
|---|---|
| CSS cannot select an element by whether it has a background image or by its size; only computed style tells | CSS selectors have no such feature |
| `background-size: 0 0` stops every background layer from painting (url(), gradients, image-set()), on body and html too (including the background they propagate to the canvas), keeps `background-color`, and leaves the computed `background-image` readable | probe (pixel counts, computed style) |
| `border-image: url(<svg>) 0 fill / 0 / 0 stretch` paints the image over the whole border box, above the element's background and below its text and children; the box keeps its size; the page's border is not drawn while it applies and border-radius does not round it | probe (pixel counts, screenshot, layout sizes) |
| An SVG border-image with no intrinsic size is drawn at the box's size, so a nested `<svg>` 32 px square placed at 50% 50% stays 32 px and centered in any box; in a box thinner than 32 px it is cut at the edges | probe (screenshot) |
| One `getComputedStyle(element).backgroundImage` read costs about 0.8 µs; a `::before` or `::after` read about 2 µs the first time and 1 µs after (7000 elements: 6 ms for the elements, 25 to 40 ms with both pseudo-elements); 300 roots of 21 elements with both pseudo-elements, 30 ms | probe (several runs, numbers vary by about a factor of 1.5) |
| A rule matching every element and its ::before and ::after adds roughly 10 to 20% to the style and layout time of inserting 7000 elements | probe (two runs, noisy) |
| While a stylesheet in head is still loading, computed style read in a MutationObserver callback does not include it; a `<link>` stylesheet's `load` event can come after a rendering step in which the sheet already applies (5 of 15 runs) | probe |
| In a `mouseover` listener, computed style already includes the `:hover` rules of the hovered element and its ancestors | probe |
| A ResizeObserver observing `border-box` is notified of padding changes, not of an ancestor's zoom change; `borderBoxSize` is in unzoomed CSS px | probe |
| `getComputedStyle(element, "::before").width` is the used size in px for a pseudo-element with a box (inline-block, block, absolute) and `auto` for an inline one | probe |
| ResizeObserver reports 0x0 for inline elements | ResizeObserver specification (inline boxes have no box size) |
| `observe()` on an element the observer already observes with the same options brings no new notification; `unobserve()` then `observe()` brings one in the next rendering step | probe |
| On a page of 1000 cards, classifying every element in the MutationObserver callback as the parser adds it, or in the callback that sees a class change on body, makes tasks of 70 to 150 ms | perf-hide.mjs, first implementation |
| Pointer and focus events are dispatched before the rendering step of the frame in which they are handled, so attributes set in their listeners apply before that frame paints | assumption (Chromium aligns input with frames; not probed) |

## What is hidden

- A part is an element itself, its `::before`, or its `::after`. Every element's parts are covered except img, input[type=image] and video, whose page backgrounds task 2's rule already replaces with its own while they are hidden.
- A part's background is classified from its computed `background-image`: `none`; gradient, when every layer is `none` or a gradient function (`linear-gradient`, `radial-gradient`, `conic-gradient`, their `repeating-` forms and `-webkit-` prefixes); image, when any layer is anything else (`url()`, `image-set()`, `cross-fade()`, `paint()`).
- Gradients are drawn things, like inline svg (D-009), and often carry a page's buttons and bars, so gradient parts are released at any size.
- Not covered: `border-image`, `list-style-image`, `mask-image`, `content: url()` (D-020), and pseudo-elements other than ::before and ::after (`::marker`, `::first-line`, `::first-letter`, `::backdrop`, `::selection`, scrollbar pseudo-elements). Pages rarely put photos there, `list-style-image` markers have no box the script can measure, and the icon itself is drawn with border-image (below).

## Hiding mechanism

content.css gets three more selector groups in its `@layer imageveil`, each with a document form and a `:host-context` form as in task 7:

```css
@layer imageveil {
  /* task 2's img, input[type=image] and video rule, unchanged */

  html:not([data-imageveil-off]):not([data-imageveil-bg~="shown-self"]),
  html:not([data-imageveil-off]) :not(img, input[type="image"], video, [data-imageveil-bg~="shown-self"]),
  html:not([data-imageveil-off]):not([data-imageveil-bg~="shown-before"])::before,
  html:not([data-imageveil-off]) :not([data-imageveil-bg~="shown-before"])::before,
  html:not([data-imageveil-off]):not([data-imageveil-bg~="shown-after"])::after,
  html:not([data-imageveil-off]) :not([data-imageveil-bg~="shown-after"])::after,
  :host-context(html:not([data-imageveil-off])) :not(img, input[type="image"], video, [data-imageveil-bg~="shown-self"]),
  :host-context(html:not([data-imageveil-off])) :not([data-imageveil-bg~="shown-before"])::before,
  :host-context(html:not([data-imageveil-off])) :not([data-imageveil-bg~="shown-after"])::after {
    background-size: 0 0 !important;
  }

  html:not([data-imageveil-off]) [data-imageveil-bg~="icon-self"],
  html:not([data-imageveil-off]) [data-imageveil-bg~="icon-before"]::before,
  html:not([data-imageveil-off]) [data-imageveil-bg~="icon-after"]::after,
  :host-context(html:not([data-imageveil-off])) [data-imageveil-bg~="icon-self"],
  :host-context(html:not([data-imageveil-off])) [data-imageveil-bg~="icon-before"]::before,
  :host-context(html:not([data-imageveil-off])) [data-imageveil-bg~="icon-after"]::after {
    transition-property: none !important;
    border-image: url("data:image/svg+xml,…") 0 fill / 0 / 0 stretch !important;
  }
}
```

- Hide first (D-008): from document_start, no background layer of any part paints until the script releases that part with a `shown-` token. A part with no background image is not changed by the rule, so only parts that have one need a token.
- `background-size: 0 0` stops the layers from painting without changing `background-image`, so the script can always read what the page wants to paint, also while the part is hidden; the page's `background-color` stays, so a hero whose page set a dark fallback color keeps it under its white text.
- The icon is the broken-image drawing of task 2 on the same translucent gray, in an SVG that fills the box with the gray and draws the icon 32 px square at its center. It is a border-image with `fill`, so it paints over the hidden background and the page's background color, below the element's text and children; it changes no size, so clicks, links and text stay where they are. While it applies the page's border is not drawn and the box's corners are square. The `data:` URL is the same kind as task 2's (D-023): no file is exposed.
- The icon rule turns off the page's transitions on the part, as task 2's rule does, so a part hidden again after a release does not slide out through a transition on `background-size`.
- The rule and the icon change only paint properties, as task 2's rule does, so classification never changes a size and ResizeObserver cannot loop.
- Tokens live in one attribute, `data-imageveil-bg`, as a space-separated list: `shown-self`, `shown-before`, `shown-after` release a part; `icon-self`, `icon-before`, `icon-after` draw the icon on a hidden part.

## Classification

For each part, from its kind and size, while the mode is not off:

- none: no token.
- gradient: `shown-` in every mode but off, pending included, since nothing in a gradient is a photo.
- image: in mode `on` with a limit, `shown-` when the part's size passes task 2's rule (`classify`: width and height above 0 and at most iconMaxPx), otherwise `icon-`; in mode `on` without a limit (iconExemption off), `icon-`; while pending, no token, so the part stays hidden without the icon until the settings arrive and it is measured, and a sprite never shows the icon for a moment.
- No `icon-` token for a part whose box is inline (`display: inline`, or `contents`), where the icon would be cut into each line fragment, nor for html and body, where it would tint the whole page; those parts stay hidden without the icon.

The size of a part is its border box in CSS px times the element's `currentCSSZoom`, because a background paints under the padding and the border, not only the content: an element itself from ResizeObserver's `borderBoxSize`; a pseudo-element from its computed width and height, plus padding and border unless its `box-sizing` is `border-box`, read in the ResizeObserver callback, where layout is clean. A pseudo-element whose computed width or height is not in px (an inline one) has no size and is not released.

Every element with a gradient or image part is observed by the content script's ResizeObserver with the `border-box` box, so its own size is measured again whenever its box changes, before that frame paints. Classification outside the ResizeObserver callback reads only computed style, which needs no layout, and decides at once with the sizes last measured. When that leaves a size unknown or possibly stale (an image part never measured, or an image on a pseudo-element, whose size can change while its element's box does not), the element is observed afresh (`unobserve`, then `observe`), so the next rendering step measures it before paint. The element's own size is kept while it has no background of its own, for one it gets later without a size change. The notification that follows observing an element afresh measures only sizes, since the style was just read.

## When parts are classified

Hiding never waits for these: the static rule hides first. They decide releases and icons, so a late one means a sprite or a gradient missing for a moment, or a hidden part without the icon, not a photo shown; the exception is a part already released, below.

Changes are collected as work, and classified in the next `requestAnimationFrame` callback, which comes before that frame's style, layout and paint. The MutationObserver callback only records the changed subtree (an added node, an element whose attributes changed, a scope to rescan); the frame callback walks the recorded subtrees and the registered roots hosted in them, reads the computed style of each element and its ::before and ::after, and writes the tokens after all its reads, so style is recalculated once. It stops after 8 ms and goes on in the next frame, so a large rescan is spread over frames instead of making one long task. A subtree is recorded once per frame, and an element that a frame already classified is not classified again for work recorded before that frame.

1. Added nodes: each added element and its subtree are recorded; nodes added under a parent recorded in the same frame are covered by it.
2. Attribute changes: the MutationObserver watches all attributes in the document and in registered roots, since page selectors can depend on any of them. A change to `class` or any other attribute records the element and its subtree; a change to `style` records the element alone, and its subtree too when the new value sets a custom property (`--`), since custom properties are inherited. An element whose part is released when the page changes it, or is added again after being moved, is classified at the end of the MutationObserver callback, before any paint, since its new style could hold a large photo. Changes to the extension's own attributes are set back to the script's state as before; a copied `data-imageveil-bg` is removed like a copied release marker.
3. Stylesheets: an added, removed or changed `<style>` or `<link>` (child list, or its attributes), a `load` event from a `<link>` (listened for in the capture phase on the document and on each registered root), and an `adoptedStyleSheets` assignment reported by the main-world script record a rescan of their scope; a document scope includes every registered root, since inherited custom properties and `::part()` reach into roots.
4. A sheet applied before its `load` event: at the start of each ResizeObserver callback the script compares `document.styleSheets.length` and `document.adoptedStyleSheets.length` with the last rescan, and records a rescan of the document if they changed. It runs whenever any observed element changes size, which a new stylesheet usually causes.
5. Size changes: the ResizeObserver callback measures the parts of each notified element again; an element whose style was not just read is read again as well.
6. Pointer and focus: `mouseover`, `mouseout`, `focusin`, `focusout`, `mousedown` and `mouseup` listeners (capture phase, on the document and on each registered closed root; these events are composed, so the document's listener sees the whole path of an open root) classify the elements in the event's composed path at once, where `:hover`, `:focus` and `:active` change, before the frame paints. This also covers a large gradient part that gets a photo on hover.
7. Mode changes: every element that has tokens gets the tokens of the new mode at once from the kinds and sizes last read, so a sprite released under a higher limit is hidden before the next paint, and a rescan of the document is recorded; in mode off nothing is classified and every token is removed, while the kinds and sizes are kept.

## Content script

src/content/index.ts keeps task 2's and task 7's structure: one MutationObserver and one ResizeObserver, created at start and never recreated. Changes:

- A per-element state (`WeakMap`) holds the kinds and sizes last read and the tokens the script wants; `data-imageveil-bg` is written only when the wanted tokens change, and set back when the page changes it.
- The MutationObserver options for the document and for roots drop `attributeFilter` and keep `childList` and `subtree`.
- Elements are observed with `device-pixel-content-box` when they are img or input[type=image] (task 2) and with `border-box` when they have a background part; an element is never both. Observations started inside the ResizeObserver callback wait for the next frame, so the page sees no loop error.
- The ResizeObserver callback handles parser probes (task 7), releasable images (task 2) and background elements, telling them apart by the state the script keeps.
- The work queue and its frame callback, the stylesheet listeners, the sheet-count check and the pointer and focus listeners above.
- Task 7 defect: a declarative root nested in a root inside which the parser paused could stay unregistered, and its images shown. The parser's open elements are now followed into their roots and down the last element of each, and when parsing ends every registered root is searched for hosts.

src/content/classify.ts gets the pure parts, with unit tests: `backgroundKind(value)` (top-level comma split, gradient function names), `cssBoxSize(style, zoom)` (border-box size in px, or null when a size is not in px), and `bgTokens(parts, mode)`.

src/content/main-world.ts is unchanged: the `adoptedStyleSheets` report it already sends for roots is what records a root's rescan.

No manifest change: content.css is the same file the manifest already declares.

## What the page can see

- `data-imageveil-bg` on every element with a background image or gradient, in the document and in roots, and its changes in the page's own MutationObservers. Pages that rewrite all attributes of an element remove it; it is set back in the next microtask.
- The extension's listeners for pointer, focus and `load` events are passive and change nothing about the events.
- Background parts whose page `border-image` is replaced by the icon while hidden.

## Cost

On the page's main thread:

- The MutationObserver callback costs a few operations per added node or changed element, whatever the size of the subtree; on a page appending 600 shadow hosts in one task it took 7 to 10 ms of that task.
- Classification costs about 1 µs per element and 2 to 4 µs for its two pseudo-elements, at most 8 ms per frame plus the style recalculation its first read forces, which the frame would otherwise do after it; a page of 7000 elements is classified over several frames.
- A full rescan (settings change, a stylesheet change, a class change on html or body) is the same walk over the whole document and its roots, spread over frames the same way.
- Style recalculation pays for one more universal rule and its two pseudo-element forms (about 10 to 20% on a large insertion).
- Pointer and focus events classify only the elements on the event's path (tens), at once.
- Each registered closed root carries six more passive listeners; every root carries a `load` listener.

## Gaps

- An element that has no background image when classified and gets one later without any trigger above (a media query with no size change, `:hover` of another element through a combinator or `:has()`, an animation of `background-image`, a CSSOM change such as `insertRule` or `replaceSync`, an edit of a `<style>` element's text node in place, an ancestor's inline style change that removes a custom property) keeps it hidden without the icon until the element is classified again; a sprite stays missing that long.
- A part released as small or as gradient-only that later gets a large photo through such a change shows it until the element is classified again. Size changes of the element, changes to its own attributes, and `:hover`, `:focus` and `:active` on the element or its ancestors are covered before the next paint.
- A released part that a change not on the element itself (an ancestor's attribute, a move of its subtree, a stylesheet) turns into a large photo shows it until the frame callback reaches it: in no frame when the change comes before the frame's animation-frame callbacks and the work fits in 8 ms; for one frame when the page makes the change in its own animation-frame or ResizeObserver callbacks, or a stylesheet applies before its `load` event and is found in the ResizeObserver callback; for more frames when the work passes 8 ms.
- An element observed afresh from a MutationObserver callback that follows the page's own ResizeObserver callback can miss that rendering step: a released pseudo-element made large there shows for one frame, and the page gets a ResizeObserver loop error event. Task 2's images have the same exposure.
- Releases wait for the frame callback: sprites and gradients in new content, and after a stylesheet change or a settings change, are hidden for at least the frame that shows the content, longer when the work spans several frames.
- A released pseudo-element is measured again when its element is classified or changes size; one that grows with no such trigger shows its background at the larger size until then.
- An ancestor's zoom change is not reported for background elements (border-box observation); a released small background enlarged only by an ancestor's CSS zoom stays released.
- A stylesheet that applies in a rendering step before its `load` event, when no observed element changes size in that step, leaves sprites and gradients hidden until its `load` event.
- Classification needs the content script: if it fails, every background image stays hidden without the icon, sprites and gradients included.
- Inline `!important` `background-size` or `background` on the element, a page layer named `imageveil`, and inside roots the cases of task 7, beat the rule.
- The icon has square corners on rounded boxes, hides the page's border while shown, is cut in boxes thinner than 32 px, and is not drawn on cells of a table with collapsed borders, where border-image does not apply.
- Text whose color relies on the photo behind it (white text on a hero with no background color) is shown on the translucent gray over the page's own background, which can be hard to read.
- `background-clip: text` with a photo hides the text drawn with it; with a gradient it shows once released.
- The gaps of tasks 2 and 7 apply.

## Slow tests

The test pages' indicator (tests/browser/pages.ts) also follows elements marked `data-bg` by the page: its ResizeObserver observes them with `border-box` and, in every callback, which runs after the extension's and before paint, records a violation for any part whose computed `background-image` has an image layer, whose size is above the limit or 0, and that is not hidden (any `background-size` layer other than `0px 0px`). A second log records parts marked `data-sprite` that are not released in a callback, for the scenarios that require sprites not to blink.

Scenarios (new file tests/browser/background.test.ts; tasks 2 and 7 scenarios run unchanged):

1. Large background photo: a 600x300 hero with a url() background and text is hidden (no red pixels), shows the icon, keeps its size, its text and its page background color; the indicator log is empty.
2. Sprite icon: a 24 px element with a sprite background is released (red pixels present) and never seen unreleased (sprite log empty) when its style is in an inline `<style>`.
3. Gradient: a 600x60 gradient bar is released (its colors present); a gradient button that gets a photo on `:hover` is hidden while hovered, with the indicator log empty.
4. Pseudo-elements: a large `::before` photo over a card is hidden, a 12 px `::after` sprite is released, and a released 12 px `::before` sprite that a class makes 200x150 while its element keeps its box is hidden in that frame.
5. Class change after load: adding a class that gives a 400x300 element a photo hides it with the indicator log empty; removing it again clears the icon.
6. Inline style: an element given `style="background-image: url(…)"` after load is hidden with the icon.
7. img with a background: a 200x150 img with a red page background and a blue source shows no red; a 24 px released img shows its page background.
8. Shadow roots: a background photo in an open and in a closed root, and on `::before` in a root, is hidden; a sprite in a root is released.
9. Late stylesheet: a `<link>` added after load gives a sprite and a hero their backgrounds; the hero is hidden throughout and the sprite ends released.
10. Settings: global off shows backgrounds; on hides them again; `iconMaxPx` 16 hides a 24 px sprite and 48 releases it; iconExemption off draws the icon on the sprite.
11. Growth: a released 32 px background element grown to 200 px is hidden in the same frame (indicator log empty), and released again when shrunk.
12. Sizes and style read earlier: an element whose own sprite is removed while it grows, and that is then given a photo with no size change, is hidden; a gradient element whose style was read on hover, and that a media query later turns into a photo while it grows, is hidden.

Task 2's and task 7's scenarios must pass unchanged. tests/browser/shadow.test.ts gains the task 7 defect: a page streamed in two parts, the first ending inside a declarative root before a nested host, whose nested root's image must be hidden.

## Unit tests

- `backgroundKind`: `none`; each gradient function and its `repeating-` and `-webkit-` forms; `url()`; `image-set()`; several layers mixing gradients and `url()`; commas inside a gradient's arguments; quoted URLs containing commas and parentheses.
- `cssBoxSize`: px values with padding and border, under `content-box` and `border-box`; `auto`; zoom.
- `bgTokens`: each kind in each mode (pending, off, on with and without a limit), sizes at the limit and one past it, 0, unknown sizes, inline boxes, html and body.

## Verification

Completion criteria and why this scope:

- Fast tests, `npm run typecheck`, `python3 tools/check_code.py`, `npm run build`, and all slow tests (tasks 2, 7 and this one).
- The scenarios above, because hiding depends on cascade order, computed style timing and rendering order, which only a real browser shows. Axes, each kept because behavior branches on it: background kind (none, gradient, image), part (element, ::before, ::after), size against the limit, how the background arrives (markup with inline style, class change, inline style, late stylesheet, hover), document or open or closed root, settings mode. Light and dark are not repeated: the icon is the same translucent drawing as task 2's.
- Performance, criteria fixed before measuring: tools/repro/perf-hide.mjs gains a `backgrounds` page: 1000 cards, each a 200x150 element with a url() background holding a 24 px sprite element, a link with a 12 px `::after` sprite, a 200x8 gradient bar and a paragraph, plus 20 1200x300 heroes with a `::before` photo, sharing three cached image URLs. Actions in one run, each five times: load; append 500 cards in one batch; toggle a class on body that changes the cards' background position; change `iconMaxPx`. The `images` and `shadow` pages are measured again, since every added element is now classified. Main's dist/ and this branch's, once each, same browser and order. Pass: longest task at most 100 ms or not longer than baseline, and no more tasks over 50 ms than baseline; the settings change passes with a longest task at most 100 ms.
- Result: on the final code every page and action met the criteria in one batch, except the shadow page's append, which had one more task over 50 ms than main in one batch (79 ms) and none more in the next. Earlier batches of the backgrounds page's load had up to two more such tasks (at most 84 ms), while main's own results moved between batches by as much (no such task to three). Results this close to the threshold were accepted as within the measurement's variation. The numbers are in the PR.
- Rollback: going back to main shows background images again and nothing else; this task stores nothing and changes no stored format.
- Not checked here: real sites with hero banners and sprite icons, slow networks (the user's check in desktop Chrome).
- Expected checking time: about 120 minutes (slow tests 60, performance 30, reviews 30).

## Decisions

Recorded in docs/decisions.md:

- D-030 | Background images of elements and their ::before/::after are hidden from document_start and shown only once classified as released (D-008)
- D-031 | A background part is released when every layer is a gradient, or when its border box times CSS zoom passes D-021's size test
- D-032 | A hidden background part above the limit shows the icon as a border-image fill over its background color, under its content; no icon on inline boxes, html or body
- D-033 | Task 3 hides non-gradient background-image layers only; border-image, list-style-image and pseudo-elements besides ::before/::after stay shown

## Files

- src/content/content.css: the background rule and the icon rule.
- src/content/classify.ts: `backgroundKind`, `cssBoxSize`, `bgTokens`. Tests next to it.
- src/content/index.ts: background state, classification triggers, work queue, listeners, the task 7 defect fix.
- tests/browser/: indicator and pages, background.test.ts, the shadow.test.ts scenario.
- tools/repro/perf-hide.mjs: the `backgrounds` page and the body-class action.
- docs/decisions.md, docs/roadmap.md (task 3 done).

## Commit order

Each commit passes the fast tests and machine checks, and from step 4 on the slow tests too.

1. This design doc.
2. Decision entries.
3. `backgroundKind`, `cssBoxSize`, `bgTokens` and their unit tests.
4. content.css rules and the content script's classification, triggers and listeners.
5. Slow-test indicator, pages and scenarios; the task 7 defect fix with its scenario; perf-hide.mjs `backgrounds` page.
6. Classification moved to the frame callback, from the performance measurement.
7. Fixes from the reviews, each with its test.
8. docs/roadmap.md: task 3 done.
