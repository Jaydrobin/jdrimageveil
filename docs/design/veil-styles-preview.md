# Hiding styles and Alt preview (task 4)

Grade: Risky. It changes the page-hiding path of the content scripts (src/content/) that AGENTS.md section 11 lists: the CSS injected at document_start gets the blur and solid-fill rules, and the content script gets the preview that reveals one element while a modifier key is held. src/storage/schema.ts gets a new solidColor default.

## Goal

Next to the broken-image icon of tasks 2, 7 and 3, hidden media can be drawn with a blur or a solid fill, chosen by `style`, with `blurPx` (1 to 100 CSS px, default 20, as task 1 stores it) and `solidColor` (default #808080). img (inside picture too), input[type=image], video and background parts look the same way under one style, in the document and inside shadow roots, and keep their size. Until the settings are read, everything is hidden with the broken-image icon; a style change in the settings reaches open tabs at once, and no media shows unhidden while one style turns into another (D-008).

While the chosen modifier key (`previewKey`, default Alt) is held, the one hidden element under the pointer is shown clearly; it is hidden again when the key is released, another key is pressed, the pointer leaves it, the window loses focus or the tab is hidden. A lost keyup never leaves it shown.

## Platform facts

Sources: probes run in this container on Chromium 158.0.8127.88 (Chrome for Testing) with synthetic local pages; the facts of tasks 2, 7 and 3 (docs/design/hide-first.md, shadow-roots.md, background-images.md) still hold. Facts about Windows, macOS and desktop Chrome UI cannot be probed here and are marked as assumptions.

| Fact | Status |
|---|---|
| `filter: blur(20px)` on an img keeps its layout box (200x150 before and after) and its hit-test area; `clip-path: inset(0)` keeps the blur inside the border box, so no pixel outside the box changes | probe (bounding box, elementFromPoint, pixels just outside the box) |
| `clip-path: border-box` clips a blurred box to its border box with its border-radius; `inset(0)` leaves the rounded corners filled with blur | probe (pixel at a rounded corner) |
| The same filter on an element blurs its background image, its text and its children; Chromium has no CSS `filter()` image function and no `element()`, so a background image cannot be blurred apart from the element's content | probe (`CSS.supports` false for both) |
| A filter makes the element a stacking context and the containing block of its absolutely and fixed positioned descendants, its ::before and ::after included | CSS Filter Effects spec; not probed |
| A filter on a video with `controls` blurs the controls too | probe (the control strip's pixels change) |
| `border-image: linear-gradient(c, c) 0 fill / 0 / 0 stretch` fills the box with the color c | probe (pixel equals c) |
| A custom property set in the html element's inline style is inherited by elements inside open and closed shadow roots | probe |
| `:host-context(html[attr="value"])` inside a root's adopted sheet follows an attribute value on the document's html element in both directions | probe |
| From a listener on the document, an event inside a closed root has the host as target and a composedPath that starts at the host; `ShadowRoot.elementsFromPoint` on that root returns the inner element first, `document.elementsFromPoint` returns the host | probe |
| Holding Alt: keydown with key `Alt`, then mousemove with `altKey` true, keyup with `altKey` false | probe (Linux, headless) |
| Moving focus into an iframe fires `blur` on the parent window; the parent's `document.activeElement` is the iframe and `document.hasFocus()` stays true | probe |
| Headless Chromium never makes a tab hidden: another tab in front, a new tab and a minimized window all leave `visibilityState` visible with no `visibilitychange` | probe |
| Contrast with the page: #9e9e9e is 2.68:1 on white and 6.99:1 on #121212; #808080 3.95:1 and 4.74:1; #eeeeee 1.16:1 and 16.15:1 | WCAG relative luminance, computed |
| Windows: releasing Alt pressed alone moves keyboard focus to Chrome's toolbar (app menu), which fires `blur` on the page and sends the next Alt press to the toolbar; Alt+Tab delivers the Alt keydown to the page and shows live window previews while Alt is held | assumption (user check) |
| Alt+click on a link downloads its target in Chrome on Windows and Linux, Option+click on macOS; macOS reports Option as `altKey`; on many Korean keyboards the right Alt position is the Hangul key, not Alt | assumption (user check) |
| Page shortcuts on the modifier (accesskey is Alt+letter on Windows and Linux, Ctrl+Option+letter on macOS; Ctrl+C, Shift while typing) deliver the modifier's keydown first, then the letter's | assumption from the UI Events order; not probed |

## Styles

`style` picks one look for every hidden element; `brokenIcon` is the look of tasks 2, 7 and 3, unchanged to the pixel.

| | img, input[type=image], video | Background part with no content of its own | Other background part |
|---|---|---|---|
| brokenIcon | pixels moved out (D-022), icon on translucent gray | border-image icon (D-032) | border-image icon |
| blur | page's own object-fit and object-position, `filter: blur(blurPx)`, clipped to the rounded border box | `filter: blur(blurPx)` on the part, clipped the same way | border-image icon |
| solid | pixels moved out, filled with solidColor | border-image fill of solidColor | border-image fill of solidColor |

- Blur shows the pixels, so it cannot move them out; it blurs the element instead. The box, the hit-test area and the layout stay as they are (probe). Clipping to the border box keeps the blur from spilling over neighbors; it also cuts the page's box-shadow and outline while hidden.
- Blur on video blurs its controls, which stay where they are and stay clickable; video follows the style like the other kinds so the three kinds look the same.
- A background image cannot be blurred apart from the element's text and children (no `filter()` in Chromium), and a filter on an element with descendants moves its absolutely positioned descendants and blurs its text. So only parts with no content of their own are blurred: an element with no element children, no text other than white space, no ::before or ::after box and no shadow root, that is not one of the elements that draw content outside their child nodes (form controls, canvas, embedded documents and media, meter, progress); a ::before or ::after whose `content` is the empty string. Thumbnails drawn as empty `div`s and photo overlays drawn as `::before { content: "" }` are of that kind. Other hidden parts above the limit show the broken-image icon, which keeps the page's background color under their text; a solid fill would cover it, and blurring the whole element would blur the text and move its positioned descendants.
- Parts that get no icon today (inline boxes, html, body) stay hidden with no drawing in every style.
- Solid draws the box in one opaque color over the hidden pixels; on background parts it covers the page's background color as well, like the icon covers it with translucent gray.
- The icon box keeps its translucent gray, which reads light on light pages and dark on dark pages. `backgroundColor` stays stored but no style of the first release uses it: as an opaque box color it would make a light box on dark pages (16:1 against #121212 for the stored #eeeeee) and cover the dark fallback color under white hero text.
- The solid default is #808080, the gray of the icon box: 3.95:1 against white and 4.74:1 against #121212, where #9e9e9e is 2.68:1 and 6.99:1, so it stands out about as much on light and dark pages. Only the default changes; nothing writes settings before task 5, so no stored data holds the old one, and stored values keep the color they hold.

## Hiding mechanism

content.css stays the one stylesheet of the document (manifest) and of every root (adopted). Everything stays in `@layer imageveil` with `!important`, each selector in its document form and its `:host-context` form.

- The html element carries `data-imageveil-style="blur"` or `"solid"`; with no attribute the style is the broken-image icon. Before the settings are read, and if the script fails, the attribute is absent, so the default look is the static one. In roots, `:host-context(html[data-imageveil-style="blur"])` follows it as the off attribute is followed (D-029).
- The values reach the rules as custom properties in the html element's inline style, set with `important` so no page rule overrides them: `--imageveil-blur` (for example `20px`) and `--imageveil-solid` (for example `#808080`). They are inherited into open and closed roots (probe). Both are on the html element from document_start under every style, holding the defaults until the settings are read: a changed inherited value restyles every element of the page, so a style change touches only the attribute. Every use has the default as fallback, `blur(var(--imageveil-blur, 20px))`, so a missing value still blurs; a fast test checks that the fallbacks equal `DEFAULT_SETTINGS`.
- img, input[type=image] and video: the rule of task 2 applies under `html:not([data-imageveil-style="blur"])`, and the blur rule under `html[data-imageveil-style="blur"]`. The two conditions are complementary, so every hidden element matches exactly one of them whatever the attribute holds. The solid rule only replaces the background of task 2's rule under `[data-imageveil-style="solid"]`.

```css
@layer imageveil {
  /* task 2's rule, now under :not([data-imageveil-style="blur"]) and :not([data-imageveil-preview]) */
  html:not([data-imageveil-off], [data-imageveil-style="blur"]) img:not([data-imageveil-shown], [data-imageveil-preview]), … {
    object-fit: none !important; object-position: -100000px -100000px !important; overflow: clip !important;
    transition-property: none !important; background: rgb(128 128 128 / 0.16) url("data:…") … !important;
  }
  html[data-imageveil-style="solid"]:not([data-imageveil-off]) img:not([data-imageveil-shown], [data-imageveil-preview]), … {
    background: var(--imageveil-solid, #808080) !important;
  }
  html[data-imageveil-style="blur"]:not([data-imageveil-off]) img:not([data-imageveil-shown], [data-imageveil-preview]), … {
    filter: blur(var(--imageveil-blur, 20px)) !important; clip-path: border-box !important;
    transition-property: none !important;
  }
}
```

- Background parts: the classification of task 3 writes `blur-self`, `blur-before` or `blur-after` in place of `icon-` for a part with no content of its own while the style is blur. The hiding rule (`background-size: 0 0`) leaves out parts carrying a `blur-` token, and the blur rule applies to exactly those parts: both rules hang on the same token, so a part either has its layers stopped or is blurred, never neither. Under solid, the `icon-` rule's border-image becomes `linear-gradient(var(--imageveil-solid, #808080), var(--imageveil-solid, #808080)) 0 fill / 0 / 0 stretch`.
- Every rule adds only paint properties (`filter`, `clip-path`, `background`, `border-image`, `transition-property`), so hiding, releasing, changing style and previewing never change a size and ResizeObserver cannot loop. A filter also makes a containing block for positioned descendants; img, input[type=image] and video have none, and a blurred background part has none by its definition.
- Changing style: the content script sets the attribute on the html element, and a custom property whose value changed, and rewrites the tokens of every classified background element from what it last read, in one synchronous run. The page sees one style recalculation with the end state; there is no frame in which a rule of neither style applies.
- The custom properties live in the page's DOM. The MutationObserver, which already watches all attributes, sets them back in the next microtask when the page changes `data-imageveil-style` or rewrites the html element's style attribute, like the off attribute; `document.open()` gets them again with the off attribute. A change to an inline style rescans the element's subtree only when the style holds a custom property, since only those inherit; the two values on html do not count, as no page rule reads them.
- A part's content can come after it is blurred. Children added or removed, an attribute change on the element (a class giving it a ::before box) and a shadow root attached to it each have the element classified again before the next paint: the first two at the end of the MutationObserver callback, the root when the content script registers it, inside the page's `attachShadow` call.

## Preview

A third attribute, `data-imageveil-preview`, marks the one element being previewed with the empty value. Every hiding selector of the three styles, for the element and its ::before and ::after, leaves out that value, so it shows as the page draws it. A rule gives any element carrying the attribute, and its ::before and ::after, `transition-property: none !important`, so it is shown and hidden again without a page transition sliding or fading it: the page's own transition would otherwise run on the way out of hiding, and on the way back for parts that get no icon or blur token (inline boxes, parts not yet measured), whose only hiding rule sets `background-size` and leaves transitions to the page. When a preview ends the attribute stays with the value `end` through the next animation frame and the frame after it: the hiding rules apply again while transitions are still off, so none starts; then it is removed, which starts none either, since a transition starts only when the transitioned property changes.

What is previewed: the topmost hidden element under the pointer, as `elementsFromPoint` orders them, skipping elements that show nothing hidden: an img or input[type=image] that is not released, a video, or an element with a background part of kind image that is not released. The element counts with its ::before and ::after. html and body are never previewed, since their backgrounds lie behind the whole page. When an element in the list hosts a registered shadow root, that root's own `elementsFromPoint` is searched first, which reaches into closed roots (the document only sees their host).

When:

- Start: a trusted `mousemove` whose modifier flag (`altKey`, `ctrlKey` or `shiftKey` by `previewKey`) is set, in a frame that receives the keyboard: `document.hasFocus()` and the active element, followed into registered roots, is not an iframe, frame, object or embed. Keydown alone starts nothing, so a shortcut or Alt+Tab with the pointer resting on an image shows nothing. Untrusted events (from page scripts) never start a preview.
- Follow: each further `mousemove` with the flag set picks again; while a preview is shown, an animation-frame callback picks again at the last pointer position every frame, so scrolling, a carousel or a removed element moves or ends the preview before the frame paints.
- End, by any of: keyup of the modifier; a mousemove or keyup without the flag; keydown of any other key (a shortcut); the pointer leaving the window (`mouseout` with no related target); window `blur`; `visibilitychange`; the mode leaving on; the setting changing. Ending events are taken trusted or not: ending is always safe.
- Focus alone never starts a preview: a link focused when Alt+Tab is pressed would show its image.
- Lost keyup: keyboard events go to the frame that has focus, so a preview starts only in that frame; when focus moves elsewhere, inside the page into a frame or out of the browser, the window gets `blur` (probe for an iframe) and the preview ends.

The attribute is the content script's alone, like the release marker: a page change to it is set back in the MutationObserver callback, and a copy carried in by `cloneNode` or HTML text is removed, on an added element (one `querySelector` per added element that has children, folded into the stylesheet check task 3 already runs there) and in a shadow root when the content script registers it, since no mutation reports what a declarative or cloned root already holds.

Listeners: capture-phase, passive, on window (`mousemove`, `keydown`, `keyup`) and document (`mouseout`, `visibilitychange`), and on window `blur` in the target phase only, since in the capture phase the blur of every focused element in the page would pass too; added at start in frames that hide. Without the key held, a mousemove costs one property read.

## Content script

src/content/index.ts keeps the structure of tasks 2, 7 and 3. Changes:

- Settings map to a view of mode, style (with blurPx and solidColor) and previewKey. `setMode` is unchanged; a new `setStyle` writes the html attribute and any changed custom property and rewrites background tokens; previewKey is held for the handlers. All three are applied in the watch callback, in one run.
- `syncRoot` also keeps the style attribute and custom properties in place.
- `classifyBg` records whether each part has content of its own; `bgTokens` takes the style; an element is classified again before paint when it may have got content (above).
- The preview handlers, the frame callback while previewing, the attribute guard in the MutationObserver.

src/content/classify.ts gets the pure parts with unit tests: `styleFor(settings)`, `bgTokens(parts, mode, style)`, `pickPreview(candidates, descend, isHidden)`, `isBare(localName, childNodes)`, `hasCustomProperty(names, except)`, `modifierHeld(event, key)`. Whether an element is hidden (`previewable`: not html or body, not released, an unreleased image part) reads the content script's state and is checked by the preview scenarios.

No manifest change, no main-world change, no new permission or resource.

## What the page can see

- `data-imageveil-style` and the two custom properties in the html element's style attribute (`style.cssText`, `getComputedStyle(...).getPropertyValue`).
- `data-imageveil-preview` on the previewed element while the key is held, and with the value `end` for two frames after, and `blur-` tokens in `data-imageveil-bg`.
- The listeners are passive and call no `preventDefault`; the page receives every key and pointer event as before.

## Gaps

- Background parts with content of their own are not blurred under blur; they show the icon. A part whose content changes only through a text node's data (no child list change) keeps its last classification until it is classified again: text added that way to a blurred part is blurred with it.
- A blurred or previewed image's page `clip-path` and `filter` are replaced while hidden; a blurred element is a stacking context, so a later sibling that overlaps it without positioning paints below it.
- Inline `!important` `filter` or `clip-path` on an element beats the blur rule, as inline `!important` beats every rule here (tasks 2, 3); under blur that shows the image unblurred, under the other styles it does nothing.
- A page that defines `--imageveil-blur` or `--imageveil-solid` on an element, or registers them with `@property` as non-inherited, changes the value below that element; the fallbacks keep a value present.
- Preview reaches only elements that hit testing returns: media with `pointer-events: none` is not previewed (the element above or around it is, if it is hidden media).
- Preview works only in the frame that has keyboard focus: an image in a same-origin iframe needs a click into the frame first, and with focus in an iframe the parent's images need a click outside it.
- A page that moves content in its own animation-frame callbacks, after the extension's, keeps the previous element previewed for that frame.
- A video previewed during playback shows its frames only while the key is held; blur on video blurs its controls.
- The gaps of tasks 2, 7 and 3 apply.

## Slow tests

New files tests/browser/styles.test.ts and tests/browser/preview.test.ts, on the synthetic pages `styles` and `preview`; tasks 2, 7 and 3 scenarios run unchanged. The test pages' indicator (tests/browser/pages.ts) learns the styles: a hidden img or video computes either with the pixels moved out or with a blur at least the chosen radius and `clip-path: border-box`; a hidden background part either with `background-size: 0px 0px` or a blur. While a scenario turns on sweeping, a page MutationObserver on the html element and a page animation-frame loop check every marked element against it, so a style change is checked in the microtask after the extension's write and in every frame after it. The previewed element is left out of these checks; the preview scenarios check it themselves.

Styles:

1. Each style × img, input[type=image], video (poster), background part (bare `div`, `::before` with empty content, element with text): hidden by the computed checks; no red pixels except under blur, where red shows inside the blurred boxes and none within 12 px around them; every layout box equal to the same page's with hiding off.
2. With blur stored, the first page script sees no style attribute and the icon (the stored settings arrive in a later task than the parser's first one); once read, blur applies.
3. A change of style, blurPx and solidColor from the service worker reaches an open tab; the indicator logs no element shown during icon → blur → solid → icon.
4. Shadow roots: img and a background part in an open and a closed root take each style.
5. The page removing the style attribute, rewriting the html style attribute or overwriting a value has it set back before the next frame, keeping the page's own declarations.
6. A blurred bare element given a text child computes unblurred with the icon in the page's MutationObserver callback that follows the change; emptied again, it is blurred again; given a class that adds a ::before box, it computes unblurred with the icon in the callback that follows.
7. Under blur, an element hosting an open or a closed root, a search input, a textarea, a canvas and an iframe, each with a large background, get the icon; a blurred bare element computes unblurred with the icon as soon as `attachShadow` returns.

Preview (keys by Playwright's keyboard, pointer by its mouse):

8. Alt held and the pointer moved over an image: that image only is shown (red pixels inside it, none in the neighbor); key released: hidden in the next frame.
9. Pointer moved to the neighbor: the first is hidden, the neighbor shown; moved to empty space, where html and body carry background images: nothing shown.
10. Window blur by focusing an iframe, after which moves do not start a preview until focus returns; a dispatched `visibilitychange` (a headless tab never becomes hidden); a pointer move reported without the key, as after a keyup that went elsewhere: hidden.
11. Keydown of the key with the pointer resting on an image shows nothing; a mousemove event dispatched by the page with `altKey: true` shows nothing.
12. Another key pressed while previewing ends it.
13. Overlaps: an image inside a link, an image over a background photo, a transparent overlay above an image: the image is previewed; the photo's element where no image covers it; a released icon above a hero: the hero; a video.
14. Shadow roots: an image in an open and a closed root is previewed alone.
15. Under blur, the previewed image computes unblurred with its own object-position and no transition, its neighbor stays blurred; a previewed background photo paints at its own size without the icon.
16. ctrl and shift as previewKey; Alt then does nothing.
17. A page forging or cloning `data-imageveil-preview`, or bringing it in inside a declarative root, has it removed before the page's own MutationObserver sees it.
18. A dispatched `mouseout` with no related target ends the preview; a settings change from the service worker ends it.
19. An inline box with a background photo and a page transition on `background-size`, previewed and released: it computes `background-size: 0px 0px` in each of the next four frames.

## Unit tests

- `styleFor`: each style; values passed through.
- `bgTokens`: under blur, `blur-` for bare image parts above the limit and `icon-` for others; under solid and brokenIcon unchanged from task 3; pending and off unchanged.
- `isBare`: no children, white-space text, comments, an element child, non-white-space text; form controls, drawings and embedded documents.
- `hasCustomProperty`: only excepted names, another custom property, none.
- `pickPreview`: first hidden candidate; descends into a host's root first; none.
- `modifierHeld`: each key against each flag.
- content.css fallbacks equal `DEFAULT_SETTINGS.blurPx` and `solidColor`.

## Verification

Completion criteria and why this scope:

- Fast tests, `npm run typecheck`, `python3 tools/check_code.py`, `npm run build`, all slow tests (tasks 2, 7, 3 and this one).
- The scenarios above, since the result depends on cascade order, rendering order and input events, which only a real browser shows. Axes, each kept because behavior branches on it: style (three rule sets), element kind (replaced element, background part with and without content), document or open or closed root (`:host-context` and root hit testing), settings timing (pending, read, changed), preview event (start, follow, each end), modifier key.
- Screens that change (blur and solid): screenshots of a light and a dark synthetic page with every kind, looked at once.
- Screens that must not change (brokenIcon, the default): a pixel comparison of the same synthetic pages (light and dark; img, picture, input[type=image], video poster, released icon, background hero, sprite, gradient, ::before photo, media in open and closed roots; global off) between main's dist/ and this branch's, expected to differ in 0 pixels. The comparison is added beside the color count: tools/repro/compare-screens.mjs takes two unpacked builds, shoots each page with each build (one browser per build, since the extension path is fixed at startup) and compares the two PNGs decoded in a page canvas, reporting the count and bounding box of differing pixels. The verification-scope guide's "Pixel comparison tool" value is updated, with its translation.
- Performance: tools/repro/perf-hide.mjs gains actions on the `images` and `backgrounds` pages: a pointer sweep across the page in 60 steps without a key, the same sweep with Alt held, and a style change brokenIcon → blur → solid → brokenIcon from the service worker. Main's dist/ and this branch's, once each, same browser and order, each action five times. Pass: longest task at most 100 ms or not longer than baseline, no more tasks over 50 ms than baseline; the style change, which main lacks, passes with a longest task not longer than main's longest change of a setting across a whole page, the iconMaxPx change on the `backgrounds` page. For the sweeps the 95th percentile and the longest animation-frame interval are recorded.
- Result: every action met the criteria. Load, append, class toggle and iconMaxPx change took no longer than main and had no more tasks over 50 ms; the sweeps had no long task and a 95th-percentile and longest frame interval of 17 ms. The style change's longest task was 94 ms on `images` and 116 ms on `backgrounds`, against 119 ms for main's iconMaxPx change on `backgrounds`. Measured step by step, the time falls on the change to blur on both pages, including `images`, where no token is rewritten: it is the filter drawing of every hidden element, which grows with the page. The numbers are in the PR.
- Rollback: going back to main restores the icon style everywhere and removes preview; nothing new is stored, and a solidColor written meanwhile is a valid color for main.
- Not checked here: the look of the three styles on real sites and how much blur lets through; the Alt key on Windows and macOS desktop Chrome (menu focus after release, Alt+Tab, Option); tab switching and minimizing (headless never hides a tab).
- Expected checking time: about 150 minutes (slow tests 60, pixel comparison 20, performance 30, reviews 40).

## Decisions

Recorded in docs/decisions.md:

- D-034 | Styles live in content.css picked by data-imageveil-style on html (none is the icon); values are !important custom properties on html
- D-035 | Blur: border-box-clipped filter on img, input[type=image], video and on background parts without own content; others get the icon
- D-036 | Solid: pixels moved out as for the icon, then solidColor (default #808080): background on replaced elements, border-image on parts
- D-037 | The icon box stays translucent gray; no first-release style uses backgroundColor; blurPx range and previewKey choices are unchanged
- D-038 | Preview shows the topmost hidden element at the pointer (video, backgrounds too, not html/body) on a trusted move with the key held
- D-039 | Preview ends on every way out of key, pointer, focus, visibility or settings listed in the design; starts only in the keyboard frame

## Files

- src/content/content.css: style rules, preview exclusions and the preview transition rule.
- src/content/classify.ts and classify.test.ts: the pure functions above.
- src/content/index.ts: style application, bare parts, preview.
- src/storage/schema.ts and its test: the solidColor default.
- tests/browser/: indicator, pages, harness helpers, styles.test.ts.
- tools/repro/compare-screens.mjs (new), tools/repro/perf-hide.mjs.
- docs/guides/verification-scope.md and docs/ko/guides/verification-scope.ko.md ("Pixel comparison tool").
- docs/decisions.md; docs/roadmap.md (the first-release line names blur strength and solid color; task 4 done).

## Commit order

Each commit passes the fast tests and machine checks, and from step 4 on the slow tests too.

1. This design doc.
2. Decision entries and the roadmap's first-release line.
3. Pure functions and their unit tests, and the solid default.
4. Styles: content.css rules, style attribute and custom properties, bare parts and `blur-` tokens, the indicator and style scenarios.
5. Preview: CSS exclusions, handlers, attribute guard, preview scenarios.
6. compare-screens.mjs, the pixel comparison result, the guide's baseline value with its translation.
7. perf-hide.mjs actions.
8. Fixes from the reviews, each with its test.
9. docs/roadmap.md: task 4 done.
