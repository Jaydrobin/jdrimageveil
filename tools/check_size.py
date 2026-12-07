#!/usr/bin/env python3
"""Size limits for the instruction files read by coding tools.

Character limits count Unicode code points, not bytes, so Korean text is
measured the same way on every platform. Changing a limit weakens this test;
only the user decides it (AGENTS.md principle 7).
"""

import argparse
import sys
import time
from pathlib import Path

AGENTS_FILE = "AGENTS.md"
# Room for the sections still marked (TBD) to be filled, plus a margin.
AGENTS_MAX_CHARS = 20_000

DECISIONS_FILE = "docs/decisions.md"
DECISION_LINE_MAX_CHARS = 200

# Entry files for tools that do not read AGENTS.md on their own.
# Claude Code: CLAUDE.md with @-import, https://code.claude.com/docs/en/memory
# Gemini CLI: GEMINI.md with @-import, https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md
ENTRY_FILES = ["CLAUDE.md", "GEMINI.md"]
# Room for one import line or one sentence pointing to AGENTS.md, nothing more.
ENTRY_MAX_CHARS = 100

# Tools that read an instruction file only up to a fixed byte count:
# (tool name, max bytes, documentation URL stating the limit).
BYTE_LIMITS = []


def read_text(path):
    # Normalize newlines so a CRLF checkout counts the same as LF.
    return path.read_bytes().decode("utf-8").replace("\r\n", "\n")


def check(root):
    failures = []
    notes = []

    agents = root / AGENTS_FILE
    if not agents.is_file():
        failures.append(f"{AGENTS_FILE}: missing")
    else:
        chars = len(read_text(agents))
        notes.append(f"{AGENTS_FILE} {chars}/{AGENTS_MAX_CHARS} chars")
        if chars > AGENTS_MAX_CHARS:
            failures.append(f"{AGENTS_FILE}: {chars} chars > limit {AGENTS_MAX_CHARS}")
        size = agents.stat().st_size
        for tool, max_bytes, source in BYTE_LIMITS:
            notes.append(f"{AGENTS_FILE} {size}/{max_bytes} bytes ({tool})")
            if size > max_bytes:
                failures.append(f"{AGENTS_FILE}: {size} bytes > {tool} limit {max_bytes} ({source})")

    decisions = root / DECISIONS_FILE
    if not decisions.is_file():
        failures.append(f"{DECISIONS_FILE}: missing")
    else:
        count = 0
        for lineno, line in enumerate(read_text(decisions).split("\n"), start=1):
            if not line.startswith("D-"):
                continue
            count += 1
            if len(line) > DECISION_LINE_MAX_CHARS:
                failures.append(f"{DECISIONS_FILE}:{lineno}: {len(line)} chars > limit {DECISION_LINE_MAX_CHARS}: {line[:40]}...")
        notes.append(f"{count} decision lines")

    for name in ENTRY_FILES:
        entry = root / name
        if not entry.is_file():
            failures.append(f"{name}: listed in ENTRY_FILES but missing")
            continue
        chars = len(read_text(entry))
        if chars > ENTRY_MAX_CHARS:
            failures.append(f"{name}: {chars} chars > limit {ENTRY_MAX_CHARS}")

    return failures, notes


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="repository root to check")
    args = parser.parse_args()

    start = time.perf_counter()
    failures, notes = check(args.root)
    elapsed_ms = (time.perf_counter() - start) * 1000

    for failure in failures:
        print(f"FAIL {failure}")
    status = "FAIL" if failures else "OK"
    print(f"check_size: {status} ({'; '.join(notes)}) in {elapsed_ms:.0f} ms")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
