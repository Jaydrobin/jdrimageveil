Format: `D-number | date (YYYY-MM-DD) | status (active or superseded by D-xxx) | one-line decision | link (PR; otherwise commit hash or grounding document path)`, at most 200 characters per line; only active entries bind.

D-001 | 2026-12-07 | active | Adopt the writing conventions in AGENTS.md and docs/guides/ | 8895a18a7c4b
D-002 | 2026-12-07 | active | UI language follows the browser UI language via chrome.i18n; no in-app language setting or stored language choice | 8895a18a7c4b
D-003 | 2026-12-07 | active | Settings and the exception list are stored in chrome.storage.local, not IndexedDB or window.localStorage | 8895a18a7c4b
D-004 | 2026-12-07 | active | Stack: Chrome extension on Manifest V3, written in TypeScript, extension pages in plain HTML/CSS (no UI framework) | PR #1
D-005 | 2026-12-07 | active | Build with esbuild, each entry its own classic (IIFE) script; Vite is not the build tool since it cannot build several IIFE inputs at once | PR #1
D-006 | 2026-12-07 | active | Unit tests on Vitest; npm with exact-pinned dev dependencies typescript, esbuild, @types/chrome, vitest; Node ^22.12, ^24 or >=26 | PR #1
D-007 | 2026-12-07 | active | The extension sends no network requests and loads no remote code; tools/check_code.py checks src/ | PR #1
D-008 | 2026-12-07 | active | Hide first: media is hidden from document_start and revealed only once classified as exempt; pending or failed classification stays hidden | PR #1
