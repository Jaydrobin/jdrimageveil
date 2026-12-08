Format: `D-number | date (YYYY-MM-DD) | status (active or superseded by D-xxx) | one-line decision | link (PR; otherwise commit hash or grounding document path)`, at most 200 characters per line; only active entries bind.

D-001 | 2026-12-07 | active | Adopt the writing conventions in AGENTS.md and docs/guides/ | 8895a18a7c4b
D-002 | 2026-12-07 | active | UI language follows the browser UI language via chrome.i18n; no in-app language setting or stored language choice | 8895a18a7c4b
D-003 | 2026-12-07 | active | Settings and the exception list are stored in chrome.storage.local, not IndexedDB or window.localStorage | 8895a18a7c4b
D-004 | 2026-12-07 | active | Stack: Chrome extension on Manifest V3, written in TypeScript, extension pages in plain HTML/CSS (no UI framework) | PR #1
D-005 | 2026-12-07 | active | Build with esbuild, each entry its own classic (IIFE) script; Vite is not the build tool since it cannot build several IIFE inputs at once | PR #1
D-006 | 2026-12-07 | active | Unit tests on Vitest; npm with exact-pinned dev dependencies typescript, esbuild, @types/chrome, vitest; Node ^22.12, ^24 or >=26 | PR #1
D-007 | 2026-12-07 | active | The extension sends no network requests and loads no remote code; tools/check_code.py checks src/ | PR #1
D-008 | 2026-12-07 | active | Hide first: media is hidden from document_start and revealed only once classified as exempt; pending or failed classification stays hidden | PR #1
D-009 | 2026-12-07 | active | First release hides img/picture, CSS background images, and video with its poster; canvas, complex svg and cross-origin iframe contents are never force-hidden | PR #2
D-010 | 2026-12-07 | active | Hiding happens only when the page is displayed; image and video downloads are never blocked at the network level | PR #2
D-011 | 2026-12-07 | active | What to hide is decided only by element type and size rules; no content analysis and no models | PR #2
D-012 | 2026-12-07 | active | First release is installed unpacked on desktop Chrome by hand; no Chrome Web Store listing and no support for other browsers | PR #2
D-013 | 2026-12-07 | active | Settings move between PCs only through a JSON file the user exports and imports; no automatic sync, server or account | PR #2
D-014 | 2026-12-07 | active | docs/roadmap.md joins the second tier of authority in AGENTS.md principle 1; product goal, first-release scope and task order change only with user approval | PR #2
D-015 | 2026-12-07 | active | Key imageVeil in storage.local holds settings, exceptions, schemaVersion and revision; migrated on read, saved on next write | PR #3
D-016 | 2026-12-07 | active | Only src/storage/ touches chrome.storage; writes run under one Web Lock from extension contexts only; tools/check_code.py checks | PR #3
D-017 | 2026-12-07 | active | Exception entries: exact hosts or *.domain wildcards; one click adds the exact host; ports ignored; only http(s) pages match | PR #3
D-018 | 2026-12-07 | active | Damaged or newer-schema data runs on defaults, not overwritten on read; writes refused while the stored schema is newer | PR #3
D-019 | 2026-12-07 | active | Content script runs in all frames; a frame hides only if all its ancestors are same-origin with it; exception sites are judged by the top URL | PR #4
D-020 | 2026-12-07 | active | Task 2 hides img (picture too), input[type=image], video; inline svg is complex svg as a whole; object, embed, CSS content images stay shown | PR #4
D-021 | 2026-12-07 | active | Released only when the rendered content box is above 0 and at most iconMaxPx in both width and height; video is always hidden; no logo rule | PR #4
D-022 | 2026-12-07 | active | Hiding is one manifest stylesheet in the first cascade layer that moves pixels out with object-position and paints the icon as background | PR #4
D-023 | 2026-12-07 | active | The broken-image icon is a data: URL in the stylesheet; no web_accessible_resources, so strict-CSP pages show the box without the icon | PR #4
D-024 | 2026-12-07 | active | Content scripts match <all_urls> with no host_permissions; storage is the only API permission | PR #4
D-025 | 2026-12-07 | active | Slow tests: Playwright (playwright, exact-pinned dev dependency) under Vitest with a separate config, loading dist/ into Playwright's Chromium | PR #4
D-026 | 2026-12-07 | active | Media inside shadow roots is hidden by roadmap task 7, not by task 2 | PR #4
D-027 | 2026-12-07 | active | Shadow roots: a MAIN-world script wraps attachShadow and the adoptedStyleSheets setter and tells the isolated script by DOM events; it holds no settings or data | PR #5
D-028 | 2026-12-07 | active | Declarative and nested roots are found by the content script's MutationObserver with chrome.dom.openOrClosedShadowRoot on elements that can host a root | PR #5
D-029 | 2026-12-07 | active | In shadow roots, hiding is one constructed sheet from content.css, first in adoptedStyleSheets; :host-context(html) follows the off attribute | PR #5
D-030 | 2026-12-07 | active | Background images of elements and their ::before/::after are hidden from document_start and shown only once classified as released (D-008) | PR #6
D-031 | 2026-12-07 | active | A background part is released when every layer is a gradient, or when its border box times CSS zoom passes D-021's size test | PR #6
D-032 | 2026-12-07 | active | A hidden background part above the limit shows the icon as a border-image fill over its background color, under its content; no icon on inline boxes, html or body | PR #6
D-033 | 2026-12-07 | active | Task 3 hides non-gradient background-image layers only; border-image, list-style-image and pseudo-elements besides ::before/::after stay shown | PR #6
D-034 | 2026-12-07 | active | Styles live in content.css picked by data-imageveil-style on html (none is the icon); values are !important custom properties on html | PR #7
D-035 | 2026-12-07 | active | Blur: border-box-clipped filter on img, input[type=image], video and on background parts without own content; others get the icon | PR #7
D-036 | 2026-12-07 | active | Solid: pixels moved out as for the icon, then solidColor (default #808080): background on replaced elements, border-image on parts | PR #7
D-037 | 2026-12-07 | active | The icon box stays translucent gray; no first-release style uses backgroundColor; blurPx range and previewKey choices are unchanged | PR #7
D-038 | 2026-12-07 | active | Preview shows the topmost hidden element at the pointer (video, backgrounds too, not html/body) on a trusted move with the key held | PR #7
D-039 | 2026-12-07 | active | Preview ends on every way out of key, pointer, focus, visibility or settings listed in the design; starts only in the keyboard frame | PR #7
D-040 | 2026-12-07 | active | UI text only from src/_locales lists: ko (reference, default_locale) and en; manifest name, description and command texts are __MSG_ keys | PR #8
D-041 | 2026-12-07 | active | The popup learns the current tab's address from the tab's top-frame content script; no activeTab or tabs permission (D-024 holds) | PR #8
D-042 | 2026-12-07 | active | Tab pause is a per-tab chrome.storage.session record written by the service worker; frames ask it at start (no content-script access) | PR #8
D-043 | 2026-12-07 | active | Tab pause ends when the tab's top document leaves the host, the tab closes or the browser restarts; same-host loads keep it | PR #8
D-044 | 2026-12-07 | active | Options apply on change; the blur slider and color picker write once on release | PR #8
D-045 | 2026-12-07 | active | backgroundColor gets no options control while no style uses it (D-037) | PR #8
D-046 | 2026-12-07 | active | Typed exceptions accept wildcards on public suffixes; no built-in suffix list | PR #8
D-047 | 2026-12-07 | active | Commands toggle-hiding Alt+Shift+H and toggle-tab-pause Alt+Shift+J (MacCtrl on macOS); the badge shows global off and a paused tab | PR #8
D-048 | 2026-12-07 | active | The popup removes only exact-host exceptions; a site excepted only by a wildcard shows the entry and links to the options page | PR #8
D-049 | 2026-12-07 | active | Icon: veiled frame in src/icons/icon.svg, rendered to committed 16/32/48/128 PNGs by tools/make-icons.mjs with Playwright's Chromium | PR #8
D-050 | 2026-12-08 | active | Backup file: JSON with format marker, formatVersion 1 (apart from schemaVersion), exportedAt, extensionVersion, all settings, exceptions | docs/design/backup-release.md
D-051 | 2026-12-08 | active | Import replaces all settings and exceptions after a preview of the changes and a confirmation, through replace with the preview's revision | docs/design/backup-release.md
D-052 | 2026-12-08 | active | Import refuses the whole file on newer formatVersion, missing or invalid setting or entry, >1000 entries or >1 MiB; unknown fields ignored | docs/design/backup-release.md
D-053 | 2026-12-08 | active | Export: image-veil-backup-YYYY-MM-DD.json via blob: link on options page, no downloads permission; refused for newer or unreadable data | docs/design/backup-release.md
D-054 | 2026-12-08 | active | First release is 0.1.0; colleagues get a zip of dist/; no manifest key, so the ID follows the folder and updates go into the same folder | docs/design/backup-release.md
D-055 | 2026-12-08 | active | README.md and docs/release-checklist.md are English originals with Korean translations in docs/ko/, checked by tools/check_translations.py | docs/design/backup-release.md
