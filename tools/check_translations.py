#!/usr/bin/env python3
"""Structure check between the English originals and their Korean translations.

The originals are the conventions, the README and the release checklist. The
English files are authoritative; the translations in docs/ko/ must keep the
same headings and the same number of list items per section, so a rule added to
or removed from one side without the other fails here.
"""

import argparse
import re
import sys
import time
from pathlib import Path

TRANSLATION_DIR = "docs/ko"
SUFFIX = ".ko.md"
ORIGINALS = ["AGENTS.md", "docs/guides/*.md", "README.md", "docs/release-checklist.md"]

HEADING = re.compile(r"^(#{1,6})\s")
LIST_ITEM = re.compile(r"^\s*(?:[-*+]|\d+\.)\s")


def translation_path(root, original):
    rel = original.relative_to(root)
    if rel.parts[0] == "docs":
        rel = Path(*rel.parts[1:])
    return root / TRANSLATION_DIR / rel.with_name(rel.stem + SUFFIX)


def outline(path):
    sections = [["(preamble)", 0, 0]]
    in_fence = False
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        heading = HEADING.match(line)
        if heading:
            sections.append([line.strip(), len(heading.group(1)), 0])
        elif LIST_ITEM.match(line):
            sections[-1][2] += 1
    return sections


def compare(original, translation):
    a, b = outline(original), outline(translation)
    if len(a) != len(b):
        return [f"{original.name}: {len(a) - 1} headings, translation has {len(b) - 1}"]
    failures = []
    for (title, level, items), (t_title, t_level, t_items) in zip(a, b):
        if level != t_level:
            failures.append(f"{original.name}: heading level differs at '{title}' / '{t_title}'")
        elif items != t_items:
            failures.append(f"{original.name}: '{title}' has {items} list items, translation '{t_title}' has {t_items}")
    return failures


def check(root):
    failures = []
    originals = sorted({p for pattern in ORIGINALS for p in root.glob(pattern) if p.is_file()})
    expected = set()
    for original in originals:
        translation = translation_path(root, original)
        expected.add(translation)
        if not translation.is_file():
            failures.append(f"{original.relative_to(root)}: translation {translation.relative_to(root)} missing")
            continue
        failures.extend(compare(original, translation))
    for orphan in sorted(set((root / TRANSLATION_DIR).rglob("*" + SUFFIX)) - expected):
        failures.append(f"{orphan.relative_to(root)}: no English original")
    return failures, len(originals)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="repository root to check")
    args = parser.parse_args()

    start = time.perf_counter()
    failures, pairs = check(args.root)
    elapsed_ms = (time.perf_counter() - start) * 1000

    for failure in failures:
        print(f"FAIL {failure}")
    status = "FAIL" if failures else "OK"
    print(f"check_translations: {status} ({pairs} pairs) in {elapsed_ms:.0f} ms")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
