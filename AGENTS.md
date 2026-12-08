# AGENTS.md

Writing conventions for the Image Veil repository. Follow this file in every task, whichever coding tool you use. Procedures used only for a particular grade or situation live in the guides under docs/guides/, and this file says when to read each one.

## 1. Order of authority

- First: the tests and the HEAD of main. Code and tests are the truth. The HEAD of main changes only when the user merges a PR.
- Second: this file and the guides under docs/guides/, docs/roadmap.md, the active entries in docs/decisions.md, and the user-approved design doc of the current task. All of these change only with user approval.
- Third: code comments.
- For reference only: PR descriptions, commit messages, and design docs of tasks already merged. They mix the discussion of the time with discarded decisions, so never treat them as grounds on their own.
- A commit on a task branch is a rollback point that passed the machine checks; it does not mean user approval. Uncommitted changes carry no authority.

## 2. Comments

- Write only what the code cannot tell: reasons, external constraints, workarounds (with a link to the related issue), and warnings about invariants that must not be broken.
- Do not write: descriptions of what the code does, change history, how the work came about ("as requested" and the like), TODOs without an issue link, or guesses about intent.
- Write comments in English, briefly.
- When you change code, fix or delete the comments it affects in the same commit.
- When a comment and the code disagree, do not align either one on your own; report it to the user.
- Never cite a comment as grounds for a change. The only grounds are tests, the user's requirements, active entries in docs/decisions.md, and approved design docs.

## 3. Decisions and documents

- docs/decisions.md is an index. Write one decision per line, within 200 characters, in the form `D-001 | 2026-10-30 | active | one-line decision | link`. In the link column put the PR if there is one; otherwise a commit hash or the path of the document that grounds it.
- If a decision does not fit in 200 characters, do not shorten it by dropping conditions. Split it into two decisions, or keep the scope on the line and move the details behind the link.
- The status is active or `superseded by D-xxx`, and only active entries bind. When a decision changes, do not append history to its line; add a new entry and mark the old one superseded.
- Write the reasons for a decision and the alternatives considered in the PR description. Open a PR only when the one index line is not enough to judge.
- Propose a new decision together with the task's other open decisions, the way principle 4 asks; once the user approves, add it to the index on the task branch. Never change the status of an existing line without user approval.
- Documents that describe the current shape of things, such as conventions and specifications, state only the current shape. History belongs to commits, PRs and decision entries.
- Do not create memos, progress logs or summary documents nobody asked for.

## 4. Tasks and branches

- One task gets one branch and one PR.
- Grade each task by risk and follow only that grade's procedure. When the grade is unclear, pick the lighter one.
  - Light: tasks that change only documents, conventions or test tooling. Make the change, commit, then open a PR.
  - Normal: app code changes that are not Risky. Implement, run the tests the change touches, then open a PR.
  - Risky: tasks that touch the stored data format, data loss, security or promises made to the outside, or that change a path listed in this file's "Risk-grade paths" section. Make docs/design/<task>.md, a design doc with every choice filled in with its recommendation, the first commit on the branch; get it approved the way described below, then implement, then go through the Risky-grade review of principle 5. Do not open a PR holding only the design doc, and do not add a design-review stage.
- How to ask: ask everything the user has to decide for a task at once. First fill the design doc (for grades without one, the plan in chat) with recommendations; in its closing "Open decisions" section give, for each choice, the recommendation, the other options, what changes depending on the pick, and whether the recommendation rests on verified facts or on assumptions. In chat, show the gist of the design doc and this section, then stop. Open decisions that come up during implementation are asked then, in the same form.
  - A choice whose answer splits the skeleton of the design (platform, server or no server, and the like) is asked on its own before writing the design doc. If you cannot tell whether it splits the skeleton, treat it as one that does.
  - When the user accepts the recommendation or picks one of the options offered, revise every affected part of the design doc as if it had been written with that choice from the start, then implement. If the answer goes in a direction that was not among the options, or the revision changes places not listed under "what changes depending on the pick", show the changed places and get approval once more.
  - After approval, delete the "Open decisions" section. Keep what was chosen in the body, and put the alternatives considered and the reasons in the PR description.
- Inside a task branch, commit without asking. Write commit messages in English, briefly, saying why rather than what.
- Without a user request, never rewrite main or history already pushed (no amend, rebase or force push).
- Document and convention changes that come up between tasks go in as the first commits of the next task branch; do not create a branch or PR for them alone.
- Fix defects found after a merge on the next task branch. Only when it cannot wait, such as data loss or a security problem, tell the user and fix it on a fix/ branch with its own PR.
- At the start of a task, check git status. If there are uncommitted changes, do not guess whose work they are; ask.
- When the user says the direction is wrong, do not argue from comments or records. If the user asks, go back to the last commit that was right and start again from there.
- When a user instruction conflicts with an active decision or an approved design doc, point out the conflict once and follow the user's choice. If the decision changes, propose updating the index.
- Judge the scope of a task by the purpose of the request, not its wording. Changes needed to achieve the purpose are in scope even when the request does not mention them. Do not make improvements unrelated to the purpose; list them as suggestions under "For the user to check" in the PR description.
- When a requirement is silent, fill choices that are easy to undo (layout, internal structure and the like) with a recommendation and proceed, and record that assumption under "For the user to check" in the PR description. Choices that are hard to undo (stored data format, promises made to the outside, security, paid external services) are asked before implementing, the way described above.
- If doing what was asked would cause a problem, or there is a better way, report that and why. Whether to go ahead as asked follows the easy-to-undo rule above.
- Add a new external dependency (package, external service, CDN) only with user approval, asked the way described above, and record it as a decision entry.

