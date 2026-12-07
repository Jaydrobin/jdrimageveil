# Verification scope guide

The starting point for setting the checking scope and completion criteria that fit a task's grade, reviewing Risky tasks, handling the running cost of tests and scripts, and fixing failures found at a checking stage. If you go wider or narrower than this guide, write why in the design doc or the PR description. When narrowing for time, follow the "Checking time" section.

## Checks by grade

- Task grades follow principle 4 of AGENTS.md.
- Light (documents, conventions, test tooling): fast tests.
- Normal: choose from below by what the change does.
  - Text only: fast tests (including the message-list match). For screens, look at one screen showing the changed text at the default width in "Baseline values".
  - Styles and static markup: fast tests. Look at the screens the changed selectors apply to, at the rule's boundary widths (just below and just above the boundary), in light and dark. For widths and screens that must not change, prove only "unchanged" with a pixel comparison against the baseline version. Do not measure performance.
  - Newly running code (event handlers, timers, observers and the like): in addition to the above, measure performance only in the actions where that code runs (main-thread long tasks, and frame intervals if needed).
  - Data paths, queries and bulk processing: in addition to the above, compare the time of the actions using that path against the baseline version.
  - The criterion for choosing is not the kind of code changed but whether the work done can grow. A change that touches a data path without growing the work (skipping, aligning a cache key, reading one more value) ends with one run each of that action on the baseline and new versions with small synthetic data, without widening to the flows that use that work.
- Risky: in addition to the applicable Normal checks, if the change alters a storage format or a promise made to the outside, add a test that opens data from the previous version and a rollback check. Then follow the "Risky-grade review" section.

## Conditions and verdicts

- Keep only the axes of conditions to check (screen, width, theme, data size, browser, storage state and the like) on which behavior actually diverges at the selectors and branches this diff touches, and write one line per axis saying why it is there. Do not copy an earlier task's matrix.
- Prove "unchanged" by pixel comparison of screenshots taken under the same conditions as the baseline version. Record unavoidable differences, such as animations, with their positions.
- Judge defects that reproduce only rarely, such as flicker, race conditions and timing, by deterministic indicators that give the same answer every time (object identity, state values, call counts), and keep that indicator as a test. Verdicts that count occurrences over repetitions (0 out of n) are only weak evidence, and are used only for one condition where the baseline version shows the reproduction. Counts of bad events in performance measurements are not part of this verdict and follow the "Performance measurement" section.
- Make test and check data synthetic, at the size the check needs. Only measurements of work proportional to the amount of data use a size at which that proportion shows; do not commit large data as files, and put the script that generates it at the reproduction and measurement tool location in "Baseline values".

## Performance measurement

- Set the verdict criteria (threshold and the definition of bad events) before measuring, write them in the design doc or the PR description, and do not change them after measuring. If "Baseline values" has a performance standard for this repository, use it; otherwise use the web-screen defaults below. For measurements without a default (time of a data path and the like), set the threshold before measuring.
- Measure only the actions in which the changed code actually runs. If the change grows work proportional to the amount of data, widen to the flows that use that work.
- Measure the baseline and new versions one run each in the same environment (the same computer or the same container), the same browser, the same data and the same order. If the environment changes, measure the baseline version again in that environment.
- Within one run, perform the action five times or more. Catch occasional stalls by repetitions within a run, not by adding runs.
- If the new version is at or below 80% of the threshold and the number of bad events (for example, tasks over 50 ms) did not grow over the baseline run, stop after the first run and write down only the numbers. Do not dig into the causes of passing numbers; leave any curiosity as one line in the PR description.
- Only when the threshold was not crossed but the margin above is missing, or the check failed, measure the baseline and new versions again, alternating. Re-measure at most two pairs; if it still fails, stop and ask the user. If the decision is to fix, follow the "Fixing failures" section.
- Do not add measurement globals or code to the app. Attach measurements through scripts injected into the page or through the DevTools protocol.
- Web-screen defaults: judge by main-thread long tasks (`longtask` in `PerformanceObserver`). It passes if the longest task is 100 ms or less or no longer than in the baseline run, and the number of tasks over 50 ms did not grow over the baseline run. Record the longest `long-animation-frame` value too, but do not use it for the verdict; use it only as a hint to tell whether layout or painting moved into script tasks (for example, `scrollIntoView` pulling layout in) (Chromium-based browsers only). For actions where frames matter, such as scrolling, also record the 95th percentile and the longest value of `requestAnimationFrame` intervals.
- What these rules miss: passing on a desktop or in a cloud container may differ on a phone, so put real-device checks under "For the user to check". Counts of bad events compare single runs, so they carry noise.

