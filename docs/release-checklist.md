# Release checklist

A check of every first-release feature in desktop Chrome, run by hand before a release is handed out. The automated tests run in a headless Chromium on Linux; this list covers what they cannot: real Chrome on Windows and macOS, native dialogs, real shortcuts, real websites, and installing and updating.

Record each result as pass, fail (with what you saw) or not checked, per operating system, in the release's PR description. A failure becomes a task of its own.

## Before you start

- Build the version under check (`npm ci`, `npm run build`) and load `dist/` with "Load unpacked", following README.md.
- Start the local check page with `npm run check-page` and open the address it prints (`http://localhost:8765/`). Each case on it says what you should see.
- Unless an item says otherwise, start from the default settings: the options page shows the broken-image style, small icons left shown up to 48 px, Alt as the preview key and no exception sites.
- Use a second Chrome profile (or a second PC) for the backup items.

## 1. Automatic hiding and no early exposure

| # | Steps | Expected |
|---|---|---|
| 1.1 | Open the check page; look at cases 1, 2 and 7 | Images, the image button, the video and its poster, and the image in the same-site frame are covered; the image in the cross-site frame is shown |
| 1.2 | Reload the check page several times, and open a news site and an image search in new tabs | No large image shows, even for an instant, before it is covered; case 2 stays covered while it loads |
| 1.3 | Look at case 5 of the check page | The image and the background in all four shadow-root boxes are covered, the late one too |
| 1.4 | Press "Add images" in case 6 a few times | Each new image, background and shadow-root image is covered as it appears |
| 1.5 | Scroll a long page with lazy-loaded images (a news front page, a shopping list) | Images that load while scrolling are covered |

## 2. Small icons

| # | Steps | Expected |
|---|---|---|
| 2.1 | Look at case 3 of the check page | 16, 24 and 48 px are shown; 49 and 64 px are covered |
| 2.2 | Set the size limit to 16 in the options, then look at case 3 again without reloading | Only 16 px is shown |
| 2.3 | Turn "Don't hide small icons" off | Every icon in case 3 is covered; turning it back on shows them again |
| 2.4 | Browse a site with menus and buttons (a web mail, a portal) | Menu and button icons and small logos stay visible |

## 3. Background images

| # | Steps | Expected |
|---|---|---|
| 3.1 | Look at case 4 of the check page | The hero photo and the card photo are covered and their text stays readable; the 24 px sprite and the gradient bar are shown |
| 3.2 | Open a site with a large photo behind a headline | The photo is covered, the headline is readable |

## 4. Hiding styles

| # | Steps | Expected |
|---|---|---|
| 4.1 | Keep the check page open, choose "Blur" in the options | The open page changes to blur at once, without reloading |
| 4.2 | Move the blur strength slider and release it | The blur changes once on release, to the chosen strength |
| 4.3 | Choose "Solid color", pick a color in the color picker and close it | Covered areas take the chosen color; "Reset" returns to gray |
| 4.4 | Choose "Broken-image icon" | The icon style is back |

## 5. Preview (Alt + hover)

| # | Steps | Expected |
|---|---|---|
| 5.1 | Hold Alt and point at the large image of case 1 | Only that image shows clearly |
| 5.2 | Release Alt, or move the pointer off the image | It is covered again |
| 5.3 | Hold Alt over a video poster and over the hero background | Each shows while held |
| 5.4 | Choose Ctrl as the preview key in the options, then try Alt and Ctrl | Only Ctrl previews |
| 5.5 | Hold Alt and switch to another window (Alt+Tab, Command+Tab) and back | Nothing stays revealed |

## 6. Exception sites

| # | Steps | Expected |
|---|---|---|
| 6.1 | On a site, open the popup and press "Add this site as an exception" | That tab shows images at once; other sites stay covered |
| 6.2 | Press "Remove from exceptions" in the popup | The site is covered again at once |
| 6.3 | In the options, add `*.` plus a site's domain, then open a subdomain of it | Images show on the domain and its subdomains; the popup names the wildcard entry and links to the options |
| 6.4 | Type an invalid entry (`*.com`, a path, a port) | A message explains why; nothing is added |

## 7. Pause, shortcuts and badge

| # | Steps | Expected |
|---|---|---|
| 7.1 | Turn "Hide everywhere" off in the popup | Every open tab shows images; the badge shows the off text on every tab |
| 7.2 | Press Alt+Shift+H (Control+Shift+H on macOS) twice | Hiding goes off and on everywhere, with the badge |
| 7.3 | Pause the current tab in the popup | Only that tab shows images; its badge shows the pause text |
| 7.4 | In the paused tab, reload and follow a link on the same host | It stays paused |
| 7.5 | In the paused tab, go to another host | Images are covered again; the pause badge is gone |
| 7.6 | Pause a tab with Alt+Shift+J (Control+Shift+J on macOS), then restart Chrome | After the restart the tab is covered again |
| 7.7 | Open `chrome://extensions/shortcuts` | Both commands are listed with their keys, or can be set there if another program owns a key |

## 8. Backup and restore

| # | Steps | Expected |
|---|---|---|
| 8.1 | Change a few settings and add some exception sites; press "Export settings" | Chrome saves `image-veil-backup-YYYY-MM-DD.json` (asking where, or in Downloads); the page names the file |
| 8.2 | Open the file in a text editor | Readable JSON with the format version, every setting and the exception list |
| 8.3 | In a second profile or on another PC with the extension installed, press "Import from a file" and pick the file | A preview lists the settings and exception sites that would change; nothing changes yet |
| 8.4 | Press "Import and replace" | Settings and exceptions equal the exported ones; open tabs follow at once |
| 8.5 | Import a damaged copy: delete the `"blurPx"` line in the editor | A message names `blurPx` as missing; settings stay as they were |
| 8.6 | Pick a file, then change a setting in the popup before confirming | The preview updates to include the change before you confirm |

## 9. Install and update

| # | Steps | Expected |
|---|---|---|
| 9.1 | Install following README.md, on Windows and on macOS | The extension loads without errors on `chrome://extensions`; its icon shows in the toolbar |
| 9.2 | Change settings, rebuild (or replace the folder's files with the new version's, as README.md says), press reload | Settings are kept; the options page shows the new version |
| 9.3 | Look at the popup and the options page in Korean and in English Chrome | All text is in the browser's language; nothing is cut off or overlapping |

## 10. Work tools keep working

| # | Steps | Expected |
|---|---|---|
| 10.1 | Look at case 8 of the check page | The canvas chart and the svg chart are shown |
| 10.2 | Open an online map, a spreadsheet or dashboard with charts, and an online document editor | Maps, charts and documents can be used; only photos inside them are covered |
| 10.3 | Use the in-house tools you work with every day | They work; add them as exceptions where images are needed |
