# Settings storage and exception-domain matching (task 1)

Grade: Risky. It fixes the stored data format for the first time and builds the two places AGENTS.md section 11 lists as "Storage code and the export/import file format" and "Exception-list domain matching".

## Goal

One gate under src/storage/ through which the content scripts, popup, options page and backup read, write and watch the settings and the exception list, and pure functions that normalize exception entries and decide whether a page is an exception site. No UI and no runtime caller yet: task 2 is the first caller.

## Platform facts

Sources: the API reference comments shipped in @types/chrome 0.3.10 (generated from Chromium's API definitions), and a probe run in this container on Chromium 158.0.8127.88 with a throwaway unpacked extension (service worker, content script on a localhost page, extension page). developer.chrome.com does not resolve from this container, so the official page itself was not read.

| Fact | Status |
|---|---|
| storage.local quota is 10,485,760 bytes, counted as JSON of every value plus key length; ignored with unlimitedStorage; a write that would exceed it fails at once with a rejected promise | @types/chrome reference text |
| Content scripts can read storage.local by default; only storage.session is limited to trusted contexts until setAccessLevel is called | @types/chrome reference text; probe: a content script read the value |
| storage.onChanged fires in content scripts with oldValue and newValue per key | probe |
| One set() with two keys fires one onChanged event carrying both keys | probe |
| The "storage" permission is required for chrome.storage | @types/chrome reference text ("Permissions: storage") |
| Web Locks taken in the service worker block the same lock name in an extension page, and do not block it in a web page | probe |
| One set() call with several keys is applied atomically | assumption (the single change event suggests it) |
| storage.local is deleted when the extension is removed, and clearing cookies, cache or site data of websites does not touch it | assumption; the roadmap accepts loss on removal or profile reset because the backup file restores it |
| Chrome's URL parser differs from Node's on a few hosts: Chrome encodes `*` as `%2A`, and accepts `xn--` and `xn--a.com` where Node throws | probe in both |

## Stored format

All data lives under one key, `imageVeil`, in chrome.storage.local (D-003):

```json
{
  "schemaVersion": 1,
  "revision": 7,
  "settings": {
    "enabled": true,
    "style": "brokenIcon",
    "blurPx": 20,
    "solidColor": "#9e9e9e",
    "backgroundColor": "#eeeeee",
    "iconExemption": true,
    "iconMaxPx": 48,
    "previewKey": "alt"
  },
  "exceptions": ["mail.example.com", "*.corp.example.com"]
}
```

| Field | Values | Default |
|---|---|---|
| schemaVersion | positive integer; this build writes 1 | 1 |
| revision | non-negative safe integer, +1 on every write | 0 when nothing is stored |
| enabled | boolean: global hiding on or off | true |
| style | "brokenIcon", "blur", "solid" | "brokenIcon" |
| blurPx | integer 1 to 100 (CSS px of blur radius) | 20 |
| solidColor | "#rrggbb", stored lowercase | "#9e9e9e" |
| backgroundColor | "#rrggbb", stored lowercase | "#eeeeee" |
| iconExemption | boolean: small icons are released | true |
| iconMaxPx | integer 1 to 512 (CSS px); task 2 defines how it applies to an element's width and height | 48 |
| previewKey | "alt", "ctrl", "shift" | "alt" |
| exceptions | at most 1000 normalized entries, no duplicates, in the order they were added | [] |

Per-tab pause is not stored here (task 5).

A few hundred entries take tens of KB, far below the quota, so every write rewrites the whole value.

## Exception entries and matching

An entry is one of:

- an exact host: `mail.example.com`, `localhost`, `intranet`, `192.168.0.10`, `[::1]`. It matches that host only.
- a wildcard: `*.example.com`. It matches `example.com` and every host under it. The part after `*.` needs at least two labels and must not be an IP address, so `*.com`, `*.localhost` and `*.10.0.0.1` are refused.

Normalization (`normalizeExceptionInput`, used by the options page and by the gate when writing and reading):

- Trim spaces. Empty input is refused.
- Input containing `://` is read as a URL: only http and https are accepted, and its host becomes an exact entry.
- Otherwise an optional `*.` prefix is split off, and the rest is parsed as the host of `http://<rest>/`. The input is refused if it carries anything besides a host: a path, query, fragment, user name, password or port.
- The URL API lowercases, turns Unicode into punycode (`Bücher.example` → `xn--bcher-kva.example`), maps full-width dots, decodes percent escapes and canonicalizes IPv4 and IPv6 (`0x7f.1` → `127.0.0.1`, `[0:0::1]` → `[::1]`).
- Done by hand: one trailing dot is removed (`example.com.` → `example.com`); a host with an empty label (`a..b`, `example.com..`) is refused; `*` is never passed to the URL parser, because Chrome and Node treat it differently.
- `www.` is kept. Stripping it would widen `www.example.com` to every subdomain of `example.com`.
- Failures carry a reason code (`empty`, `invalid`, `not-http`, `not-host-only`, `wildcard-too-broad`, `wildcard-ip`) that task 5 maps to i18n messages.

Page judgment (`compileExceptions(entries)` returns a matcher; `matcher.matches(url)`):

- Only http and https URLs are judged. Every other URL (file:, blob:, data:, about:, chrome:, empty strings, strings that do not parse) is not an exception, so hiding stays on (D-008).
- The page host goes through the same normalization (lowercase, punycode, trailing dot removed). The port is ignored: an entry covers every port of its host.
- Exact entries are a set lookup. Wildcards are checked by walking up the host label by label (`a.b.example.com`, `b.example.com`, `example.com`), so a match always ends on a label boundary: `notexample.com`, `evil-example.com` and `example.com.evil.net` never match `*.example.com`. IP hosts are checked against exact entries only.
- Entries that are not in normalized form are skipped, so a damaged list can only lose matches, never add them.

One-click add (`exceptionEntryForUrl(url)`, for the popup in task 5) returns the exact host of an http or https page and null otherwise.

Because the page URL and the stored entries are both normalized by the same browser's URL parser, the Node/Chrome differences above cannot create a match in the browser. Backup files moving between PCs go through the same normalization on import (task 6).

## The gate

```ts
createStore(deps): Store          // deps: storage area, onChanged event, lock manager, whether this is an extension context
defaultStore(): Store             // binds chrome.storage.local, chrome.storage.onChanged and navigator.locks

interface Store {
  read(): Promise<Snapshot>;
  watch(listener: (snapshot: Snapshot) => void): () => void;
  updateSettings(patch: Partial<Settings>): Promise<Snapshot>;
  addException(input: string): Promise<Snapshot>;
  removeException(entry: string): Promise<Snapshot>;
  replace(data: { settings: Settings; exceptions: string[] }, options: { expectedRevision: number }): Promise<Snapshot>;
}

interface Snapshot {
  revision: number;
  settings: Settings;
  exceptions: string[];
  status: "empty" | "ok" | "repaired" | "migrated" | "unreadable" | "newer";
}
```

Reading (`readStored(raw)`, a pure function in schema.ts, used by `read` and `watch`):

- Nothing stored: defaults, status `empty`, revision 0.
- schemaVersion older than this build: run the migrations in order in memory, status `migrated`. The migrated form is written on the next write. Migrations already shipped are never changed.
- schemaVersion 1: each field is checked on its own. A field with a wrong type or out of range takes its default; an exception entry that fails normalization or repeats is dropped; entries past 1000 are dropped; unknown fields are dropped. Status `repaired` if anything was replaced or dropped. Storage is not touched by reading.
- schemaVersion newer than this build: defaults, status `newer`. Writes are refused with `newer-schema`, so going back to an older build never overwrites data a newer build wrote.
- Value not an object, or schemaVersion missing or not a positive integer: defaults, status `unreadable`. The next write first keeps the raw value under the key `imageVeil.unreadable` in the same set() call, then writes fresh data.

Defaults keep hiding on and the exception list empty, the safe direction under D-008.

Writing:

- Only extension contexts write (popup, options page, service worker). A call from any other context (a content script runs with the page's origin) fails with `not-extension-context`.
- Every write runs inside the Web Lock `imageVeil.storage`, held across get, change and set, so writes from the popup, the options page, two windows and the service worker run one after another and never lose each other's changes. Content scripts only read, so the page-origin scope of their locks does not matter.
- Inside the lock the gate reads the stored value, applies the operation to the latest data, validates the result, writes it with revision +1, and returns the new snapshot.
- `updateSettings`, `addException` and `removeException` apply to the latest data, so a stale screen cannot overwrite a field it did not change. `addException` of an entry already present and `removeException` of an absent entry write nothing.
- `replace` (for import in task 6) writes whole data only if the stored revision equals `expectedRevision`; otherwise it fails with `stale-revision` and writes nothing.
- An invalid patch value fails with `invalid-value`; an add past 1000 entries fails with `too-many-exceptions`; a quota failure is passed on as `write-failed`. A failed write changes nothing.

Watching:

- `watch` subscribes to onChanged first, then reads, and calls the listener with the initial snapshot and with every later change of `imageVeil`. A snapshot whose revision is not higher than the last one delivered is dropped, so a slow initial read cannot replace a newer change. Removal of the key is always delivered (as defaults).
- Changes to other keys and other storage areas are ignored. The returned function unsubscribes.

## Files

- src/storage/exceptions.ts: normalization, one-click entry, matcher. Pure.
- src/storage/schema.ts: types, defaults, ranges, `readStored`, migrations. Pure.
- src/storage/store.ts: the gate.
- Tests next to each file (`*.test.ts`).
- tests/fakes/chrome-storage.ts: in-memory storage area (values copied through JSON as Chrome serializes them, atomic multi-key set, onChanged with oldValue and newValue) and an in-process lock manager. tsconfig.json includes tests/.
- tests/fixtures/storage/schema-v1.json: synthetic schema version 1 data; later migrations must keep opening it.
- tools/check_code.py: fails when `chrome.storage` or `navigator.locks` appear in src/ outside src/storage/. AGENTS.md section 12 gets one line naming that check, with its Korean translation.

src/manifest.json is not changed. The "storage" permission is added by task 2, the first caller. The bundle does not change either: no entry imports src/storage/ yet.

## Verification

Completion criteria and why this scope:

- Unit tests, storage: empty storage gives defaults; each field with a wrong type and out of range falls back alone; damaged root values (string, array, null, missing or invalid schemaVersion) give `unreadable` and leave storage untouched; a newer schemaVersion gives `newer` and refuses every write; the schema-v1 fixture opens to the expected snapshot; each write raises the revision by one; two stores sharing one fake area and lock manager run concurrent `addException` and `updateSettings` calls and both changes survive; `replace` with a stale revision fails and writes nothing; a write outside an extension context fails; the first write after `unreadable` keeps the raw value; `watch` delivers the initial snapshot and changes, drops an older revision, ignores other keys, and stops after unsubscribing.
- Unit tests, matching: a boundary table covering `example.com` against `notexample.com`, `evil-example.com`, `example.com.evil.net`, case, trailing dot, ports, IPv4, IPv6, punycode and Unicode forms, `www.`, single-label hosts, empty values, broken URLs and non-http schemes, each row with an expected result, and one test that no row in the table matches where it should not.
- Fast tests, `npm run typecheck`, `python3 tools/check_code.py` (plus a planted `chrome.storage` use outside src/storage/ in a copy outside the repository, to see the new check fail), `npm run build`.
- Rollback: main before this task has no code that reads storage (`git grep chrome.storage origin/main -- src` finds nothing), so data this branch writes is ignored and kept. A later build's data that this build meets is covered by the `newer` test. `dist/` built from this branch is compared with `dist/` built from main to show no runtime change ships.
- Not checked: screens and performance (no UI and no runtime caller; matching is a set lookup per host label). Cross-context locking and content-script onChanged in a real extension rest on the probe above; task 2 and task 5 exercise them in their local checks.
- Expected checking time: about 10 minutes.

## Commit order

Each commit passes the fast tests and machine checks.

1. This design doc.
2. Design doc revised with the approved choices; new decision entries in docs/decisions.md.
3. src/storage/exceptions.ts and its tests.
4. src/storage/schema.ts, the schema-v1 fixture and their tests.
5. tests/fakes/chrome-storage.ts, src/storage/store.ts and its tests, tsconfig.json.
6. tools/check_code.py gate check, AGENTS.md section 12 line and its translation.
7. docs/roadmap.md: task 1 row done, Findings column pointing to this doc.

## Open decisions

1. Storage key layout. Recommendation: one key `imageVeil` holding schemaVersion, revision, settings and exceptions. Other options: one key per setting plus one for the list; two keys, settings and exceptions. What changes: with one key every change notifies every tab with the whole value (tens of KB at most) and revision, version and data always come from one consistent read; split keys notify only what changed but need a revision and version per key or a rule for keeping them in step, and migrations span several keys. Overwrite range does not differ here because every write runs under the lock on the latest data (decision 2). Rests on: verified quota and single-event multi-key set; atomicity of multi-key set is an assumption.
2. Protection against concurrent writes. Recommendation: a Web Lock held across get, change and set in extension contexts, with field-level operations and a revision check for whole replacement. Other options: send every write to the service worker as a message and let it apply them one at a time; revision check only (read the revision, write only if unchanged). What changes: chrome.storage has no compare-and-set, so a revision check alone narrows the race but two writers can still read the same revision and one change is lost; the service-worker route works without locks but adds a message protocol and wakes the worker on every write; the lock route needs no protocol but only covers extension contexts, so content scripts must not write. Rests on: the probe (locks shared between service worker and extension page, not with web pages).
3. One-click unit. Recommendation: the current tab's exact host (`mail.example.com`). Other option: the registrable domain (`example.com`) via the Public Suffix List. What changes: the PSL means bundling a list of about 250 KB that goes stale without updates, or a new dependency with a decision entry; the exact host never releases more than the page the user is on, and covering a company's subdomains takes one typed wildcard entry. Rests on: verified facts (no network allowed, D-007).
4. Subdomains. Recommendation: chosen per entry, written into the string itself: `mail.example.com` exact, `*.example.com` for the domain and all its subdomains; one-click adds exact. Other options: every entry covers its subdomains; every entry is exact. What changes: covering subdomains always makes one click on `naver.com` also release `cafe.naver.com`, a site the user did not choose; exact-only makes in-house tools on many subdomains need one entry each; per entry costs a `*.` marker in the format and wildcard rules in validation. Rests on: the requirement that a wrong match must not turn hiding off on sites the user did not choose.
5. Special hosts. Recommendation: `www.` kept as part of the host; port ignored; IPv4 and IPv6 allowed as exact entries only; `localhost` and dotless in-house names allowed as exact entries only; file:, blob:, data:, about: and every other non-http scheme never an exception. Other options: strip `www.`; store a port and match it; allow wildcards on IPs and single labels; allow file pages by path. What changes: stripping `www.` with wildcards widens the match; matching ports splits `localhost:3000` and `localhost:8080` into two entries; single-label wildcards would let `*.com` turn hiding off everywhere; file pages have no host to hold an entry. Rests on: URL parser behavior verified in Chromium 158 and Node 22.
6. Defaults and choices. Recommendation: blur 20 px (1 to 100), solid #9e9e9e, background #eeeeee, small-icon limit 48 px (1 to 512) with the exemption on, preview key chosen from Alt, Ctrl and Shift with Alt as default, at most 1000 exception entries. Other options: other numbers and colors; Alt only. What changes: only first-run look and the options task 5 shows; changing a default later needs no migration, while removing a previewKey choice later does. Rests on: assumptions about typical icon sizes (16 to 48 px) and how strong a blur hides a thumbnail.
7. Damaged data and newer schema versions. Recommendation: run on defaults and leave storage untouched on read; refuse writes while the stored version is newer; on damaged root data let the next write proceed after keeping the raw value under `imageVeil.unreadable`. Other option: overwrite with defaults at once. What changes: overwriting loses data a newer build wrote as soon as the user goes back to an older build, and loses anything still recoverable by hand from damaged data; the recommendation keeps both, at the cost that a user on an older build cannot change settings until upgrading again. Rests on: verified facts about the format; how often downgrade happens is an assumption (manual unpacked installs, D-012).
8. When to add the "storage" permission. Recommendation: in task 2, together with the first caller. Other option: in this task. What changes: adding it now ships a permission nothing uses and makes this task touch the manifest risk path; adding it in task 2 keeps the permission next to the code that needs it, and this task ships no runtime change. Rests on: verified fact that the permission is required and that nothing calls the gate before task 2.
9. Proposed decision entries, to add once approved: one-key layout with schemaVersion and revision, migrate on read and persist on next write; only src/storage/ touches chrome.storage, writes under one Web Lock from extension contexts (checked by tools/check_code.py); exception entries are exact hosts or `*.` wildcards, one click adds the exact host, ports ignored, only http and https judged; newer or damaged data runs on defaults without being overwritten. Rests on: the choices above.