## Risky-grade review

- Completion review: after the pre-commit checks, review it yourself, with the task's changes (main...HEAD), the functions and paths they touch, and the grounding decisions and design doc as scope, and run the full test suite once.
- Independent review: after that, once, hand it to a reviewer who has not inherited the authoring session's conversation. If the tool supports subagents, hand it to a subagent barred from changing files; if not, show review instructions in chat and stop, so the user runs them in a separate session or another tool. The instructions give the commit range and the grounds to compare against (design doc sections, decision entries, convention sections), and not the authoring session's judgments or explanations. The reviewer changes no files, compares the changes against the grounds, runs the fast tests and machine checks, and if needed feeds boundary inputs from outside the repository. The reviewer does not run slow tests and raises findings that only slow tests could confirm as [presumed]. The authoring session and the reviewer never run slow tests at the same time.
- Handling findings: for code defects, write a reproducing test first, then fix. Try to reproduce [presumed] findings with one slow-test scenario touching that spot. Ask the user about findings that would require departing from the reference documents.
- A blocking finding is behavior that differs from the reference documents, has been reproduced, and was created by this task's scope. If you fixed blocking findings, run the full test suite once more. Never run the full test suite more than twice in one task.
- Do not review the same scope again. If work is later added within Risky scope, review the added scope once, but skip it for small changes covered by tests and write why. Adding review stages is the user's decision.
- Summarize the review results in the PR description: scope, counts by severity, commits that fixed them, areas confirmed clean, and findings not fixed with reasons. Do not copy the raw report or reply to each finding.

## Fixing failures

- This section applies when finding the cause of or fixing a failure found at a checking stage (right before committing, completion review, independent review, measurement or reproduction scripts): a test failure, a failed verdict, a reproduced finding, or a script failing repeatedly under the same condition. It applies even when the user has made the fix the task, and does not apply to the cycle of making tests fail and pass during implementation.
- One attempt is one cause hypothesis, the change that follows from it, and its check. A change that only alters a value under the same hypothesis is also a new attempt.
- The total is the number of runs and the time spent on measuring, reproducing and cause-finding combined, including runs made to look at logs or profiles and runs re-measured after a fix. For failures other than performance measurements, one test execution counts as one run. Estimate the total when starting to fix, and write it in chat.
- The caps on attempts and on the total are the fix cap in "Baseline values"; if that is empty, two attempts and the estimate written at the start. Stop if either is exceeded.
- When you stop, ask with the following: the numbers of the baseline run and the last run (for non-performance failures, the first and last failure output), the hypotheses tried and each result, and the remaining options (another hypothesis, adjusting the standard, reverting the change, moving it to a separate task) with a recommendation. If the user says to continue, count again from zero with the same caps.

## Scripts

- This section applies to both slow tests and reproduction, verification and measurement scripts. Scripts that check web screens in a browser also follow docs/guides/browser-scripts.md.
- Put reproduction and measurement scripts meant for reuse, and scripts that generate data, at the reproduction and measurement tool location in "Baseline values". That location does not mix with app code or release artifacts, and it saves rewriting scripts on another computer or in a new session. Keep one-off scripts and run artifacts (screenshots, measurements, logs) outside the repository.
- Put a time limit on every step (2 minutes by default). When it is exceeded, record the screen state at that moment (such as the text of an open dialog) and move on to the next step. When one step stalls, later steps can break in turn, so read results from the first failure.
- If a failure repeats twice in a row under the same condition, stop that condition and look for the cause following the "Fixing failures" section. Do not repeat it while waiting out time limits.
- Whatever you wait for, also watch whether an unexpected dialog or modal appeared in the meantime, and record its text immediately if one did.
- Send the browser close only once, wait only a few seconds for the reply, then end the process. Reject requests sent to a closed connection immediately.
- Run long scripts in the background, and record the time and intermediate results right away at every step so the results survive a timeout kill.
- Before the first run of a long script or batch, run it briefly with one condition (one width, one screen) to confirm it runs to the end.
- Start only one browser (temporary profile) or emulator at a time, and run all runs and conditions in turn on the one you started. Between runs, reset only the app state (for the web, storage, cookies, service workers and cache; for an emulator, the app data), and before the first run confirm once that the reset clears all state. Start a new one only when the startup itself is under check, when a setting fixed at startup differs between conditions, or when the process died.
- Start a new test server only in the same cases as above, and between runs return the server-side state (database, sessions) to the same starting state. When comparing baseline and new versions, keep both versions' servers running and open them alternately in the same browser. If there are settings whose behavior changes with the port (authentication redirect URLs, CORS allow-lists and the like), start the two versions on the same port, one after the other. When all runs are done, check that no browser or test-server processes remain, and clean them up.
- In an execution environment that disappears after the work (a cloud container and the like), write the numbers and check results to keep in the PR description.
- Report what an agent cannot check on screen (hidden tabs, offline mode and installation in a real browser, phones, native dialogs) separately under "For the user to check".

