# Settings backup and first-release wrap-up (task 6)

Grade: Risky. It fixes the export/import file format, which AGENTS.md section 11 lists with the storage code, and an import replaces the stored settings and exception list, so a wrong import loses data. It also sets the first release's version and the instructions colleagues install by.

## Goal

- Export: the options page saves every setting and the whole exception list as one human-readable JSON file on the user's PC.
- Import: the options page reads such a file, shows what would change, and on confirmation replaces the stored settings and exception list through the gate of task 1. A file that cannot be imported whole changes nothing.
- First release: version 0.1.0, installation and update instructions for the author and colleagues, and a checklist that walks every first-release feature, backup included, in desktop Chrome.

The file never leaves the PC through the extension: it is written by the browser's own download and read from a file the user picks (D-003, D-007, D-013).

## Platform facts

Sources: probes run in this container on Chromium 158 (HeadlessChrome/158.0.0.0) with the built extension loaded by `--load-extension`, and the facts of tasks 1 and 5. Desktop Chrome's "Load unpacked" button and native dialogs cannot be driven here and are marked as assumptions.

| Fact | Status |
|---|---|
| An unpacked extension without a manifest `key` gets its ID from the folder's path: the same path keeps the ID after the folder is deleted and rebuilt (`npm run build` removes dist/ first), and the value in chrome.storage.local is still there on the next start | probe (same profile, dist/ removed and copied back between two starts) |
| A copy of the same build at another path gets another ID and starts with empty storage; the old ID's data is not visible to it | probe |
| With a manifest `key`, the ID is derived from the key (first 32 hex digits of the SHA-256 of the public key, mapped to a–p): two folders with the same key get the same ID and share storage | probe |
| "Load unpacked" in chrome://extensions derives the ID the same way as `--load-extension`, and the reload button keeps it and its storage | assumption (user check) |
| Removing the extension deletes its chrome.storage.local | assumption (task 1); the roadmap accepts it because the backup file restores it |
| An `<a download>` click on a `blob:` URL in the options page downloads the file with the given name, with no `downloads` permission | probe (Playwright download event, content and suggested name checked) |
| Whether Chrome then shows a save dialog or saves straight to the Downloads folder follows the user's "Ask where to save each file" setting | assumption (Chrome settings; user check) |
| `<input type="file">` works in the options page and `File.text()` reads the picked file | probe (`setInputFiles`) |
| `showSaveFilePicker` and `showOpenFilePicker` exist in the options page (secure context) | probe; the native dialogs they open cannot be driven here |
| The popup closes when a native file dialog takes focus, so file controls belong on the options page, which opens in a tab (`options_ui.open_in_tab`) | assumption (long-standing Chrome behavior) |
| `TextDecoder` (used by `File.text()`) drops a leading UTF-8 byte-order mark; text pasted or decoded elsewhere may still carry one | Encoding standard; the parser strips it anyway |

## File format

One JSON object, written with two-space indentation and a final newline:

```json
{
  "format": "image-veil-backup",
  "formatVersion": 1,
  "exportedAt": "2026-12-08T01:23:45.678Z",
  "extensionVersion": "0.1.0",
  "settings": {
    "enabled": true,
    "style": "blur",
    "blurPx": 20,
    "solidColor": "#808080",
    "backgroundColor": "#eeeeee",
    "iconExemption": true,
    "iconMaxPx": 48,
    "previewKey": "alt"
  },
  "exceptions": ["mail.example.com", "*.corp.example.com"]
}
```

| Field | Meaning | On import |
|---|---|---|
| format | the fixed marker `image-veil-backup` | must be present and equal |
| formatVersion | the version of this file format, a positive integer; this build writes 1 | newer than this build: refused; older: migrated; not a positive integer: not a backup file |
| exportedAt | ISO 8601 UTC time of the export | shown in the preview when it parses as a date; otherwise ignored |
| extensionVersion | the extension version that exported the file | shown in the preview; otherwise ignored |
| settings | all eight settings with the field names, types and ranges of the stored schema (task 1) | every field required and valid |
| exceptions | the exception list in stored order | every entry must normalize (D-017); at most 1000 after duplicates merge |

The revision and the storage schemaVersion are not in the file: the revision counts writes on one PC, and the import writes the next revision of the PC it lands on.

