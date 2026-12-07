# Hide first and release small icons (task 2)

Grade: Risky. It adds content_scripts and the "storage" permission to src/manifest.json, and builds the page-hiding path that AGENTS.md section 11 lists (the CSS injected at document_start and the small-icon release logic).

## Goal

On every page, img (inside picture too), input[type=image] and video (poster and frames) are hidden from document_start and drawn as a broken-image icon. Elements whose rendered box fits the small-icon limit are released; they are hidden again as soon as they grow past it. Once the settings arrive through the storage gate, a globally-off state or an exception site removes all hiding, and later changes reach open tabs at once.

## Platform facts

Sources: the archived source of the official extension docs (GitHub GoogleChrome/developer.chrome.com, frozen in November 2023; developer.chrome.com itself does not resolve from this container), the reference text in @types/chrome 0.3.10, and probes run in this container on Chromium 158.0.8127.88 with a throwaway unpacked extension and synthetic local pages.

| Fact | Status |
|---|---|
| CSS files in content_scripts are "injected ... before any DOM is constructed or displayed for the page"; document_start scripts run "after any files from css, but before any other DOM is constructed or any other script is run" | archived docs; probe: at the first page script in head, a new img already computes with the hiding rule, and the content script has already run |
| At document_start, document.documentElement exists and document.head does not | probe |
| Manifest content-script CSS has author origin: a page rule with `!important` and higher specificity, a page rule with `!important` in a cascade layer, and an inline `!important` style all beat an unlayered extension rule | probe |
| An extension rule with `!important` inside an `@layer` declared in the extension's CSS beats page `!important` rules, unlayered and layered, because its layer comes first and earlier layers win for important declarations; only inline `!important` still beats it | probe |
| `object-fit: none; object-position: -100000px -100000px` removes the pixels of img, img in picture, video poster, playing video frames and input[type=image], while the element keeps its layout size and its background paints | probe (screenshot pixel counts), also with the page setting `overflow: visible` on the img |
| The same rule does not hide object, embed, or `<image>` inside inline svg | probe |
| Document CSS, the content-script CSS included, does not reach img inside open or closed shadow roots | probe |
| A page with CSP `img-src 'self'` blocks a `data:` image used in the extension CSS; a web-accessible `chrome-extension://` file is not blocked; with `use_dynamic_url` the static CSS cannot name the file | probe |
| With all_frames, content scripts run in cross-origin frames; there, reading `top.location.href` or `parent.location.href` throws SecurityError; in a frame nested inside a cross-origin frame, `top` can be readable while `parent` is not | probe |
| With match_origin_as_fallback, the content script runs in about:srcdoc and script-created about:blank frames | archived docs; probe |
| `document.open()` and `write()` keep the injected stylesheet but replace the html element | probe |
| ResizeObserver gives an initial notification for every observed element, 0x0 and display:none included; a page ResizeObserver created after the extension's is called after it in the same rendering step and already sees its attribute changes in computed style | probe |
| Content scripts can read storage.local; the "storage" permission shows no install warning | probe; archived docs (permission warnings list) |
| content_scripts matches alone trigger the host warning "Read and change all your data on all websites" for `<all_urls>`; host_permissions are not needed for declared content scripts | archived docs (declare permissions, permission warnings); the exact wording in current Chrome is an assumption for the user's install check |
| storage.onChanged delivers one event per set() carrying all its keys, in write order | probe: 5 runs of 50 unawaited two-key writes from the service worker, all 250 events in order and each with both keys (weak evidence, so ordering stays an assumption) |
| One set() with several keys is applied atomically | assumption (task 1); no probe can show it |
| Branded Google Chrome no longer accepts `--load-extension`, so slow tests need a Chromium build | assumption |

## What is hidden

