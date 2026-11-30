"""List lines longer than the project's 100-column limit, the way a reviewer would count them.

Run from the repo root:

    python docs/plans/landing-benchmark-rsi-redesign/tools/check_line_length.py [path ...]

Read-only. With no arguments it checks the files the landing-page redesign touches. Comments are
included: the limit applies to the whole file.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
LIMIT = 100
DEFAULT_TARGETS = [
    "src/components/landing",
    "src/app/page.tsx",
    "src/app/globals.css",
    "src/i18n/messages/en/landing.ts",
    "src/i18n/messages/zh-CN/landing.ts",
    "tailwind.config.ts",
    "tests/unit/landing",
    "tests/ui/landing-showcase.test.tsx",
    "design/build-landing-assets.py",
]


def source_files(target: Path) -> list[Path]:
    if target.is_dir():
        return sorted(path for path in target.iterdir() if path.is_file())
    return [target] if target.exists() else []


def main(arguments: list[str]) -> int:
    targets = arguments or DEFAULT_TARGETS
    offenders: list[str] = []
    for name in targets:
        for path in source_files(ROOT / name):
            text = path.read_text(encoding="utf-8")
            for number, line in enumerate(text.split("\n"), start=1):
                if len(line.expandtabs(4)) > LIMIT:
                    offenders.append(f"{path.relative_to(ROOT)}:{number}: {len(line)} columns")
    for offender in offenders:
        print(offender)
    print(f"{len(offenders)} line(s) over {LIMIT} columns")
    return 1 if offenders else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