## 5. Verification

- The kind and amount of checking follow from the task grade and what the change does. Read docs/guides/verification-scope.md (the verification-scope guide) when you set the checking scope of a Normal or Risky task, judge a measurement, write a verification script, fix a failure found at a checking stage, review a Risky task, add or change tests, or run long tests.
- Set the completion criteria for this change; do not copy the criteria of an earlier task. For Normal and Risky tasks, write why you chose the checking scope in the design doc or the PR description.
- Split tests into fast tests and slow tests (tests that start processes, such as browser and E2E tests). Write the command that runs each set in full, and the command that runs one test file or scenario, in this file's "Commands and checks" section.
- Keep requirements as tests wherever possible. Never weaken or delete a test to make it pass or to save time. When the scope or conditions an existing test checks must change (deleting or merging, moving to slow tests, reducing data or repetitions, replacing a real dependency with a mock, sharing a fixture between tests, and the like), first ask, stating what will no longer be checked or will be checked later.
- Unmarked fixed waits in tests (sleep, fixed timeouts) are found by the machine checks in the "Commands and checks" section.
- Right before committing: look at the diff yourself with the machine checks and the pre-commit checklist ("Commands and checks" section). Run the fast tests and only the slow-test scenarios that touch what you changed.
- For Risky tasks, then do the completion review, the independent review and the handling of findings as the "Risky-grade review" section of the verification-scope guide says.
- When finding the cause of or fixing a failure found at a checking stage (right before committing, completion review, independent review, measurement or reproduction scripts), cap the effort even when the fix is the purpose of the task, and follow the "Fixing failures" section of the verification-scope guide. Attempts, and the total of measuring, reproducing and cause-finding combined, go up to the fix cap in the "Baseline values" of the verification-scope guide; if it is empty, two attempts, and a total up to the estimate you wrote in chat when starting the fix. If either is exceeded, stop and ask, bringing the numbers and the remaining options with a recommendation.
- Read docs/guides/browser-scripts.md (the browser-scripts guide) when you write or change scripts or slow tests that check web screens in a browser.

## 6. Sessions and PRs

- Continue a task and its follow-ups in one session. A long context is no reason to open a new session; open one only when the user decides to.
- In an execution environment that disappears after the work (a cloud container and the like), push the task branch at the end of every response.
- Open the PR after finishing the procedure of the task's grade. In the PR description write what changed and what the user should check; for Risky tasks, add the review summary. Do not split a response to wait for CI results; put checking CI under "For the user to check".
- If the tool or environment cannot push or open a PR, say so and show the branch name, PR title and description in chat, and leave the push and PR to the user.
- Never report anything you did not check as passing. Reports and PR descriptions separate what the authoring session checked from what the user needs to check.

## 7. Conventions and context

- The source of the conventions is this file and the guides under docs/guides/. Entry files for each tool (instruction files read by tools that do not read AGENTS.md on their own; the list is ENTRY_FILES in tools/check_size.py) hold only the instruction to read AGENTS.md, never rules. Even when a tool has its own features such as skills or rules, do not copy the guides into them.
- Korean translations of this file, the guides, README.md and docs/release-checklist.md live in docs/ko/ for people to read. The English files are authoritative. Change the matching translation in the same commit as the English file; tools/check_translations.py checks that each pair has the same headings and list items per section.
- Keep this file within the character limit written in the size test (tools/check_size.py). This limit and the index-line limit of principle 3 are checked by a fast test that counts Unicode characters, not bytes. The same test checks the character limit of the entry files and, for tools that read instruction files only up to a fixed number of bytes, that this file fits in those bytes. Changing a character limit weakens a test, so the user decides it.
- This file holds the rules that apply to every task (order of authority, prohibitions, invariants). Procedures used only for a particular grade or situation go in a guide at docs/guides/<name>.md, and this file gets one line saying when to read it, with its path.
- Adding a rule to the conventions (this file and the guides) is a decision. Add an index entry as principle 3 says, with the PR or issue of the incident or requirement that produced the rule in the link column. Apply the rule only to the grade or path where the incident happened, and if a test can prevent the same incident, add the test instead of the rule.
- Rules that cost a lot per task while no prevented incident is on record, and rules whose incident a test now guards, are candidates for deletion. A rule from an incident no test guards is not deleted but narrowed. Deleting or narrowing rules is a Light task, and its PR description lists the deleted rules and the narrowed rules.
- When moving facts stated in sentences to another file, attach to the PR description a table that gives, for each moved sentence, where the fact now lives: file and line, or an rg command that finds it. Never compress sentences or drop conditions to meet a limit.
- If this file exceeds its limit, reduce it in this order. First, turn rules that can move into tests or machine checks into a single line "X is checked by tests", but for each condition of the rule show a test that fails when it is broken, and keep any condition without such a test as a sentence. Next, move procedures used only for a particular grade or situation into guides. Next, delete the deletion candidates. If it still exceeds the limit, report that and wait for the user's judgment.
- If, during a task, a rule comes up that could only be added by exceeding the limit, do not stop the task. Put the rule's content into code and tests first, leave this file unchanged, and put the rule sentence and a reduction plan as a proposal under "For the user to check" in the PR description. Proposals the user approves go in as the first commits of the next task branch.
- Do not read large documents through; find the item with rg and read only that section.
- Run tests with summary output that details only failures. Before adopting that format, confirm that the names and errors of failing tests, and the total time of the fast tests, remain in the output.
- Exclude generated files, bundles and large data files from default searches with .rgignore, and leave checks inside them to tests. Use --no-ignore only when you deliberately search them.