- img, including img inside picture, and input[type=image]: hidden unless released by the size rule.
- video: always hidden, poster and frames alike. Its controls stay visible and usable, and sound plays.
- Not hidden in this task: CSS background images (task 3), object and embed, CSS `content: url()`, canvas (D-009), inline svg and everything inside it, `<image>` included. Inline svg counts as complex svg as a whole (D-009): it is drawn vector art (icons, logos, charts, maps), and the hiding rule cannot remove the pixels of svg `<image>` and draw the icon in its place.
- Images inside shadow roots are not reached in this task (see "Gaps").

## Frames

The content script runs in all frames (`all_frames`, `match_origin_as_fallback`). A frame hides only if it can read the location of every ancestor up to the top, which holds when they are all same-origin with it; any other frame turns hiding off at once and never subscribes to settings (D-009, cross-origin iframe contents are never force-hidden). Frames that hide judge exception sites by the top document's URL, so a same-origin iframe, an about:srcdoc or an about:blank frame follows its page. Cross-origin frames show the broken-image icon only for the moment between document start and the script turning hiding off.

## Size rule

- An element is released when the global switch is on, `iconExemption` is on, and its content box, as ResizeObserver reports it (`contentRect`, CSS px), has width and height both greater than 0 and both at most `iconMaxPx`. Every other element stays hidden: a 0x0 element shows nothing, and it is classified again when it gets a size.
- The rendered size decides, not the image file's natural size: a small file stretched large stays hidden, and an icon served at 2x or 3x for sharp screens is released.
- Both sides count, so a thin banner (600x30 under the default 48) stays hidden. `iconMaxPx` keeps its stored meaning of one CSS px value; the schema does not change.
- Logos larger than the limit stay hidden. No rule besides element type and size exists (D-011).
- Known limit: transforms are not part of the layout size, so an icon scaled up with `transform: scale()` stays released.

## Hiding mechanism

One stylesheet, src/content/content.css, declared in the manifest at document_start:

```css
@layer imageveil {
  html:not([data-imageveil-off]) img:not([data-imageveil-shown]),
  html:not([data-imageveil-off]) input[type="image"]:not([data-imageveil-shown]),
  html:not([data-imageveil-off]) video {
    object-fit: none !important;
    object-position: -100000px -100000px !important;
    object-view-box: none !important;
    overflow: clip !important;
    transition-property: none !important;
    background: rgb(128 128 128 / 0.16) url("data:image/svg+xml,…") center / min(32px, 100%) min(32px, 100%) no-repeat !important;
  }
}
```

- The image pixels move out of the element's box and are clipped; the element keeps its layout size, its place in links and buttons, and its click target, and the icon paints as its background. The rule touches only paint properties, so hiding and releasing never change layout; this keeps ResizeObserver from looping and must hold for every later change to the rule.
- The rule lives in the cascade layer `imageveil`, the first layer of every page because the stylesheet is injected before any page style, so page `!important` rules, layered or not, cannot override it. Only an inline `style="… !important"` on the element itself can (see "Gaps").
- `transition-property: none` keeps a page transition such as `img { transition: all 1s }` from sliding a growing image out of the box over time instead of hiding it at once.
- The broken-image icon is an own drawing: a picture frame torn in two, a sun and hills, stroked in `#8c8c8c`, on a translucent neutral gray. Translucent gray reads as a light box on light pages and a dark box on dark pages, so it draws no attention on either. The icon is at most 32 px square and shrinks with boxes smaller than that, keeping its aspect ratio.
- The icon is a `data:` URL inside the CSS: no file is exposed to pages and src/manifest.json gets no web_accessible_resources. Pages whose CSP forbids `data:` images show the gray box without the icon; the image stays hidden.
- Released elements carry `data-imageveil-shown`; the html element carries `data-imageveil-off` while hiding is off. The script sets both; the static stylesheet does the rest, so if the script fails or has not run, everything stays hidden (D-008).

## Content script

src/content/index.ts, bundled as one classic script (content.js), runs at document_start:

