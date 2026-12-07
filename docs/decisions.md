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
D-015 | 2026-12-07 | active | Key imageVeil in storage.local holds settings, exceptions, schemaVersion and revision; migrated on read, saved on next write | docs/design/settings-and-exceptions.md
D-016 | 2026-12-07 | active | Only src/storage/ touches chrome.storage; writes run under one Web Lock from extension contexts only; tools/check_code.py checks | docs/design/settings-and-exceptions.md
D-017 | 2026-12-07 | active | Exception entries: exact hosts or *.domain wildcards; one click adds the exact host; ports ignored; only http(s) pages match | docs/design/settings-and-exceptions.md
D-018 | 2026-12-07 | active | Damaged or newer-schema data runs on defaults, not overwritten on read; writes refused while the stored schema is newer | docs/design/settings-and-exceptions.md