## 8. Secrets and data

- Never put secrets such as API keys, passwords and tokens, or real user data, in the repository, logs, error messages or test fixtures.
- Fixtures use synthetic data only; block secret files and real-data file types with .gitignore. Even when the user hands over a real file, do not copy it into the repository.
- A committed secret stays in history even after the file is deleted, so if you find a secret or real data in the repository, tell the user before any other work.

## 9. Situational guides

- Read docs/guides/storage-design.md when deciding or changing the storage structure of user data.
- UI text is used only through keys of the message lists, and tests check that the lists match. Read docs/guides/i18n.md when creating or changing UI text or language handling.

## 10. Commands and checks

- Setup: `npm ci` (Node ^22.12, ^24 or >=26, as `engines` in package.json says).
- Build: `npm run build` writes the unpacked extension to dist/; load it from chrome://extensions with "Load unpacked".
- All fast tests: `python3 tools/check_size.py`, `python3 tools/check_translations.py`, `npm test`. Each prints its total time. Where `python3` is missing on Windows, use `py`.
- One fast test file: `npx vitest run <path/to/file.test.ts> --reporter=dot`
- All slow tests: `npm run test:slow` (builds dist/, then runs tests/browser/ in Playwright's Chromium, D-025). Once per machine: `npx playwright install chromium`, or set `IMAGE_VEIL_CHROMIUM` to a Chromium path.
- One slow-test scenario: `npm run build`, then `npx vitest run --config vitest.slow.config.ts tests/browser/<file>.test.ts -t "<scenario name>"`
- Machine checks and expected results: `npm run typecheck` exits 0 with no output; `python3 tools/check_code.py` prints `check_code: OK`.
- Check for unmarked fixed waits: tools/check_code.py flags setTimeout, setInterval, sleep, waitForTimeout and timers/promises in test files (`*.test.*`, `*.spec.*`, tests/) unless the same line carries the comment marker `fixed-wait: <reason>`.
- Pre-commit checklist:
  - The diff holds no secrets, real user data or real exported backup files.
  - Comments follow principle 2, and comments affected by the change are updated.
  - Changed English files that have a docs/ko/ translation have it changed in the same commit.
  - A new or changed dependency was approved and recorded as a decision entry, and package-lock.json changes with it.
  - A change to permissions, host_permissions, content_scripts, content_security_policy or web_accessible_resources in src/manifest.json makes the task Risky.
  - `npm run build` succeeds.

## 11. Risk-grade paths

Places where defects hide easily, and why.

- src/manifest.json permissions, host_permissions, content_scripts, content_security_policy and web_accessible_resources: they are the security promise users accept at install, and a widened permission or exposed resource is easy to miss in a diff.
- Storage code (src/storage/) and the export/import file format (src/storage/backup.ts): they touch the stored data format and data loss; data and backup files from earlier versions must keep opening.
- The page-hiding path of the content scripts (src/content/), including the CSS injected at document_start and the logic that exempts small icons or reveals on Alt+hover: a defect shows as an image exposed for a moment, depends on timing and page structure, and passes unit tests easily.
- Exception-list domain matching (src/storage/exceptions.ts): a wrong match turns hiding off on sites the user did not choose.

## 12. Repository invariants

- The extension sends no network requests and loads no remote code; everything it uses ships in the package (D-007). tools/check_code.py checks src/ for network APIs and remote URLs.
- Settings and the exception list stay in chrome.storage.local and never go to chrome.storage.sync or anywhere off the device (D-003). tools/check_code.py checks src/ for chrome.storage.sync.
- Only src/storage/ touches chrome.storage, and its writes run under one Web Lock from extension contexts (D-016). tools/check_code.py checks src/ for chrome.storage and navigator.locks outside src/storage/.
- Hide first: images and videos are hidden from document_start and revealed only once classified as exempt; an element whose classification is pending or failed stays hidden (D-008).