### File format version and storage schema version

The file carries its own `formatVersion`, independent of the storage `schemaVersion` (src/storage/schema.ts). The stored value is internal and can change shape without the file changing (a field that is never exported), and the file is a promise to files already saved on users' PCs. Format 1 is defined as the settings and exceptions of schema 1.

- A later change to the settings bumps both versions; the file migration from format n to n + 1 may call the settings part of the storage migration where the change is the same.
- File migrations live in src/storage/backup.ts (`FORMAT_MIGRATIONS`), run in order in memory on import, and are never changed once shipped, like storage migrations. There are none yet.
- `tests/fixtures/backup/format-v1.json` is a synthetic format 1 file; every later build must keep opening it to the same settings and exceptions.

### Validation

Import refuses the whole file, and changes nothing, on the first of these it meets, and says which:

| Reason | When |
|---|---|
| `too-large` | the file is over 1 MiB (1,048,576 bytes), checked from `File.size` before reading; 1000 entries of the longest host fit in about 260 KB |
| `read-failed` | the browser cannot read the file |
| `not-json` | the text (after a leading byte-order mark is dropped) is not JSON |
| `not-backup` | the value is not an object, `format` is missing or different, or `formatVersion` is not a positive integer |
| `newer-format` | `formatVersion` is higher than this build's |
| `missing-setting` (field) | `settings` is not an object, or a known setting is missing |
| `invalid-setting` (field) | a known setting has a wrong type or is out of range |
| `invalid-exceptions` | `exceptions` is not an array |
| `invalid-entry` (entry, reason) | an entry is not a string or does not normalize; the reason is the `ExceptionInputError` code of task 1 |
| `too-many-exceptions` (count) | more than 1000 entries after normalization and merging of duplicates |

Unknown fields, at the root or in `settings`, are ignored, so a note a person adds by hand does not block the import. Entries are normalized as typed entries are (`Mail.Example.COM.` → `mail.example.com`), so a hand-edited file imports the same list the options page would build. The message for a field names it as written in the file (`blurPx`), since the person reading it is the one who edited the file.

Refusing the whole file, unlike the field-by-field repair of stored data, is deliberate: reading storage must keep the extension running on whatever is there, while an import is a request to make the stored data equal to the file, and a partly applied file would leave a state the user never saw.

## Export

- The options page reads the store afresh (`store.read()`), builds the text with `backupText(snapshot, {exportedAt, extensionVersion})`, and downloads it through a `blob:` URL and an `<a download>` click; the URL is revoked after the click has been handled. No permission is added.
- File name: `image-veil-backup-YYYY-MM-DD.json` with the local date. A second export on the same day gets Chrome's own ` (1)` suffix.
- Export is refused while the stored data is `newer` or `unreadable`: the snapshot then holds defaults, and a file of defaults would later overwrite real settings. The message says why. A `repaired` snapshot exports the values in effect.
- A note under the button says that the file holds the exception-site list and stays on this PC unless the user moves it.

## Import

1. The user picks a file (`<input type="file" accept=".json,application/json">` behind a button). The size is checked, the text read and parsed (`parseBackup`).
2. A refused file shows its reason in the section's error line; nothing else changes.
3. A valid file opens a preview in the backup section, computed against the snapshot the page shows (`importPreview(current, parsed)`):
   - the file's export time and extension version, when present;
   - each setting whose value differs, with its name and the current and imported values, formatted as the controls show them;
   - exception sites added and removed, as counts with the entries under a `<details>`; removed entries come first, since they are what the user loses;
   - a sentence that importing replaces all settings and the whole exception list;
   - buttons: import, cancel. When nothing differs, the preview says so and offers only closing it.
4. Confirm calls `store.replace({settings, exceptions}, {expectedRevision})` with the revision of the snapshot the preview was computed from.
   - Success: the preview closes and a status line says the file was imported; every control follows the store as usual.
   - `stale-revision` (another tab, the popup or a shortcut wrote in between): nothing is written, the preview is recomputed against the new snapshot, and a line says the settings changed meanwhile and asks the user to check again.
   - Any other error: its message, nothing written.
5. While the preview is open, a change from elsewhere recomputes it, so what is shown is what the button applies; a click that crosses a change gets `stale-revision`, as above.