1. Frame check (above). In a frame that must not hide, set the off attribute and stop.
2. Create the one MutationObserver and the one ResizeObserver at once, before any page script runs. They are never recreated: a page ResizeObserver created later runs after ours in the same rendering step, which the slow tests rely on.
3. Subscribe with `defaultStore().watch(listener)`. Until the first snapshot the mode is pending: everything stays hidden and nothing is released. If the first read fails, the gate delivers nothing until the next change, so the page stays hidden (D-008).
4. Each snapshot maps to a mode: `off` when `enabled` is false or `compileExceptions(snapshot.exceptions).matches(topUrl)`; otherwise `on` with a limit, or `on` with no limit when `iconExemption` is false. Snapshots from damaged or newer data come as defaults from the gate: hiding on, icons released at 48.
5. On every mode change: set or remove the off attribute; disconnect the ResizeObserver; remove every release marker; when the mode is `on` with a limit, find every img and input[type=image] in the document and observe them. Each observed element gets a fresh initial ResizeObserver notification before the next paint, which releases the small ones again, so small icons do not blink.
6. MutationObserver on the document (child list, subtree, and the two marker attributes):
   - Added img or input[type=image], and those inside added subtrees (one `querySelectorAll` per added root): observe them. A copied marker (from `cloneNode` or HTML text) is removed unless the element was released by us.
   - A marker attribute changed by the page is set back to our state: released elements keep the marker, hidden ones lose it. The off attribute is set back the same way, and a replaced html element (`document.open()`) gets it again.
   - All of this runs in the microtask after the page's change, before the next paint, and reads no layout.
7. ResizeObserver callback: for each entry, release or hide by the size rule and write the marker only when the state changes. It runs after layout and before paint, so a released element that grows past the limit is hidden again before a frame shows it large.
8. On `pageshow` with `persisted` (back/forward cache), unsubscribe and watch again so the page reads the current settings (whether change events reach a page while it sits in that cache is an assumption).

The content script only reads; it never writes storage (D-016). It sends no messages and holds no per-element state besides a WeakSet of released elements.

Cost on pages with thousands of images: the MutationObserver callback is batched per microtask by the browser and costs one `querySelectorAll` per added subtree; ResizeObserver is batched per frame by the browser; attribute writes happen only on state changes; no forced layout. A settings change rescans the document once. No extra batching (requestAnimationFrame, timers) is added: it would delay hiding past a paint.

## Manifest

```json
"permissions": ["storage"],
"content_scripts": [{
  "matches": ["<all_urls>"],
  "css": ["content.css"],
  "js": ["content.js"],
  "run_at": "document_start",
  "all_frames": true,
  "match_origin_as_fallback": true
}]
```

No host_permissions: declared content scripts do not need them, and the install warning comes from the content-script matches already. `<all_urls>` includes file:// pages, which Chrome runs only after the user allows file access for the extension.

## Gaps

- Images inside shadow roots stay visible. Reaching them needs a hook on shadow-root creation in the page's world (or `chrome.dom.openOrClosedShadowRoot` on every candidate host) and a stylesheet inside each root that the page's own adoptedStyleSheets assignments can drop; that is its own design and probe. It becomes a new roadmap task after task 2.
- An inline `!important` style on an img for object-position, object-fit, overflow or background beats the hiding rule.
- object, embed, svg `<image>` and CSS `content: url()` images stay visible.
- On pages whose CSP forbids `data:` images, the hidden box has no icon.
- Exception sites and the globally-off state show the icon for the moment before the settings arrive.

## Slow tests

The browser test tool is Playwright (`playwright`, exact-pinned 1.63.0, a dev dependency), driven from Vitest with a separate config, so one runner and one assertion style serve fast and slow tests.

