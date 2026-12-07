# Popup, options, pause and shortcuts (task 5)

Grade: Risky. Tab pause adds a second way for the content scripts (src/content/) to turn hiding off, which is the page-hiding path AGENTS.md section 11 lists; the tab-pause records live under src/storage/; src/manifest.json gains `action`, `options_ui`, `commands`, `icons` and `default_locale`. This task also fixes a shadow-root gap in src/content/ found by the independent review of PR #7.

## Goal

The extension gets its screens and controls, all text coming from Korean and English message lists:

- Popup: the current site's domain and whether it is an exception, one-click add and remove of that exception, global hiding on and off, and pause of the current tab.
- Options page: hiding style, blur strength, solid color, small-icon exemption and its size limit, preview key, and the whole exception list with removal and typed entry.
- Keyboard shortcuts for global on/off and for pausing the current tab.
- The extension icon in the toolbar and on chrome://extensions.

A change made in the popup or options page reaches every open tab and every other open popup or options page at once, through the store of task 1 (D-016). Pausing a tab turns hiding off in that tab only, is never stored beyond the browser session, and turning it off hides again at once.

## Platform facts

Sources: probes run in this container on Chromium 158 (HeadlessChrome/158.0.0.0) with the built extension and synthetic local pages; the facts of tasks 1 to 4 still hold. Facts about desktop Chrome UI, Windows and macOS cannot be probed here and are marked as assumptions.

