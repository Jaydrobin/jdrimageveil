# Image Veil roadmap

The product goal, the scope of the first release, and the order of the tasks that build it. It records the user's requirements for the first release; where it overlaps an active entry in docs/decisions.md, the entry binds.

## Purpose

Image Veil (이미지 베일) is a desktop Chrome extension that covers only the image and video areas of web pages, with a broken-image icon, a blur or a solid fill, so that working on the web in an office draws less attention from the people around.

It is for its author and a few colleagues who work in desktop Chrome where passers-by can see the monitor, such as an open-plan office or a shared office. They use it when opening outside web pages: researching references, checking news and articles, reading communities, following links. Small text cannot be read from a distance, but photos, thumbnails, background images and videos stand out at a glance. The burdens it removes are that images show first every time a new link opens, and that hiding has to be turned on by hand each time.

## First release

- Automatic hiding: with no action from the user, on every website, regular images (img, picture), CSS background images and videos (video and its thumbnail) appear hidden.
- No early exposure: hiding starts as the page begins to render and only small icons are released as exceptions, so that a large image showing for an instant is kept to a minimum.
- Automatic exemption of small UI icons: small icons in menus and buttons, and logos, are not hidden. The size limit for the exemption and whether the exemption is used are changed in the settings.
- Hiding style: broken-image icon (the default), blur or solid fill, with adjustable blur strength and solid and background colors.
- Deliberate preview: an image is shown clearly for a moment only while a chosen modifier key is held and the pointer is over it (Alt + hover).
- Exception sites (allowlist): the domains of sites that need no hiding, such as in-house work tools, are added and removed with one click in the popup.
- Instant pause: from the popup or a keyboard shortcut, hiding is turned off and on at once, either everywhere or for the current tab.
- Backup and restore: the hiding settings and the exception-site list are exported to a JSON file and imported on another PC.

## Later releases

- Inverted mode that hides only on registered sites.
- A different hiding style and strength per site.
- Public distribution on the Chrome Web Store with automatic updates.
- Browsers outside Chromium, such as Firefox and Safari.

## Out of scope

- Choosing what to hide by analyzing content (AI): model size, slower pages and the privacy cost of sending content out rule it out. What to hide is decided only by element type and size rules.
- Forcing hiding on canvas, complex svg, and the inside of cross-origin iframes: the risk of breaking work tools such as charts, maps and document editors is high, and cross-origin frames cannot be controlled consistently.
- An own server, accounts or cloud sync: visited and exception domains and the settings stay fully local and never leave the device.
- Mobile and browsers outside Chromium: the first release concentrates on a local install in desktop Chrome.
- Chrome Web Store review and listing, and promotional assets: the first release is for manual installation by the author and colleagues. Manifest V3 and the ban on remote code are kept so that a later move to the store stays possible.
- Blocking images at the network level: without the download the layout falls apart and a preview cannot show at once, so all hiding, the broken-image icon included, happens only when the page is displayed.

## Data

- Stored: global hiding on or off; hiding style, blur strength, solid and background colors; the size limit of the small-icon exemption and whether it is used; how preview is triggered; the list of exception-site domains.
- Size: a few KB to a few tens of KB, with at most a few hundred exception sites.
- Clearing cookies, cache or site data of ordinary websites does not affect it. Loss through removing the extension or resetting the profile is acceptable as long as a manual backup file can restore it.
- No automatic sync. Moving to another PC goes through an exported and imported file.
- Many tabs of one profile read the settings at the same time, and a change made in the popup or the options page reaches every open tab at once.
- Backup exports all settings and the exception list as one human-readable JSON file and imports it back.
- No personally identifying information or credentials are stored. The exception-domain list can reveal in-house system addresses and browsing habits, so it is treated as semi-sensitive and is never sent to an outside server or to Chrome account cloud storage.

## Left to tasks and decisions

This document does not settle the following. Each is settled in the design doc of the task named, or as a decision entry.

- Directory and file layout, and the detailed fields of src/manifest.json: each task, for the files and fields it adds.
- Settings schema, version field and migration rules: task 1. Backup file format: task 6.
- Popup and options page layout and wording, and the extension icon: task 5.
- The broken-image icon drawing and how each element type looks when hidden: task 2 for the default style on the elements it hides, task 3 for background images, task 4 for blur and solid fill.
- Preventing the early flash, and the performance control of MutationObserver (batching, throttling): task 2, and task 3 for background images.

Task splitting and order are set by the Tasks section below.

## References to check

| Source | What to check | Checked by | Findings |
|---|---|---|---|
| Chrome for Developers, Manifest V3 | chrome.storage.local quota and when its data is deleted | task 1, before implementing | docs/design/settings-and-exceptions.md |
| Chrome for Developers, Manifest V3 | permission model; how content scripts at document_start are injected | task 2, before implementing | docs/design/hide-first.md |
| Chrome Web Store program policies | review of the <all_urls> permission; privacy policy requirements | a later release, before moving to public distribution | not checked yet |

The task that checks a source writes the findings in its design doc and puts that path in the Findings column.

## Tasks

| # | Name | Expected grade | Depends on | Local | Status |
|---|---|---|---|---|---|
| 0 | Record the product plan and roadmap | Light | none | none | done |
| 1 | Settings storage and exception-domain matching | Risky | 0 | none | done |
| 2 | Hide first and release small icons | Risky | 1 | local check | done |
| 7 | Hide media inside shadow roots | Risky | 2 | local check | planned |
| 3 | Hide CSS background images | Risky | 2 | local check | planned |
| 4 | Hiding styles and Alt preview | Risky | 3 | local check | planned |
| 5 | Popup, options, pause and shortcuts | Risky | 2 (can run alongside 3 and 4) | local check | planned |
| 6 | Settings backup and first-release wrap-up | Risky | 1 to 5, 7 | local check | planned |

- The row order is the order of work. A number is a label: it does not change when the order changes or tasks are added.
- Grades are expected grades. Each task's session sets the grade again under AGENTS.md principle 4.
- Local: `local` means the work has to be done on the user's machine; `local check` means the work is done anywhere and the user checks the result in a local Chrome via "Load unpacked"; `none` means neither.
- Status is `planned` or `done`. Each task's PR changes its own row to `done` in the same PR.
- Features that depend on each other share one task, so that every merge leaves a usable state (never, for example, everything hidden including icons) and Risky-grade design approvals and independent reviews stay few.

### Task notes

- 1: Stores every setting listed under Data, with defaults, in chrome.storage.local (D-003), and lets every open tab learn of a change at once. Matches a page against the exception-domain list. No UI.
- 2: A content script hides img, picture and video with its poster from document_start (D-008), releases small icons under the configured size limit, and leaves exception sites and the globally-off state unhidden. Decides which inline svg counts as complex (D-009). As the first task that changes page behavior, it chooses the browser test tool as a decision entry and fills the slow-test lines of AGENTS.md section 10.
- 7: Hides img and video inside open and closed shadow roots, including roots attached after their host is inserted, with the size rule of task 2 (D-026).
- 3: Hides CSS background images, including those set or changed after load.
- 4: Adds the blur and solid-fill styles next to the broken-image icon, blur strength, solid and background colors, and the preview that shows one image while the chosen modifier key is held over it.
- 5: Popup with one-click add and remove of the current site's domain, global and current-tab pause, a keyboard shortcut for pause, and the options page. The options page gets controls for the settings that exist when task 5 merges; a task that merges later and adds a setting adds its control.
- 6: Exports and imports all settings and the exception list as one versioned JSON file. Wraps up the first release: installation instructions for colleagues and a check of every first-release feature together in a local Chrome.
