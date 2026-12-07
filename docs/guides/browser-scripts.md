# Browser scripts guide

The standard for writing or changing slow tests and reproduction, verification and measurement scripts that check web screens in a headless browser. General script principles, such as per-step time limits, stopping when failures repeat, reusing the started browser for all runs, watching for dialogs, shutdown, recording, and where scripts live, follow the "Scripts" section of docs/guides/verification-scope.md; waiting methods and scenario time limits follow the "Running cost" section of the same guide.

## User gestures and external services

- Evaluate calls that need a user gesture, such as popups (`window.open`) and the clipboard, as user gestures (`userGesture: true` in the DevTools protocol's `Runtime.evaluate`; real clicks in Playwright). If the app tries to open a popup without a user gesture, being blocked is correct, so test that path too.
- Imitate external services without changing app code or addresses: use a fake https server outside the app code (with a self-signed certificate made at run time) and the browser arguments `--host-resolver-rules=MAP <host> 127.0.0.1:<port>` and `--ignore-certificate-errors`. These arguments are fixed only at startup, so put in at once the mappings every run will need. Page-level request interception does not reach newly opened popups.
- For actions that involve a native file dialog (File System Access and the like), the script substitutes for it by injecting test code into the page (for example, replacing `showSaveFilePicker` with a function that returns an OPFS handle). Only actions where the dialog itself is under check go to user checks.

## Resetting between runs

- Reset between runs by opening a new browser context for each run (Playwright `browser.newContext()`, DevTools protocol `Target.createBrowserContext`). A new context can be opened only when the browser was started with a temporary profile (Playwright `chromium.launch()`), not when it was started with `launchPersistentContext`.
- If one context must be kept, clear it with `Storage.clearDataForOrigin` (target `all`) and `Network.clearBrowserCache`, then open the page again.

## Dialogs

- Find the dialogs and modals the app shows in the source with the rg command in "Baseline values", and decide from that result when they interrupt and how the script gets past them.
- Do not copy the list of dialogs into this guide. If a list is needed, keep it together with a test that checks it against the source.

## Tools and paths

- Scripts and helpers kept in the repository: if you use Playwright, add it as a dev dependency, with approval as principle 4 of AGENTS.md says, and record it as a decision entry. If you use only modules built into the runtime, keep a DevTools protocol helper, and put the general script principles into helper functions (a step runner, a run runner that resets state for each run, a wait that also watches for dialogs, close-once, a leftover-process check). Do not build the helper before actually writing a long browser script.
- One-off scripts kept outside the repository: use the tools in that session's environment. If Playwright or Chromium is preinstalled there, use it without adding a dependency to the repository.
- Never hard-code the browser path; take it from an environment variable or an argument. Make scripts and process cleanup work in every environment where the user actually works (the OS of the user's computer, a cloud container).

## Baseline values

Fill in once the tech stack and automation tools are decided.

- Tool for scripts and helpers kept in the repository: Playwright (`playwright` package, D-025) under Vitest (vitest.slow.config.ts); helpers in tests/browser/harness.ts.
- Environment variable for the browser path, and the default path per environment: `IMAGE_VEIL_CHROMIUM`, optional. Without it, Playwright's own Chromium (`npx playwright install chromium`); in a cloud container with preinstalled browsers, Playwright finds them through `PLAYWRIGHT_BROWSERS_PATH`.
- rg command that finds the app's dialogs and modals: `rg -n "alert\(|confirm\(|prompt\(|showModal\(|<dialog" src`