- tests/browser/: a Node http server serving synthetic pages and red SVG images from memory on 127.0.0.1 (localhost and 127.0.0.1 act as two sites), helpers, and the scenarios. No external site is contacted.
- vitest.slow.config.ts: includes tests/browser/**/*.test.ts, runs files one after another, scenario time limit 30 seconds (set from the slowest measured scenario with margin before the PR).
- `npm run test:slow` builds dist/ and runs all slow tests.
- Startup: one Chromium per test file with `launchPersistentContext('')` (a fresh temporary profile), `channel: 'chromium'`, `headless: true`, `--disable-extensions-except` and `--load-extension` pointing to dist/. The browser path comes from Playwright's own install (`npx playwright install chromium`); `IMAGE_VEIL_CHROMIUM` overrides it.
- Reset between scenarios: close the scenario's pages, then `chrome.storage.local.clear()` in the extension's service worker. A persistent context cannot open new contexts, so this replaces the browser-scripts guide's per-run context. The first scenario confirms that the reset leaves storage empty. Pages are served with `cache-control: no-store`.
- Settings are written from the service worker with `chrome.storage.local.set`, using the stored format built by `toStored` from src/storage/schema.ts; the extension has no page yet, and content scripts cannot write.
- Pixel checks: screenshots are decoded in a blank page canvas and red pixels are counted inside element boxes; no image library is added.

Deterministic indicators for "a large image is never shown, not even for a frame":

- At the first script in the head of a test page, a new img already computes with the hiding rule and no release has happened.
- The test page creates its own ResizeObserver; every callback, which runs after ours and before paint, records any observed element whose content box exceeds the limit and is not hidden in computed style, or carries the release marker. The log must stay empty through loading, growth, setting changes and marker tampering.

Scenarios:

1. Hidden kinds: img, img in picture, input[type=image], video poster, playing video frames (from a canvas stream) and an img added after load are hidden: computed style hidden and no red pixels, on a light and a dark page.
2. Size rule: 48x48 released, 49x48 and 48x49 hidden, 600x30 hidden, 0x0 hidden; with the indicator log empty.
3. Growth and shrinking: a released 32 px img grown to 200 px is hidden in the same frame; shrunk back, released again; also on a page with `transition: all 1s` and with hostile `!important` rules (unlayered, layered).
4. Global off shows every image (red pixels present, no off-state icon); on again hides them.
5. Exception site: top page on an excepted host shows its images and those of its srcdoc and same-origin frames; a cross-origin frame inside a page that is not excepted shows its images; a same-origin frame there is hidden.
6. Live settings in an open tab: `iconExemption` off hides icons; `iconMaxPx` 48 → 16 hides a 24 px icon, → 64 releases a 60 px image.
7. Damaged stored value: defaults apply (hidden, icons released).
8. Pending: before any snapshot can arrive (first head script) icons are hidden; marker tampering by the page is undone; `document.open()` keeps hiding and the off state.

Read failure cannot be produced in a real browser without test hooks in the app, so "nothing delivered stays hidden" is covered by the gate's unit test (task 1) and by the pending mode unit test here.

## Unit tests

- `classify`: 0, limit − 1, limit, limit + 1 on each side, fractional sizes, exemption off, null limit.
- `modeFor`: no snapshot → pending; enabled false → off; exception site → off; iconExemption false → on without limit; otherwise on with iconMaxPx; damaged and newer snapshots behave as defaults.
- `frameHides`: top frame; same-origin ancestors; a cross-origin parent; readable top behind an unreadable parent; all built from fake window objects whose location getter throws.

## Verification

Completion criteria and why this scope:

- Fast tests, `npm run typecheck`, `python3 tools/check_code.py`, `npm run build`.
- The slow scenarios above: they are the only place the hiding path can be checked, since it depends on CSS cascade and rendering order; each axis is there because behavior branches on it: element kind, size against the limit, settings mode, frame origin, light and dark (the translucent icon box is the only theme-dependent part).
- Screens: screenshots of the light and dark synthetic pages, looked at once.
- Performance, criteria fixed before measuring: a synthetic page with 3000 img (1000 at 24 px, 2000 at 200x150) and 20 videos. Actions in one run, each five times: load the page; append 1000 img in one batch; and, new version only, change iconMaxPx from the service worker. Measure the baseline (main's dist/, no content script) and this branch once each with the same browser and order, longtask and long-animation-frame observers injected by the script (tools/repro/perf-hide.mjs). Pass: longest task at most 100 ms or not longer than baseline, and no more tasks over 50 ms than baseline; the settings change passes with a longest task at most 100 ms.
- Rollback: main has no content script, so going back removes all hiding; this task writes no storage.
- Not checked here: real sites, slow networks, the install warning text and the icon's look on a real display (user's check in desktop Chrome).
- Expected checking time: about 90 minutes (slow tests 45, performance 30, review 15).

