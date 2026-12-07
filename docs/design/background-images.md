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
  html:not([data-imageveil-off]) :not([data-imageveil-bg~="shown-before"])::before,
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
    border-image: url("data:image/svg+xml,…") 0 fill / 0 / 0 stretch !important;
  }
}
```

- Hide first (D-008): from document_start, no background layer of any part paints until the script releases that part with a `shown-` token. A part with no background image is not changed by the rule, so only parts that have one need a token.
- `background-size: 0 0` stops the layers from painting without changing `background-image`, so the script can always read what the page wants to paint, also while the part is hidden; the page's `background-color` stays, so a hero whose page set a dark fallback color keeps it under its white text.
- The icon is the broken-image drawing of task 2 on the same translucent gray, in an SVG that fills the box with the gray and draws the icon 32 px square at its center. It is a border-image with `fill`, so it paints over the hidden background and the page's background color, below the element's text and children; it changes no size, so clicks, links and text stay where they are. While it applies the page's border is not drawn and the box's corners are square. The `data:` URL is the same kind as task 2's (D-023): no file is exposed.
- The rule and the icon change only paint properties, as task 2's rule does, so classification never changes a size and ResizeObserver cannot loop.
- Tokens live in one attribute, `data-imageveil-bg`, as a space-separated list: `shown-self`, `shown-before`, `shown-after` release a part; `icon-self`, `icon-before`, `icon-after` draw the icon on a hidden part.

## Classification

For each part, from its kind and size, while the mode is not off:

- none: no token.
- gradient: `shown-` in every mode but off, pending included, since nothing in a gradient is a photo.
- image: in mode `on` with a limit, `shown-` when the part's size passes task 2's rule (`classify`: width and height above 0 and at most iconMaxPx), otherwise `icon-`; in mode `on` without a limit (iconExemption off), `icon-`; while pending, no token, so the part stays hidden without the icon until the settings arrive and it is measured, and a sprite never shows the icon for a moment.
- No `icon-` token for a part whose box is inline (`display: inline`, or `contents`), where the icon would be cut into each line fragment, nor for html and body, where it would tint the whole page; those parts stay hidden without the icon.

The size of a part is its border box in CSS px times the element's `currentCSSZoom`, because a background paints under the padding and the border, not only the content: an element itself from ResizeObserver's `borderBoxSize`; a pseudo-element from its computed width and height plus padding and border, read in the ResizeObserver callback, where layout is clean. A pseudo-element whose computed width or height is not in px (an inline one) has no size and is not released.

Every element with a gradient or image part is observed by the content script's ResizeObserver with the `border-box` box, so a part is measured again whenever its element's box changes, before that frame paints. Reclassification outside the ResizeObserver callback decides at once with the last measured sizes, then observes the element again (`unobserve` and `observe`), which gives a fresh notification in the next rendering step, so a stale size is corrected before paint.

## When parts are classified

Hiding never waits for these: the static rule hides first. They decide releases and icons, so a late one means a sprite or a gradient missing for a moment, or a hidden part without the icon, not a photo shown.

1. Added nodes: the MutationObserver callback (document and every registered root) classifies each added element and its descendants. Computed style is read; layout is not.
2. Attribute changes: the MutationObserver now watches all attributes in the document and in registered roots, since page selectors can depend on any of them. A change to `class` or any other attribute reclassifies the element and its descendants, and the registered roots whose hosts are among them; a change to `style` reclassifies the element alone, and its descendants too when the new value sets a custom property (`--`), since custom properties are inherited. Changes to the extension's own attributes are set back to the script's state as before; a copied `data-imageveil-bg` is removed like a copied release marker.
3. Stylesheets: an added or changed `<style>` or `<link>` (child list, or its attributes), a `load` event from a `<link>` (listened for in the capture phase on the document and on each registered root), and an `adoptedStyleSheets` assignment reported by the main-world script queue a rescan of their scope; a document scope includes every registered root, since inherited custom properties and `::part()` reach into roots. Queued rescans run in one `requestAnimationFrame` callback, which comes before that frame's style, layout and paint, so several stylesheets loading in one frame cost one rescan.
4. A sheet applied before its `load` event: at the start of each ResizeObserver callback the script compares `document.styleSheets.length` and `document.adoptedStyleSheets.length` with the last rescan, and rescans the document at once if they changed. Layout is clean there and the frame has not painted yet; it runs whenever any observed element changes size, which a new stylesheet usually causes.
5. Size changes: the ResizeObserver callback reads the element's parts again and measures them.
6. Pointer and focus: `mouseover`, `mouseout`, `focusin`, `focusout`, `mousedown` and `mouseup` listeners (capture phase, on the document and on each registered root) reclassify the elements in the event's composed path, where `:hover`, `:focus` and `:active` change, before the frame paints. This also covers a large gradient part that gets a photo on hover.
7. Mode changes: every part in the document and in every registered root is classified again; in mode off nothing is classified and every token is removed.

## Content script

src/content/index.ts keeps task 2's and task 7's structure: one MutationObserver and one ResizeObserver, created at start and never recreated. Changes:

- A per-element state (`WeakMap`) holds the tokens the script wants and the last measured sizes; `data-imageveil-bg` is written only when the wanted tokens change, and set back when the page changes it.
- The MutationObserver options for the document and for roots drop `attributeFilter` and keep `childList` and `subtree`.
- Elements are observed with `device-pixel-content-box` when they are img or input[type=image] (task 2) and with `border-box` when they have a background part; an element is never both.
- The ResizeObserver callback handles parser probes (task 7), releasable images (task 2) and background elements, telling them apart by the state the script keeps.
- The rescan queue, the stylesheet listeners, the sheet-count check and the pointer and focus listeners above.

src/content/classify.ts gets the pure parts, with unit tests: `backgroundKind(value)` (top-level comma split, gradient function names), `pseudoSize(style)` (px or null), and `bgTokens(kinds, sizes, mode, inline)`.

src/content/main-world.ts is unchanged: the `adoptedStyleSheets` report it already sends for roots is what queues a root's rescan.

No manifest change: content.css is the same file the manifest already declares.

## What the page can see

- `data-imageveil-bg` on every element with a background image or gradient, in the document and in roots, and its changes in the page's own MutationObservers. Pages that rewrite all attributes of an element remove it; it is set back in the next microtask.
- The extension's listeners for pointer, focus and `load` events are passive and change nothing about the events.
- Background parts whose page `border-image` is replaced by the icon while hidden.

## Cost

From the probes above, on the page's main thread:

- Classifying one element costs about 1 µs for itself and 2 to 4 µs for its two pseudo-elements: a page of 7000 elements pays roughly 20 to 40 ms over its whole load, spread over the parser's batches, and a page that inserts 7000 elements in one task pays it in that task.
- A full rescan (settings change, a stylesheet change) costs the same once per frame at most; a class change on html or body rescans the whole document once per frame at most, through the microtask that sees it.
- Style recalculation pays for one more universal rule and its two pseudo-element forms (about 10 to 20% on a large insertion).
- Inline `style` changes cost one element read each, unless they set custom properties.
- Pointer and focus events reclassify only the elements on the event's path (tens).
- Shadow roots add only their elements to the same costs; a rescan of the document visits every registered root.

The measurement under "Verification" decides whether this is acceptable.

## Gaps

- An element that has no background image when classified and gets one later without any trigger above (a media query with no size change, `:hover` of another element through a combinator or `:has()`, an animation of `background-image`, a CSSOM change such as `insertRule` or `replaceSync`) keeps it hidden without the icon until the element is classified again; a sprite stays missing that long.
- A part released as small or as gradient-only that later gets a large photo through such a change shows it until the element is classified again. Size changes of the element, attribute changes, and `:hover`, `:focus` and `:active` on the element or its ancestors are covered.
- A pseudo-element's size is measured when its element is; a released pseudo-element that grows while its element keeps its box shows its background at the larger size until then.
- An ancestor's zoom change is not reported for background elements (border-box observation); a released small background enlarged only by an ancestor's CSS zoom stays released.
- A stylesheet that applies in a rendering step before its `load` event, when no observed element changes size in that step, leaves sprites and gradients hidden for that frame.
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
2. Sprite icon: a 16 px element with a sprite background is released (red pixels present) and never seen unreleased (sprite log empty) when its style is in an inline `<style>`.
3. Gradient: a 600x60 gradient bar is released (its colors present); a gradient button that gets a photo on `:hover` is hidden while hovered, with the indicator log empty.
4. Pseudo-elements: a large `::before` photo over a card is hidden, a 12 px `::after` sprite is released.
5. Class change after load: adding a class that gives a 400x300 element a photo hides it with the indicator log empty; removing it again clears the icon.
6. Inline style: an element given `style="background-image: url(…)"` after load is hidden with the icon.
7. img with a background: a 200x150 img with a red page background and a blue source shows no red; a 24 px released img shows its page background.
8. Shadow roots: a background photo in an open and in a closed root, and on `::before` in a root, is hidden; a sprite in a root is released.
9. Late stylesheet: a `<link>` added after load gives a sprite and a hero their backgrounds; the hero is hidden throughout and the sprite ends released.
10. Settings: global off shows backgrounds; on hides them again; `iconMaxPx` 16 hides a 24 px sprite and 48 releases it; iconExemption off draws the icon on the sprite.
11. Growth: a released 32 px background element grown to 200 px is hidden in the same frame (indicator log empty), and released again when shrunk.

Task 2's and task 7's scenarios must pass unchanged.

## Unit tests

- `backgroundKind`: `none`; each gradient function and its `repeating-` and `-webkit-` forms; `url()`; `image-set()`; several layers mixing gradients and `url()`; commas inside a gradient's arguments; quoted URLs containing commas and parentheses.
- `pseudoSize`: px values with padding and border; `auto`; zoom.
- `bgTokens`: each kind in each mode (pending, off, on with and without a limit), sizes at the limit and one past it, 0, inline boxes, html and body.

## Verification

Completion criteria and why this scope:

- Fast tests, `npm run typecheck`, `python3 tools/check_code.py`, `npm run build`, and all slow tests (tasks 2, 7 and this one).
- The scenarios above, because hiding depends on cascade order, computed style timing and rendering order, which only a real browser shows. Axes, each kept because behavior branches on it: background kind (none, gradient, image), part (element, ::before, ::after), size against the limit, how the background arrives (markup with inline style, class change, inline style, late stylesheet, hover), document or open or closed root, settings mode. Light and dark are not repeated: the icon is the same translucent drawing as task 2's.
- Performance, criteria fixed before measuring: tools/repro/perf-hide.mjs gains a `backgrounds` page: 1000 cards, each a 200x150 element with a url() background holding a 16 px sprite element, a link with a 12 px `::after` sprite, a 200x8 gradient bar and a paragraph, plus 20 1200x300 heroes with a `::before` photo, sharing three cached image URLs. Actions in one run, each five times: load; append 500 cards in one batch; toggle a class on body that changes the cards' background position; change `iconMaxPx`. The `images` and `shadow` pages are measured again, since every added element is now classified. Main's dist/ and this branch's, once each, same browser and order. Pass: longest task at most 100 ms or not longer than baseline, and no more tasks over 50 ms than baseline; the settings change passes with a longest task at most 100 ms.
- Rollback: going back to main shows background images again and nothing else; this task stores nothing and changes no stored format.
- Not checked here: real sites with hero banners and sprite icons, slow networks (the user's check in desktop Chrome).
- Expected checking time: about 120 minutes (slow tests 60, performance 30, reviews 30).

## Decisions to add

- D-030 | Background images of elements and their ::before/::after are hidden from document_start and shown only once classified as released (D-008)
- D-031 | A background part is released when every layer is a gradient, or when its border box times CSS zoom passes D-021's size test
- D-032 | A hidden background part above the limit shows the icon as a border-image fill over its background color, under its content; no icon on inline boxes, html or body
- D-033 | Task 3 hides non-gradient background-image layers only; border-image, list-style-image and pseudo-elements besides ::before/::after stay shown

## Files

- src/content/content.css: the background rule and the icon rule.
- src/content/classify.ts: `backgroundKind`, `pseudoSize`, `bgTokens`. Tests next to it.
- src/content/index.ts: background state, classification triggers, rescan queue, listeners.
- tests/browser/: indicator and pages, background.test.ts.
- tools/repro/perf-hide.mjs: the `backgrounds` page and the body-class action.
- docs/decisions.md, docs/roadmap.md (task 3 done).

## Commit order

Each commit passes the fast tests and machine checks, and from step 4 on the slow tests too.

1. This design doc.
2. Decision entries.
3. `backgroundKind`, `pseudoSize`, `bgTokens` and their unit tests.
4. content.css rules and the content script's classification, triggers and listeners.
5. Slow-test indicator, pages and scenarios.
6. perf-hide.mjs `backgrounds` page.
7. Fixes from the review, each with its test.
8. docs/roadmap.md: task 3 done.

## Open decisions

1. How hiding starts.
   - Recommendation: (a) hide first: every part's background is off from document_start and released after classification, with classification placed where it lands before the next paint (mutation microtask, ResizeObserver callback, animation-frame rescans, pointer and focus listeners), as above. D-008 stays as it is. Sprites and gradients go missing for a frame only when a stylesheet applies before the script can see it, or never come back until a later trigger in the cases under "Gaps".
   - (b) Scan, then hide: nothing is hidden until the script finds an image part, which then gets a hiding token. Sprites and gradients never go missing, but every background shows until it is found: at load when a stylesheet applies before its `load` event, on hover, on media query changes and on CSSOM changes, the photo paints. D-008 would need a new decision allowing that for backgrounds, and the static rule would change to hide only tokened parts.
   - (c) Hide first until the document finishes loading and its first full classification, then scan-then-hide for later changes: page loads never flash photos, sprites missing after load never happen, but every background that appears after load shows until found, as in (b), and D-008 would need the same new decision for changes after load.
   - Changes with the pick: the static rule in content.css, the "Gaps" section, D-008, D-030 and D-031, and the slow-test indicator for late backgrounds (with (b) or (c) it could only check the end state).
   - Rests on: probes (computed style stays readable under the hiding rule, hover style is readable in the listener, the load-event timing, the read costs); that input events are handled before their frame paints is an assumption.
2. What is covered.
   - Recommendation: `background-image` layers other than gradients (url(), image-set() and the rest) are hidden; gradient-only parts are released at any size; ::before and ::after are classified and released like elements; border-image, list-style-image and other pseudo-elements stay shown (D-033).
   - Other options: also hide gradients on parts above the limit (pages lose gradient buttons and bars, often their only background); hide ::before and ::after first but never release them (saves the 2 to 4 µs per element of pseudo-element reads, but sprite icons drawn in pseudo-elements disappear for good); leave pseudo-elements shown (no cost, but photos placed in ::before overlays show); also hide list-style-image (bullets are icons and their size cannot be measured, so they would stay hidden) or border-image (the icon would need another drawing method).
   - Changes with the pick: content.css selectors, `bgTokens`, the cost, scenarios 3 and 4, D-033.
   - Rests on: probes for costs; how often real sites put photos in each place is an assumption.
3. How the icon is drawn on a hidden background.
   - Recommendation: a border-image with `fill` (above): keeps the page's background color under the gray, keeps text and children above it, changes no size, and leaves `background-image` readable so a part can be reclassified while hidden.
   - Other options: replace the background with task 2's `background` shorthand (gray and icon as background layers), which removes the page's background color too (white text on a hero turns unreadable on light pages) and hides what the page wants to paint, so a hidden part could not be released when the page changes its background; or no icon, only removing the photo, which leaves no sign that something was hidden.
   - Changes with the pick: the icon rule, the reclassification of hidden parts, D-032, the "Gaps" entries about the icon.
   - Rests on: probes (paint order, layout sizes, SVG sizing).
4. Which box the size rule measures for backgrounds.
   - Recommendation: the border box, the area the background paints in; so an element with small content and wide padding cannot release a large photo.
   - Other option: the content box, as for img (D-021): one rule for all kinds, notified of zoom changes, but an element with small content and large padding paints a large released photo, and an element of height 0 with padding (a common aspect-ratio hero) stays hidden either way.
   - Changes with the pick: the ResizeObserver box for background elements, `pseudoSize`, the zoom gap, D-031.
   - Rests on: probes for ResizeObserver boxes and zoom.
5. Decision entries D-030 to D-033 as written under "Decisions to add".