| Fact | Status |
|---|---|
| With only `content_scripts` matching `<all_urls>` and no host permissions, `chrome.tabs.query` returns tab ids but no `url`, `pendingUrl` or `title` | probe |
| Install warnings (`chrome.management.getPermissionWarningsByManifest`): the current manifest gives one warning, "Read and change all your data on all websites"; adding `activeTab`, `tabs` or `commands` leaves exactly that one warning. Without the content scripts, `tabs` alone would warn "Read your browsing history" | probe |
| `chrome.tabs.sendMessage` to a tab whose page runs no listener (chrome:// pages, pages opened before the extension loaded) rejects with "Could not establish connection. Receiving end does not exist." | probe |
| A badge set for one tab (`chrome.action.setBadgeText({tabId})`) survives `history.pushState` and is cleared when the tab navigates to a new document | probe |
| `chrome.action` exists only when the manifest has an `action` key | probe |
| `chrome.action.openPopup()` from the service worker resolves, but the popup is not a page Playwright can drive; slow tests open popup.html as a tab instead | probe |
| `chrome.storage.session` is readable and writable by extension pages and the service worker by default, unreadable by content scripts unless `setAccessLevel` opens it; it survives service-worker restarts and is cleared when the browser or the extension restarts | @types/chrome 0.3.10 reference text; not probed |
| Messages from content scripts carry `sender.tab.id` and `sender.frameId`; messages from extension pages carry no `sender.tab` | Chrome extension messaging docs (from memory); not probed |
| `chrome.i18n.getMessage` falls back to the `default_locale` list for a key missing in the UI language's list; with a `default_locale` the manifest's `__MSG_name__` fields are resolved the same way | Chrome i18n docs (from memory); checked once by a probe during implementation |
| chrome.i18n has no plural or particle syntax; placeholders are `$name$` defined per message | Chrome i18n docs |
| Extension commands need Ctrl or Alt (Command or MacCtrl on macOS) plus a key; a suggested key that Chrome or another extension already uses is left unassigned without an error, and the user rebinds it at chrome://extensions/shortcuts | Chrome commands docs (from memory); Chrome's shortcut list could not be fetched from this container, so conflicts are an assumption (user check) |
| A command's listener runs with `activeTab` granted for the active tab and receives that tab | Chrome commands docs (from memory) |
| TypeScript 7 (the repository's compiler) ships no JavaScript API, so a test cannot walk UI code as a syntax tree | checked (node_modules/typescript has only tsc.js and getExePath) |

## Reading the current tab

The popup learns the current tab's address by asking the content script of the tab's top frame (`chrome.tabs.sendMessage(tabId, {type: "where"}, {frameId: 0})`), which answers with its own `location.href`. No permission is added and D-024 stays as it is.

- When no content script answers (chrome:// pages, the Chrome Web Store, view-source:, file:// without file access, tabs opened before the extension was installed or reloaded), the popup says that Image Veil does not run on this page and that reloading may help, and offers only the global switch. This matches what the page shows: no content script, nothing hidden.
- When the answer is a page that is not http or https (file://, data:), `exceptionEntryForUrl` gives null: the popup shows the page's scheme instead of a domain, says that exceptions apply only to websites, and offers the global switch and tab pause.
- The answer cannot come from the page: the listener lives in the isolated world.

## Exception state in the popup

`src/storage/exceptions.ts` gets `matchingExceptions(entries, url)`, which returns the entries that match the url in list order, judged by the same rules as `compileExceptions` (D-017); `compileExceptions` keeps its behavior and its tests. The popup uses it to show why a site is an exception:

| Matching entries | Popup shows | Button |
|---|---|---|
| none | "Hidden on this site" | Add `host` as an exception (exact host, D-017) |
| the exact host, maybe wildcards too | "Exception site" | Remove `host` from the exceptions; if a wildcard also matches, the text says the site stays an exception through `*.domain` |
| only wildcards | "Exception site through `*.domain`" (each matching entry) | none; a link opens the options page, where removing it is a deliberate act on the whole domain |

Removing a wildcard from the popup would re-hide every subdomain the user may not be looking at; the popup offers only the exact-host action the user can see the effect of.

## Tab pause

Pausing a tab turns hiding off in every frame of that tab and in no other tab. The pause ends when the tab's top document is on another host than the one it was paused on (a reload or a link within the same host keeps it), when the tab closes, and when the browser or the extension restarts.

- Record: `chrome.storage.session`, one key per tab (`pause.<tabId>` holding `{site, seq}`), written only by the service worker under the store's Web Lock; `src/storage/pause.ts` holds the reads and writes (D-016). `site` is `exceptionEntryForUrl(url)` for http and https, otherwise the URL without its fragment, so a pause of a file:// page ends on any navigation. `seq` comes from one counter in the same area that every change raises.
- Content scripts never read the session area (no `setAccessLevel`). A frame whose hiding depends on the top URL (every frame where `hidingTopUrl` is not null) sends `{type: "pause?", topUrl}` to the service worker at start, and again on `pageshow` with `persisted` (the back/forward cache). The service worker answers `{paused, seq}` for `sender.tab.id`. If a record exists for another site and the asker is the top frame (`frameId` 0), the service worker deletes the record: the tab has left the site.
- Turning pause on or off (popup or shortcut) goes to the service worker (`{type: "set-pause", tabId, paused}`, accepted only from extension pages, which have no `sender.tab`), which writes the record and sends `{type: "pause", paused, seq}` to every frame of the tab. A frame keeps the highest `seq` it has seen, so an answer and a change that cross arrive in any order with the same result.
- In the content script, the settings snapshot and the pause flag go through one function, which ends any preview (D-039) and sets the mode: `OFF` while paused, otherwise `modeFor(snapshot, topUrl)` as now. Turning pause off takes the same `setMode` path as turning global hiding on, so the static rules hide at once and background sprites and gradients are shown again only after reclassification, as today. Until the snapshot is read the frame stays pending (hidden) whatever the pause answer says.
- Hide first (D-008): a frame applies its settings without waiting for the pause answer; a paused tab's new documents and new same-host frames start hidden and are shown when the answer arrives. A failed or missing answer leaves hiding on. Elements added to a paused document are not hidden, as when hiding is globally off.
- The popup reads the record for its tab directly (`src/storage/pause.ts`) and follows `chrome.storage.onChanged` for the session area, so a shortcut used while the popup is open shows at once.
- The badge: see "Shortcuts and badge".
- tabs.onRemoved deletes the tab's record. A tab whose id is replaced (`tabs.onReplaced`, prerendering) loses its pause: it hides again.

## Shortcuts and badge

- `commands` in the manifest: `toggle-hiding` (global on/off, suggested Alt+Shift+H, macOS MacCtrl+Shift+H) and `toggle-tab-pause` (current tab, suggested Alt+Shift+P, macOS MacCtrl+Shift+P). Their descriptions are message keys. The service worker handles both: global toggles `enabled` through the store; tab pause asks the tab's top frame for its URL and toggles as the popup does. A tab where no content script answers is left alone.
- The popup shows the bound keys from `chrome.commands.getAll()` (or "not set") and the options page links to chrome://extensions/shortcuts.
- Badge: while global hiding is off, every tab shows `badgeOff` (ko "끔", en "OFF"); a paused tab shows `badgePaused` (ko "멈춤", en "II") on its own tab. The global badge is set when the service worker starts and on every settings change; the tab badge is set when a pause starts and again when the paused tab's new top document asks (Chrome clears tab badges on navigation, see Platform facts), and removed when the pause ends.

## Message lists

- `src/_locales/ko/messages.json` (reference, `default_locale: "ko"`) and `src/_locales/en/messages.json`, copied to dist/_locales/. Manifest `name`, `description`, `action.default_title` and command descriptions use `__MSG_…__`. D-002 holds: the language follows the browser UI; there is no in-app setting.
- Key names are camelCase, grouped by prefix (`popup…`, `options…`, `error…`, `badge…`, `command…`). `langTag` holds the list's own language tag (ko, en) and sets `<html lang>`, so the tag follows the list actually shown, fallback included.
- Plurals: a counted text has `…_one` and `…_other` keys in every list, picked with `Intl.PluralRules(langTag)`. Korean text never puts a particle right after a placeholder (Korean has no particle syntax in chrome.i18n); sentences are phrased so that none is needed.
- Numbers go through `Intl.NumberFormat(langTag)`.
- `src/ui/i18n.ts`: `msg(key, ...substitutions)` typed by the keys of the Korean list (`type MessageKey = keyof typeof import(".../ko/messages.json")`, a type-only import), and `localize(root)`, which fills `data-i18n="key"` as text and `data-i18n-attr="title:key;aria-label:key"` as attributes.
- HTML files hold no text: every text node is whitespace, and text-bearing attributes (`title`, `alt`, `placeholder`, `aria-label`, `aria-description`, `label`, and `value` of buttons) are filled only through `data-i18n-attr`.

## Popup

Fixed width 320 px, height follows its content; system font; `color-scheme: light dark` with colors from CSS system colors and two custom properties per theme. Logical properties throughout, `word-break: keep-all` and `overflow-wrap: anywhere` for host names.

```
┌──────────────────────────────────────┐
│ [icon] 이미지 베일              설정 ⚙ │  header; ⚙ opens the options page
├──────────────────────────────────────┤
│ 전체 가림                       [ ●] │  switch (role=switch); off → whole popup notes "모든 사이트에서 꺼져 있음"
├──────────────────────────────────────┤
│ www.example.com                      │  current host (or scheme, or "이 페이지에서는 동작하지 않음")
│ 이 사이트에서 가리는 중                 │  status line: 가리는 중 / 예외 사이트 / 예외 사이트(*.example.com) /
│                                      │  이 탭에서 일시정지 중 / 전체 가림이 꺼져 있음
│ [ 이 사이트를 예외로 추가 ]            │  or [ 예외에서 빼기 ], or link "설정에서 바꾸기"
│ 이 탭 일시정지                  [  ○] │  switch; disabled when hiding is off for this tab anyway
├──────────────────────────────────────┤
│ 단축키: 전체 Alt+Shift+H · 이 탭 Alt+Shift+P │  from chrome.commands.getAll
└──────────────────────────────────────┘
```

Errors from the store appear as one line under the header (role=alert): newer schema ("A newer Image Veil saved these settings; update the extension to change them." — every control disabled), write failed, too many exceptions.

## Options page

`options_ui` with `open_in_tab: true`: the exception list can be long and the embedded dialog sizes itself to the content. One column, at most 640 px wide, centered; below 600 px the label and control of a row stack instead of sitting side by side.

```
이미지 베일 설정
─ 전체 가림 ───────────────────────────────
  [●] 웹 페이지의 이미지와 동영상을 가립니다
─ 가리는 방식 ──────────────────────────────
  (•) 깨진 이미지 아이콘  ( ) 흐림  ( ) 단색
  흐림 강도   [──────●────] 20px          (only with 흐림)
  단색 색     [■] #808080  [기본값으로]    (only with 단색)
─ 작은 아이콘 ──────────────────────────────
  [x] 작은 아이콘은 가리지 않기
  기준 크기   [ 48 ] px 이하 (가로와 세로 모두)
─ 미리보기 ─────────────────────────────────
  보조 키     [Alt ▾]  누른 채 가려진 이미지 위에 포인터를 올리면 그 이미지만 잠깐 보입니다
─ 예외 사이트 ──────────────────────────────
  [ intra.example.com 또는 *.example.com ] [추가]
  (error line for the typed entry, by ExceptionInputError code)
  예외 사이트 3개
  *.example.com                     [삭제]
  intra.example.com                 [삭제]
─ 단축키 ───────────────────────────────────
  전체 가림 켜기/끄기  Alt+Shift+H
  이 탭 일시정지       Alt+Shift+P     [단축키 바꾸기] → chrome://extensions/shortcuts
```

- Controls apply on change: radio, checkbox and select write when changed; the blur slider shows its value while dragging (`input`) and writes once on release (`change`); the size field writes on `change` (Enter or leaving the field) when valid, and shows the stored value back when not; the color input writes on `change`, which Chrome fires when the picker closes. The store skips writes that change nothing. So a drag or a picker session costs one write, one revision and one restyle of open tabs.
- Every control follows `store.watch`, so a change from the popup, another options tab or the shortcut shows at once; a field being edited is not overwritten until it loses focus.
- The exception list is sorted for display by host with the `*.` set aside (stored order stays as it is); removal needs no confirmation, since removing an exception only hides more.
- Typed entries go through `store.addException`, which validates with `normalizeExceptionInput`; each `ExceptionInputError` code and `too-many-exceptions` has its own message. Input normalized to an entry already listed clears the field and highlights that entry.
- `backgroundColor` gets no control: no first-release style uses it (D-037), so changing it would show nothing. A later task that gives it an effect adds the control.
- Backup buttons belong to task 6.

## Extension icon

The SVG source lives at `src/icons/icon.svg`; `tools/make-icons.mjs` renders it with Playwright's Chromium (the existing dev dependency) to `src/icons/icon-16.png`, `-32`, `-48` and `-128`, which are committed and copied by the build. A fast test checks that every icon path in the manifest exists and that each PNG's header gives the size its name says. Proposals (the chosen one is drawn after approval):

- A, veiled frame (recommended): a rounded-square picture frame with a mountain-and-sun pictogram whose lower-right half is covered by a deep indigo veil cut along the diagonal, with a 1 px darker outline so it reads on light and dark toolbars. At 16 px it reduces to a square split into a light and a dark triangle, still distinct.
- B, closed eye: a picture-frame outline with a closed eye (a downward arc with three short lashes) in its middle, dark gray on white. Clear meaning ("not looking"), but the lashes vanish at 16 px.
- C, broken image: the broken-image drawing the default style shows on pages (a picture with a torn corner), in the extension's color. Ties the icon to what the user sees on pages, but resembles Chrome's own broken-image mark and reads as an error.

## Build

`tools/build.mjs` adds `popup` (src/popup/popup.ts) and `options` (src/options/options.ts) to the IIFE entry points (D-005) and copies `src/popup/popup.html`, `src/popup/popup.css`, `src/options/options.html`, `src/options/options.css`, `src/ui/common.css`, `src/_locales/` and `src/icons/*.png` to dist/. Each copied file is listed in the build script (no globbing of whole folders, so a stray file never ships). The build checks that every file the manifest and the HTML files reference exists in dist/.

## Shadow-root gap (fix)

Reproduced before design: a one-off slow scenario put `<div id="deep-host"><template shadowrootmode="open" shadowrootclonable><img …></template></div>` one level inside a detached `<section>`, through `setHTMLUnsafe` and through `cloneNode(true)`, then appended the section to the body; the image in the root was shown (not hidden) in both cases, while appending the host itself hid it. The MutationObserver callback asks only each added node whether it hosts a root (`checkHost(node)`).

Fix: for an added element that has children, the callback also checks every descendant that can host a root (`canHostShadow`), the way `registerRoot` already checks every element of a newly found root; a found root registers its own nested hosts as now. The parser adds elements before their children, so its nodes skip the walk. The walk grows with the size of an added subtree, the same order as the existing `forEachReleasable` and `scanAdded` walks of that subtree. The failing scenario is committed first, then the fix.

## Files

- New: `src/_locales/{ko,en}/messages.json`; `src/ui/i18n.ts`, `src/ui/common.css`; `src/popup/{popup.html,popup.css,popup.ts,model.ts}`; `src/options/{options.html,options.css,options.ts,model.ts}`; `src/storage/pause.ts`; `src/shared/messages.ts` (message shapes between contexts); `src/background/commands.ts`, `src/background/pause.ts`; `src/icons/icon.svg` and PNGs; `tools/make-icons.mjs`; unit tests next to each module (`src/ui/i18n.test.ts` holds the message-list tests); slow tests `tests/browser/popup.test.ts`, `tests/browser/options.test.ts`, `tests/browser/pause.test.ts` and a scenario in `tests/browser/shadow.test.ts`.
- Changed: `src/manifest.json`; `tools/build.mjs`; `src/background/index.ts`; `src/content/index.ts` (pause flag, deep host check); `src/storage/exceptions.ts` (`matchingExceptions`); `tests/browser/harness.ts` (open an extension page, stand-in for the popup's tab query).

## Slow tests

The popup is opened as a tab (`chrome-extension://<id>/popup.html`); an init script injected into that page replaces `chrome.tabs.query` with one that returns the target tab's real id, the stand-in the browser-scripts guide allows for UI the script cannot drive. Everything else (messages, store, session area, content scripts) is real.

- Popup: add the current site as an exception → that tab turns off, another site's tab stays hidden; remove → hidden again; global switch → every open tab turns off and on; a chrome:// tab shows the unavailable state; a wildcard-only match shows the entry and no remove button.
- Pause: tabs A and B on the same host; pause A → A off, B hidden; a new same-origin iframe in A is off; a reload of A stays off; A navigating to another host is hidden and its record is gone; pause off → A hidden at once (the html off attribute is gone in the same answer) and a preview in progress ended.
- Options: style, blur strength, solid color, icon limit and preview key changed on the page reach an open tab's html attributes and values; a typed wildcard entry turns a subdomain's tab off; an invalid entry shows its message and writes nothing; a write from the popup shows in an open options page without reload.
- Shadow: an added subtree with a declarative and a cloned root one level down hides the media in them.
- Screens (looked at, not asserted): popup and options page in ko and en (`--lang`, one browser per language), light and dark (`emulateMedia`), options at 1280, 601 and 599 px; popup at its 320 px.

## Unit tests

- Message lists (src/ui/i18n.test.ts): same key set in every list; same placeholder names and `$n` contents per key; `default_locale` is the reference list and every manifest `__MSG_` key exists in it; no particle right after a placeholder in the Korean list; no hard-coded text: HTML text nodes are whitespace and text attributes come only from `data-i18n-attr`, every `data-i18n` key exists, and UI TypeScript (src/popup, src/options, src/ui, src/background) contains no Hangul and passes no string literal or template text to DOM text sinks (`textContent`, `innerText`, `innerHTML`, `outerHTML`, `insertAdjacentHTML/Text`, `createTextNode`, `setAttribute` of a text attribute, `title`, `placeholder`, `alt`, `ariaLabel`, `alert`, `confirm`, `prompt`, `setBadgeText`, `setTitle`). Each check gets a planted violation in a test fixture string to show it fails.
- Popup model: view for each row of the exception table, non-http pages, unreachable tabs, global off, paused, newer schema; add, remove, global toggle and pause calls on a fake store and fake messaging.
- Options model: error message per `ExceptionInputError` and `StorageError` code, display order, size-field parsing and range.
- `matchingExceptions`: exact, wildcard, both, IP, non-http, damaged entries; agrees with `compileExceptions` on the existing matching cases.
- Pause: site key, record read/write and seq, answer for same and other site, deletion by the top frame only, set-pause refused from a content script; command handlers with a fake store and fake tabs.

## Verification

Grade Risky; the Normal checks that apply, by what the change does:

- Text and static markup (popup, options, messages): fast tests including the message-list tests; screens as listed under Slow tests. Axes: language (ko and en text lengths differ, and the fallback path), theme (system colors differ), options width at its one breakpoint (layout changes at 600 px); the popup has a fixed width, so it has no width axis.
- Newly running code in pages: one `pause?` message per hiding frame at start, and the deep host walk on added subtrees. Measured with tools/repro/perf-hide.mjs, kinds `images` and `shadow`, main and this branch one run each in this container, web-screen defaults of the verification-scope guide (longest task at most 100 ms or not longer than main, no more tasks over 50 ms than main), criteria fixed here before measuring.
- Settings writes from the options page use the existing paths whose cost PR #7 measured; the change event keeps their number to one per committed change, checked by a slow-test count of revisions.
- No stored format changes: the local storage key, schema and revision are untouched; the session area holds only per-browser-session records. No rollback check beyond loading main's build after this one with the same profile (the pause records are ignored by main).
- Machine checks and the pre-commit checklist of AGENTS.md section 10; then the Risky-grade review.
- Estimated checking time: 60 to 90 minutes (slow suite, perf runs, screens).
- For the user: the real popup and options page in desktop Chrome, ko and en browsers, the toolbar and chrome://extensions icon, real shortcuts and rebinding at chrome://extensions/shortcuts, the badge, and the English text written by an LLM.

## Commit order

Each commit passes the fast tests, the machine checks and the build.

1. This design doc.
2. Design settled after approval; decision entries.
3. Shadow gap: the failing slow scenario and the fix.
4. Message lists, i18n helper, the message-list tests, icons and their tool, build steps, manifest (`default_locale`, `__MSG_`, `icons`, `action` without a popup yet).
5. Popup without pause: current site, exceptions (with `matchingExceptions`), global switch; its unit and slow tests.
6. Options page; its unit and slow tests.
7. Tab pause, shortcuts and badge: `src/storage/pause.ts`, service worker, content script, popup switch; their tests.
8. Roadmap row 5 done; review fixes.

## Open decisions

1. Default locale and manifest text
   - Recommendation: `default_locale: "ko"`, and manifest name and description through `__MSG_` keys.
   - Other options: `en` as default locale; or keep the manifest name literal ("Image Veil" in every language).
   - What changes: with ko, a browser in a language other than Korean or English (Japanese, German) shows Korean; with en it shows English, and the i18n guide's reference list (ko) would no longer be the fallback, which needs a decision entry departing from the guide. A literal name shows "Image Veil" on chrome://extensions to Korean users too.
   - Grounds: verified (the guide's reference list is Korean; Chrome's fallback to default_locale is documented, probed during implementation).
2. Popup and options layout and wording; extension icon
   - Recommendation: the layouts above; icon A (veiled frame).
   - Other options: icon B or C; another layout (popup with the pause switch above the exception button, for example).
   - What changes: only the HTML, CSS, message text and the icon drawing.
   - Grounds: assumption about what reads well at 16 px on the toolbar.
3. When options are saved; how a color is picked
   - Recommendation: on change, with the blur slider and color picker writing once when released or closed; the native color input plus a reset-to-default button.
   - Other options: a Save button (nothing reaches tabs until pressed; needs an unsaved-changes state); a slider writing on every `input` (live preview on open tabs, one write and one page restyle per step, about 100 ms of main thread per step on large pages per PR #7); preset swatches instead of or next to the native picker.
   - What changes: the options script's event handling and the number of writes.
   - Grounds: verified (store skips unchanged writes; restyle cost from PR #7).
4. backgroundColor control
   - Recommendation: no control (D-037: no style uses it).
   - Other options: a color control that changes nothing visible yet.
   - What changes: with none, this is an exception to "a task adds controls for the settings that exist", recorded in the PR and as a decision; task 6's backup still carries the value.
   - Grounds: verified (D-037, schema).
5. Typed exception entry and public suffixes
   - Recommendation: keep the typed-entry field; accept wildcards on public suffixes (`*.co.uk`, `*.github.io`) as today, with no built-in suffix list.
   - Other options: a built-in list of common multi-label suffixes refused with a new `ExceptionInputError` (changes src/storage/exceptions.ts and the normalized form, so entries already stored that the list refuses would be dropped as damaged on the next read); a warning under the field for short bases without refusing.
   - What changes: a refusal list touches the stored-data rules of D-017 and needs a migration plan for stored entries; a warning touches only the options page.
   - Grounds: verified for the drop-on-read consequence (`readExceptions` keeps only normalized entries); the judgment that a deliberate typed wildcard is the user's choice is an assumption.
6. When tab pause ends
   - Recommendation: when the tab's top document moves to another host, the tab closes, or the browser restarts; reloads and links within the host keep it.
   - Other options: only when the tab closes (or the browser restarts): the most convenient, but a link to another site in a paused tab shows that site's images; at any new document, reload included: the safest, and it needs no session record or service-worker question at all (the pause lives in the documents' memory), but a reload or the next page of a gallery hides again and a new same-origin iframe in a paused tab stays hidden.
   - What changes: the comparison in the service worker's answer (first two); the third replaces the session record and the per-frame question with a message to the open documents only.
   - Grounds: verified (badge and messaging behavior probed); the safety and convenience trade-off is the user's.
7. Shortcuts and badge
   - Recommendation: Alt+Shift+H for global on/off and Alt+Shift+P for this tab (macOS MacCtrl+Shift+H and MacCtrl+Shift+P, since Option+Shift+letter types characters); badge on, as described above.
   - Other options: other letters; Ctrl+Shift combinations (many are taken by Chrome: B, D, I, J, M, N, O, T, W and others); no default key for the tab command (the user binds it); no badge, or a separate gray icon set for the off state instead of a badge.
   - What changes: manifest `commands` and two message texts; a gray icon set adds four PNGs and `chrome.action.setIcon` calls.
   - Grounds: assumption. Chrome's shortcut list could not be read from this container; that Chrome, Windows and macOS leave these two combinations free, and that Korean input methods do not take them, is for the user to check.
8. How the popup reads the current tab
   - Recommendation: ask the tab's content script; no new permission (D-024 unchanged).
   - Other options: `activeTab` (no new install warning, probed; reads the address of chrome:// and not-yet-scripted tabs too, so an exception could be added for a tab opened before the extension loaded); `tabs` (no new install warning next to `<all_urls>`, probed; reads every tab's address at any time).
   - What changes: a permission supersedes D-024 and is a manifest permission change.
   - Grounds: verified by probes.
9. Where tab pause lives
   - Recommendation: `chrome.storage.session`, written by the service worker, asked for by each hiding frame at start.
   - Other options: service-worker memory (lost whenever the worker stops after about 30 seconds idle, while the paused documents stay shown: the popup would then disagree with the page); `storage.session` opened to content scripts with `setAccessLevel` (frames could read it without waking the worker, but they do not know their tab id, and every page's content script could read the paused hosts).
   - What changes: the service worker's pause module and the content script's start.
   - Grounds: verified for the access defaults (types reference) and the per-tab badge reset (probe); the worker idle time is from the docs.
10. Wildcard-only exception in the popup
    - Recommendation: show the matching wildcard entries and link to the options page; add `matchingExceptions` to src/storage/exceptions.ts (section 11 risk path, pure function with tests).
    - Other options: a remove button for the wildcard in the popup, with the warning that every subdomain is hidden again; or no new function, showing only "exception site" without saying which entry.
    - What changes: popup markup and model; without the function, src/storage/exceptions.ts is untouched.
    - Grounds: verified (the current matcher does not report the entry).