## Baseline values this task fills

- verification-scope guide: default width and theme for screen checks 1280x800 light; pixel comparison tool: Playwright screenshots decoded in a page canvas (tests/browser helper); slow-test scenario limit 30 seconds; fix cap 3 attempts, 20 runs and 40 minutes in total.
- browser-scripts guide: tool Playwright (`playwright` package) under Vitest; browser path `IMAGE_VEIL_CHROMIUM`, default Playwright's own Chromium (`npx playwright install chromium`; in a cloud container with preinstalled browsers, `PLAYWRIGHT_BROWSERS_PATH`); dialog search `rg -n "alert\(|confirm\(|prompt\(|showModal\(|<dialog" src` (none today).
- AGENTS.md section 10: the two slow-test lines; section 11: the content-script path becomes src/content/. Korean translations in the same commits.

## Files

- src/content/content.css: the hiding rule and the icon.
- src/content/classify.ts: `classify`, `modeFor`, `frameHides`. Pure. Tests next to it.
- src/content/index.ts: observers, markers, settings subscription.
- src/manifest.json, tools/build.mjs (content entry, CSS copy).
- tests/browser/, vitest.slow.config.ts, package.json (`test:slow`, `playwright`), package-lock.json.
- tools/repro/perf-hide.mjs.
- AGENTS.md, docs/guides/verification-scope.md, docs/guides/browser-scripts.md and their docs/ko/ translations; docs/decisions.md; docs/roadmap.md (task 2 done, the shadow-root task row, the References row pointing here).

## Commit order

Each commit passes the fast tests and machine checks.

1. This design doc.
2. Decision entries and the roadmap row for the shadow-root task.
3. src/content/classify.ts and its tests.
4. content.css, index.ts, manifest and build: hiding goes live.
5. Playwright dependency, slow-test config, server, helpers and scenarios; AGENTS.md section 10 and 11 lines and the guides' baseline values, with translations.
6. tools/repro/perf-hide.mjs.
7. docs/roadmap.md: task 2 done, the References row.

## Open decisions

Each item: recommendation; other options; what changes with the pick; whether the recommendation rests on verified facts or assumptions.