## Running cost

- This section applies when writing, changing or running fast tests, slow tests, and reproduction, verification and measurement scripts.
- Set time limits in the test runner for one fast test and one slow-test scenario, and make the fast tests print their total duration. Set each time limit from the time of the slowest test measured in the slower of the working environments (the user's computer, a cloud container), with a margin, and put environments not measured under "For the user to check".
- Treat failures caused by time limits like any other failure. Changing time limits and budgets is the user's decision.
- Tasks that add or change tests write the total time printed by the fast tests in the PR description.
- Run long test executions in the background with results kept in files, so that a tool's time limit never cuts them off and forces a rerun from the start. While a run is in progress, do not change the files it reads.
- Start only one slow test at a time, and when all runs and scenarios are done, clean up the browser and test-server processes.
- Compare the total time of the fast tests against the budget in "Baseline values", and do not rerun the baseline version to compare. If it exceeds the budget, do not stop the task; put reduction plans, each with what it would no longer check or would check later, under "For the user to check" in the PR description. Look for reduction plans in this order: removing fixed waits, reducing test data, moving to slow tests, merging or deleting tests.
- Tests and scripts wait for the very state the assertion checks, not for a state that holds earlier (an element appearing, a request going out). Tests that check that something does not happen or stays unchanged wait for a state that holds only after all processing that could produce the result is done (a completion marker or state value that changes after the response is handled), then assert.
- Do not use fixed waits (sleep, fixed timeouts). The only exceptions are when time itself is under check or measurement (debounce, timers, time-limit behavior, measurement over a fixed period) and when there is no state that holds only after all processing is done; on that line, add the marker defined by the machine checks (AGENTS.md "Commands and checks" section) and the reason as a comment. The machine checks find unmarked fixed waits.
- For tests whose waiting method changed, pick at least one per changed method, plant in a copy outside the repository the kind of defect that wait guarded against (a defect that appears late, a value that changes late) to see that it still fails, and run the changed original test five times to see that the results agree.

## Checking time

- For tasks that need performance measurements or verification scripts, estimate the rough time the checks and measurements will take, and write it in the design doc if there is one, otherwise in chat when starting the task.
- If it looks like the estimate will be exceeded, reduce what can be reduced within this guide (axes, repetitions, data size), proceed, and write what was reduced in the PR description. If fitting the estimate requires dropping a check this guide demands, do not proceed; ask first, with the check to drop and its risk.
- The effort spent fixing failures is not part of this estimate; it is counted separately against the estimate of the "Fixing failures" section, and when that estimate is exceeded, stop rather than continue with reductions.

## Baseline values

Values still marked (TBD) are filled by the first task that needs them.

- Default width and theme for screen checks: 1280x800, light (the viewport in tests/browser/harness.ts).
- Pixel comparison tool: Playwright screenshots decoded in a page canvas. tests/browser/harness.ts counts pixels by color inside boxes; tools/repro/compare-screens.mjs shoots the same synthetic pages with two unpacked builds and reports the count and bounding box of differing pixels per screen.
- Location of reproduction and measurement tools: tools/repro/ (outside src/, so never part of the build)
- Performance standard of this repository: none yet; the web-screen defaults in "Performance measurement" apply.
- Time budget for all fast tests: 20 seconds in total.
- Time limits (one fast test, one slow-test scenario): 5 seconds per fast test (`testTimeout` in vitest.config.ts); 20 seconds per slow-test scenario (`testTimeout` in vitest.slow.config.ts) 10 seconds per step (tests/browser/harness.ts) and 60 seconds for starting the browser (`hookTimeout`).
- Fix cap (attempts and total): 3 attempts, 20 runs and 40 minutes in total.