Imports replace everything: the stored settings and the exception list become those of the file. Tab pauses (chrome.storage.session, D-042) are not touched.

If the stored data was `unreadable`, `replace` keeps the raw value under `imageVeil.unreadable` as any first write does (task 1). While it is `newer`, every control of the page is disabled, the backup buttons included, as today.

## Options page

A new last section, "설정 백업" / "Settings backup":

```
─ 설정 백업 ───────────────────────────────
  [설정 내보내기]   파일에는 예외 사이트 목록이 들어 있습니다. 이 PC 밖으로 옮길 때 주의하세요.
  [파일에서 가져오기]  가져오면 지금의 설정과 예외 사이트 목록이 파일 내용으로 모두 바뀝니다.
  (error / status line)
  ┌ preview ─────────────────────────────┐
  │ 2026-12-08 오전 10:23에 내보낸 파일 (이미지 베일 0.1.0) │
  │ 바뀌는 설정 2개                          │
  │   가리는 방식: 깨진 이미지 아이콘 → 흐림       │
  │   흐림 강도: 20px → 35px                 │
  │ 예외 사이트: 3개 추가, 1개 빠짐  ▸ 목록       │
  │ [가져와서 바꾸기] [취소]                  │
  └──────────────────────────────────────┘
─ 정보 ─ 이미지 베일 0.1.0
```

- The footer shows the version from `chrome.runtime.getManifest().version`, so a colleague can tell which build is loaded.
- All text goes through new message keys in both lists (`optionsBackup…` for the section, `backup…` for refusal reasons, setting names and values in the preview, and `errorStaleRevision`); `src/ui/errors.ts` maps `stale-revision` to `errorStaleRevision` instead of the generic write failure.
- Logic that does not need the DOM lives in `src/options/backup.ts` (reading a picked file into a parse result, preview, confirm with the stale-revision path), unit-tested with a fake file and the fake storage of task 1; `options.ts` binds it to the page.

## Version and release

- Version 0.1.0 in src/manifest.json, package.json and package-lock.json. A fast test checks that the manifest and package.json versions are equal.
- No manifest `key`: the ID stays tied to the folder (Platform facts). Updating in the same folder keeps settings; moving the folder starts empty, and the README says to export first.
- Distribution to colleagues: the author builds and zips dist/ by hand (`image-veil-0.1.0.zip`); a colleague unzips it to a folder kept for good and loads that folder. Updating replaces that folder's contents and presses reload.
- `.gitignore` gains `image-veil-backup*.json` (exported backups, suffixed copies included) and `image-veil-*.zip` (zipped builds).

### README.md (Korean)

At the repository root, for the author and colleagues:

- What it does and what it does not hide (canvas, complex svg, cross-origin frames; pages where extensions do not run).
- Install from the repository: Node version, `npm ci`, `npm run build`, chrome://extensions, developer mode, "압축해제된 확장 프로그램을 로드합니다" with dist/.
- Install from a zip: unzip to a folder that stays where it is, then the same button.
- First steps: the toolbar pin, the options page, chrome://extensions/shortcuts for Alt+Shift+H and Alt+Shift+J, and "파일 URL에 대한 액세스 허용" for file:// pages.
- Update: from the repository, `git pull`, `npm ci`, `npm run build` and the reload button; from a zip, replace the same folder's contents and reload. Never load a second folder: two copies would both run.
- Backup: export before updating, moving the folder or changing PCs; import replaces everything; the file holds the exception list, so share it with care.
- Removing the extension deletes its settings.
- For the author: how to make the zip for colleagues.

### Release checklist