1. Frame scope. Recommended: all frames; hide only where the frame and all its ancestors are same-origin with it; exceptions judged by the top URL. Other: top document only (same-origin iframes, srcdoc and about:blank frames show their images; no frame logic). Changes: the manifest's all_frames and match_origin_as_fallback, the `frameHides` rule and tests, scenario 5. Facts: the frame behavior was probed.
2. Elements hidden. Recommended: img (picture included), input[type=image], video; inline svg treated as complex as a whole and never hidden; object, embed, svg `<image>` and CSS `content: url()` left visible. Other: also hide object, embed and svg `<image>` with `visibility: hidden` (a blank area with no icon, and object/embed may hold documents or plugins, not only images). Changes: the CSS selectors, scenario 1, the Gaps list. Facts: probed which elements the rule hides; how often the left-out kinds carry photos is an assumption.
3. Shadow roots. Recommended: not in this task; add a roadmap task "Hide media inside shadow roots" (Risky, after task 2). Other: open roots only in this task (from the MutationObserver, with a stylesheet per root; closed roots and roots attached after insertion are missed); or leave it as an accepted gap with no task. Changes: roadmap rows, a decision entry, this task's size. Facts: document CSS does not reach shadow roots (probed); how common shadow-root photos are on the sites you visit is an assumption.
4. Browser test tool. Recommended: Playwright (`playwright` 1.63.0, exact-pinned dev dependency) driven by Vitest. Other: `@playwright/test` as a second runner (its own timeouts and reports, two runners to learn); or Node built-ins with a DevTools protocol helper (no dependency, but the helper, extension service worker attach and screenshots are written by hand, and a Chromium still has to be downloaded by hand). Changes: package.json and package-lock.json, the decision entry, the slow-test commands. Facts: Playwright with `channel: 'chromium'` loads the extension (task 1 and this task's probes); that branded Chrome refuses `--load-extension` is an assumption; on your PC, `npx playwright install chromium` downloads the browser once.
5. Icon drawing and colors. Recommended: own drawing of a torn picture frame with a sun and hills, `#8c8c8c` strokes on translucent gray `rgb(128 128 128 / 0.16)`, at most 32 px and shrinking with small boxes, no border; whether the broken-icon style follows the stored backgroundColor is left to task 4. Other: a shape close to Chrome's own broken-image icon; opaque `#eeeeee` (the stored backgroundColor default) background, which reads as a bright box on dark sites; a 1 px border (inset box-shadow). Changes: content.css only; easy to undo. Facts: rendered on light and dark synthetic pages; the look on your display is for you to check.
6. How the icon ships. Recommended: `data:` URL inside the CSS; no manifest change; strict-CSP pages show the gray box without the icon. Other: an SVG file exposed with web_accessible_resources: the icon shows under any CSP, but any page can detect the extension by loading that fixed URL, and it adds a section 11 risk field. Changes: manifest, build copy, CSS URL. Facts: both behaviors probed under `img-src 'self'`.
7. How img and video are hidden. Recommended: move the pixels out with object-fit/object-position and paint the icon as the background, in the first cascade layer with `!important`; layout size, clicks, links and video controls stay as they are. Other: `visibility: hidden` or `opacity: 0` (no icon, and opacity also blanks the background); overlay elements inserted into the page (changes the DOM and the page's layout and clicks); `content: url(icon)` (replaces the image and changes its intrinsic size, so layout shifts). Changes: content.css, scenario 1 and 3. Facts: probed, including the cascade fights; only inline `!important` wins over it.
8. Size basis. Recommended: rendered content box only. Other: natural size only (stretched small files are released, 2x icons hidden); both rendered and natural must be small (2x and 3x icons hidden). Changes: `classify` and its tests, observing image load events for natural size. Facts: ResizeObserver behavior probed; how icons are served on your sites is an assumption.
9. Width and height. Recommended: both at most iconMaxPx; no schema change. Other: area at most iconMaxPx² (a 200x10 banner is released); a stored area value (schema version 2 with migration). Changes: `classify`; for the stored option, the storage schema and a fixture. Facts: none needed; the choice is product behavior.
10. Logos larger than the limit. Recommended: stay hidden; only type and size decide (D-011). Other: an extra rule (for example, inside header or a link to "/"), which widens D-011 and needs its own decision. Changes: `classify` inputs and a new decision. Facts: none needed.
11. Video. Recommended: always hidden whatever its size. Other: same size rule as img (tiny videos used as animated icons would show). Changes: one selector and its scenario. Facts: none needed.
12. host_permissions. Recommended: none; content_scripts matches `<all_urls>` alone. Other: also `host_permissions: ["<all_urls>"]` (same warning, but grants host access the extension does not use). Changes: manifest only. Facts: archived docs say content-script matches trigger the warning and need no host permission; the exact current wording is for your install check.
13. Baseline values listed under "Baseline values this task fills": recommended as written there (fix cap 3 attempts, 20 runs, 40 minutes; slow-scenario limit 30 seconds, adjusted to the measured slowest scenario with margin). Other: any other caps. Changes: the guides' baseline lines only. Facts: the caps are judgment; the scenario limit is set from measurement.
