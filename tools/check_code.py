#!/usr/bin/env python3
"""Machine checks over source and test files.

- Tests: fixed waits (sleep, fixed timeouts) need the marker `fixed-wait: <reason>`
  on the same line (verification-scope guide, "Running cost").
- Extension source: no network APIs, remote URLs or chrome.storage.sync
  (AGENTS.md "Repository invariants", D-003).
"""

import argparse
import re
import sys
import time
from pathlib import Path

WAIT_MARKER = "fixed-wait:"
FIXED_WAIT = re.compile(r"\b(setTimeout|setInterval|sleep|waitForTimeout)\s*\(|timers/promises")

SOURCE_SUFFIXES = {".ts", ".js", ".mjs", ".html", ".css", ".json"}
NETWORK = re.compile(r"\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts\s*\(|chrome\.storage\.sync")
REMOTE_URL = re.compile(r"(?:https?|wss?)://(?!www\.w3\.org/)")


def is_test(path, root):
    rel = path.relative_to(root)
    return rel.parts[0] == "tests" or ".test." in path.name or ".spec." in path.name


def scan(root):
    failures = []
    files = [p for p in (root / "src").rglob("*") if p.is_file()]
    files += [p for p in (root / "tests").rglob("*") if p.is_file()] if (root / "tests").is_dir() else []
    checked = 0
    for path in sorted(files):
        if path.suffix not in SOURCE_SUFFIXES:
            continue
        checked += 1
        test = is_test(path, root)
        rel = path.relative_to(root)
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            if test:
                if FIXED_WAIT.search(line) and WAIT_MARKER not in line:
                    failures.append(f"{rel}:{lineno}: fixed wait without '{WAIT_MARKER} <reason>': {line.strip()}")
            else:
                match = NETWORK.search(line) or REMOTE_URL.search(line)
                if match:
                    failures.append(f"{rel}:{lineno}: '{match.group(0)}' is not allowed in extension source (no network, local-only data): {line.strip()}")
    return failures, checked


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="repository root to check")
    args = parser.parse_args()

    start = time.perf_counter()
    failures, checked = scan(args.root)
    elapsed_ms = (time.perf_counter() - start) * 1000

    for failure in failures:
        print(f"FAIL {failure}")
    status = "FAIL" if failures else "OK"
    print(f"check_code: {status} ({checked} files) in {elapsed_ms:.0f} ms")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