`docs/release-checklist.md` (in the README's language) lists, per first-release feature, the steps and the expected result in desktop Chrome on Windows and macOS: automatic hiding and no early exposure (shadow roots included), small icons, background images, the three styles, Alt + hover preview, one-click exception sites, global and tab pause with Alt+Shift+H, Alt+Shift+J and the badge (a pause ends on another host and on browser restart), backup and restore across two profiles or PCs, install and update keeping settings, and work tools (charts, maps, document editors) that must keep working. Each item has a result column the user fills; results go in the PR description and defects become the next task.

`tools/repro/check-page.mjs` serves one synthetic page on localhost (Node only, no dependency, no external URLs) holding every case the checklist needs that real sites do not show on demand: large and small img, picture, input[type=image], video with a poster, a background hero, a ::before photo, a sprite, a gradient, media in open, closed, declarative and late-attached shadow roots, a same-origin and a cross-origin iframe, a canvas chart and an inline svg, plus a button that adds images after load.

## Files

- New: `src/storage/backup.ts` (format constants, `backupText`, `backupFileName`, `parseBackup`, `FORMAT_MIGRATIONS`) and its test; `tests/fixtures/backup/format-v1.json`; `src/options/backup.ts` and its test; `tests/browser/backup.test.ts`; `README.md`; `docs/release-checklist.md`; `tools/repro/check-page.mjs`; `src/shared/version.test.ts`.
- Changed: `src/options/options.html`, `options.css`, `options.ts`; `src/_locales/{ko,en}/messages.json`; `src/ui/errors.ts` and its test; `src/manifest.json`, `package.json`, `package-lock.json` (version only); `.gitignore`; AGENTS.md section 11 (the file format now lives in src/storage/backup.ts) and its Korean translation; `docs/decisions.md`; `docs/roadmap.md` (row 6 done).
- Not changed: `src/storage/schema.ts` and `store.ts` (the import uses `replace` as it is), the manifest's permissions and every other section 11 field.

## Verification

Grade Risky. Checks by what the change does:

- Stored data and the outside promise (the file format): unit tests in src/storage/backup.test.ts — export then parse gives the same settings and exceptions for defaults, the schema-v1 storage fixture and a 1000-entry list; the format-v1 fixture opens to its expected values; every refusal reason of the validation table, each with the data that triggers it; unknown fields ignored; entries normalized and duplicates merged; a byte-order mark accepted; `newer`/`unreadable` snapshots not exportable.
- Import flow, src/options/backup.test.ts with the fake storage: a too-large file is refused without being read; corrupt JSON, a missing field, an unknown version and a newer version leave the stored value byte-for-byte as it was and the revision unchanged; a valid file replaces everything; a write between preview and confirm gives `stale-revision`, writes nothing, and a recomputed preview then applies; importing over `unreadable` keeps the raw value.
- Previous-version data and rollback: the schema-v1 storage fixture keeps opening (existing test), and the format-v1 file fixture is the first of its kind. Rollback: data written by an import is schema 1 written by the unchanged `replace`, so main opens it; checked once by importing with this branch's build in a profile, then starting main's build from the same folder and profile and reading the settings in its options page.
- Slow tests (tests/browser/backup.test.ts): export downloads a file named for today whose content parses to the stored data; importing it after a reset restores the settings to an open tab's html attributes and the exception list; an invalid file shows its reason and the stored value stays as it was; a change made in the popup while the preview is open updates the preview, and a crossing click is refused without a write.
- Screens, looked at and not asserted: the backup section and a preview, ko and en, light and dark, at 1280 and 599 px (the options page's one breakpoint). Text length differs by language and the preview's lines wrap at the narrow width.
- Performance: not measured. Export and import run once per click, outside pages, on at most 1000 entries and a 1 MiB file; no page-hiding code changes.
- Machine checks and the pre-commit checklist of AGENTS.md section 10, the full fast and slow suites, then the Risky-grade review.
- Expected checking time: 45 to 75 minutes (slow suite, rollback check, screens).
- For the user: the checklist in desktop Chrome on Windows and macOS, a real export through Chrome's download (save dialog or Downloads folder) and an import on another PC or profile, the install and update steps of the README, and the Korean and English text.

## Commit order

Each commit passes the fast tests, the machine checks and the build.

1. This design doc.
2. Decision entries; AGENTS.md section 11 path and its translation; `.gitignore` patterns.
3. src/storage/backup.ts, the format-v1 fixture and their tests.
4. Options page backup section: src/options/backup.ts, page, messages, errors mapping, version footer; unit and slow tests.
5. Version 0.1.0 and its test, README.md, docs/release-checklist.md, tools/repro/check-page.mjs, roadmap row 6 done.
6. Review fixes.

## Open decisions

### 1. What an import does

- Recommendation: replace all settings and the whole exception list, after a preview of the changes and a confirmation.
- Other options: (a) replace settings and merge the exception lists; (b) choose per import between replacing and merging; (c) replace without a preview.
- What changes: with merging, exceptions only on the target PC stay, the import can exceed the 1000-entry limit and must be refused or cut then, and removed entries never show in the preview; choosing per import adds a second button, a second preview and their tests; without a preview, a wrong file silently replaces the list.
- Rests on: the roadmap's use (moving settings to another PC, restoring after a loss), where replacing gives back exactly what was exported. Sharing an exception list between colleagues, where merging helps, is an assumption about later use and fits a later "import exceptions only" feature better than a mode of restore.

### 2. A file of a newer format version

- Recommendation: refuse it, saying to update the extension first.
- Other option: import the fields this build knows and drop the rest.
- What changes: partial import could misread a field whose meaning changed in the newer format, and silently drops settings the user exported.
- Rests on: the same rule task 1 applies to newer stored data (D-018).

### 3. Wrong or missing fields in the file

- Recommendation: refuse the whole file, naming the first wrong field or entry; ignore unknown fields.
- Other option: repair field by field with defaults, as reading storage does, and report what was replaced.
- What changes: repair imports a state the user never saw (a default style, a list without the bad entries) and needs a repair report in the preview; refusal needs a hand edit or a new export.
- Rests on: verified behavior of the gate (`replace` already refuses incomplete settings and bad entries); the rest is reasoning.

### 4. File format version and storage schema version

- Recommendation: a separate `formatVersion` in the file, starting at 1, with its own migrations and fixture.
- Other option: the file carries the storage `schemaVersion` and import reuses the storage migrations.
- What changes: one shared number would force a storage schema bump (which locks older builds out of writing, D-018) for a file-only change, and refuse files from a newer build even when only internal stored fields changed; separate numbers cost a second migration chain.
- Rests on: reasoning about future changes; nothing yet needs a migration.

### 5. File name and how the file is saved

- Recommendation: `image-veil-backup-YYYY-MM-DD.json`, downloaded from the options page through a `blob:` link, with no new permission; `.gitignore` gets `image-veil-backup*.json`.
- Other options: (a) the `downloads` permission and `chrome.downloads.download`; (b) `showSaveFilePicker`, which always opens a native save dialog; (c) a name with the time as well.
- What changes: (a) touches `permissions`, a section 11 field, and adds an install-time change for every user for no gain over the link; (b) always asks where to save, but its dialog cannot be driven by the slow tests and it needs a fallback where it is missing; (c) avoids Chrome's ` (1)` suffix for several exports a day.
- Rests on: probe (the blob link downloads with no permission); the dialog-or-Downloads behavior follows a Chrome setting and is an assumption.

### 6. First-release version

- Recommendation: 0.1.0.
- Other option: 1.0.0.
- What changes: 1.0.0 signals a finished product; 0.x leaves room for changes after colleagues' first use, and the later move to the Web Store can take 1.0.0.
- Rests on: the roadmap (first release for the author and a few colleagues, store later).

### 7. How colleagues get it

- Recommendation: the author zips dist/ and hands it over; the README covers both building from the repository and installing from the zip.
- Other option: each colleague clones the repository and builds.
- What changes: building needs Node, Git and access to the private repository on every PC, and updates become `git pull` and a build; a zip needs nothing but Chrome, and updates depend on the author sending a new zip and the colleague unzipping it over the same folder.
- Rests on: an assumption that colleagues do not all have Node and repository access.

### 8. README language

- Recommendation: Korean, with the release checklist in Korean too.
- Other options: English with a Korean translation; English only.
- What changes: an English original adds a translation pair to keep in step; Korean only fits the readers, who use the Korean UI (the reference message list).
- Rests on: an assumption that every reader reads Korean.

### 9. Manifest `key`

- Recommendation: no key; settings survive updates in the same folder, and the README says to export before moving the folder.
- Other option: a fixed public key in the manifest, so the ID stays the same in any folder and on every PC.
- What changes: with a key, moving or re-unzipping to a new folder keeps settings and a second folder cannot run beside the first; but adding it changes the ID of installs that exist now, so their current settings are left behind once (before any backup exists in them), and the Web Store assigns its own key later anyway.
- Rests on: probe (path-derived ID, same path keeps storage, a key keeps the ID across folders); that "Load unpacked" behaves like the probe's command-line load is an assumption.
