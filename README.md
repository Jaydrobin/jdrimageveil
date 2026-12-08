# Image Veil

한국어: [docs/ko/README.ko.md](docs/ko/README.ko.md)

Image Veil is a desktop Chrome extension that covers the images and videos of web pages with a broken-image icon, a blur or a solid fill, so that a screen in an open office draws less attention. Text stays as it is, small icons stay visible, and holding Alt over a covered image shows it for a moment.

Version 0.1.0 is the first release, installed by hand ("Load unpacked"); it is not on the Chrome Web Store.

## What it hides and what it leaves

- Hidden from the moment a page starts to draw: images (img, picture), image buttons, videos and their posters, CSS background images, and the same inside shadow roots.
- Left shown: small icons up to the size set in the options (48 px by default), gradients, canvas and svg drawings such as charts and maps, and everything inside frames from another site.
- Not running at all: Chrome's own pages (chrome://, the Web Store) and, until you allow it, files opened from your disk (file://).
- Nothing leaves your PC: the extension sends no network requests, and its settings stay in this Chrome profile.

## Install from the repository

For anyone with access to this repository and Node.js (^22.12, ^24 or >=26).

1. Get the code: `git clone` this repository, or download it, into a folder that will stay where it is.
2. In that folder, run `npm ci`, then `npm run build`. The extension is written to the `dist` folder.
3. Open `chrome://extensions` in Chrome and turn on "Developer mode" (top right).
4. Click "Load unpacked" and choose the `dist` folder.
5. Pin Image Veil from the puzzle-piece menu of the toolbar, so its button and badge stay visible.

## Install from a zip

For colleagues who got a file such as `image-veil-0.1.0.zip` from the author.

1. Unzip it, find the folder that holds `manifest.json`, and move that folder to a place where it will stay, renamed for example to `Documents\ImageVeil` on Windows or `~/Documents/ImageVeil` on macOS.
2. Open `chrome://extensions` and turn on "Developer mode".
3. Click "Load unpacked" and choose that folder (the one that holds `manifest.json`).
4. Pin Image Veil from the puzzle-piece menu of the toolbar.

Chrome knows the extension by the folder it was loaded from: loading it from another folder later makes a new extension with empty settings. Keep the folder where it is.

## First steps

- The toolbar button opens the popup: add the current site to the exceptions with one click, turn hiding off everywhere, or pause it in the current tab.
- The options page ("Settings" at the top of the popup, or "Details" → "Extension options" in `chrome://extensions`) sets the hiding style, blur strength, fill color, small-icon limit, preview key and the exception list.
- Shortcuts: Alt+Shift+H turns hiding on and off everywhere, Alt+Shift+J pauses the current tab (Control+Shift on macOS). If a shortcut does nothing, another program or extension may own it; set your own at `chrome://extensions/shortcuts`.
- To cover images in files opened from your disk, turn on "Allow access to file URLs" in the extension's "Details".
- The badge on the button shows OFF while hiding is off everywhere and II in a paused tab.

## Update

Settings stay as long as the extension keeps its folder. Export a backup first anyway (next section).

- From the repository: run `git pull`, `npm ci` and `npm run build`, then click the reload arrow on the Image Veil card in `chrome://extensions`.
- From a zip: unzip the new version anywhere, delete everything inside the folder Chrome loads (the one with `manifest.json`), copy into it everything from the new version's folder that holds `manifest.json`, then click the reload arrow. The folder itself stays where it is, with the same name.
- Do not load a second folder next to the first: both copies would run, and the new one starts with empty settings.
- Pages opened before the update keep the old version until you reload them.

## Back up and restore settings

- Export: options page → "Settings backup" → "Export settings". Chrome saves a file named `image-veil-backup-YYYY-MM-DD.json`, asking where if "Ask where to save each file" is on, otherwise in the Downloads folder.
- Import: on the other PC or profile, "Import from a file" and choose the file. The page shows what will change, and only "Import and replace" applies it. Importing replaces all settings and the whole exception list; a file that is damaged, incomplete or from a newer version is refused and changes nothing.
- Export before updating, before moving the extension's folder, and before setting up another PC.
- The file holds your exception sites, which can include addresses of in-house systems. Keep it on your PC and share it with care.
- Removing the extension from Chrome deletes its settings; only a backup file brings them back.

## For the author: making the zip for colleagues

1. Run `npm ci` and `npm run build` on the commit to hand out.
2. Zip the `dist` folder (Windows: right-click → "Send to" → "Compressed (zipped) folder"; macOS: right-click → "Compress") and name the zip after the version, for example `image-veil-0.1.0.zip`.
3. Send it with a link to this README's install and update sections.

Zipped builds (`image-veil-*.zip`) and exported backups (`image-veil-backup*.json`) are ignored by Git and must never be committed.

## Development

- Conventions for changing this repository: [AGENTS.md](AGENTS.md).
- Tests and checks: AGENTS.md section 10.
- Checking a build by hand in desktop Chrome: [docs/release-checklist.md](docs/release-checklist.md), with the local check page `npm run check-page`.
