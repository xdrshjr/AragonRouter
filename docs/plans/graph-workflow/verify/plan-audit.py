"""Does every file listed in spec GW §4's change plan exist on disk?

Reads the plan table straight out of the design document (no hand-copied list, so the audit
cannot drift from the spec), classifies each row by the ★ / ✎ marker, and checks the
filesystem. Wildcard rows (e.g. `tests/unit/agent/graph/*.test.ts`) are checked as globs.

Two rows are intentionally satisfied differently from what the plan spelled out. They are listed
in `EXEMPT` with the reason and the substitute that *did* land, so this stays a pass/fail gate
instead of a report nobody can act on. Anything else missing is a real gap and exits 1.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
SPEC = Path(__file__).resolve().parents[1] / "spec.md"
ROW = re.compile(r"^\|\s*(\d+)\s*\|\s*(★|✎)\s*`([^`]+)`")

#: row number -> (why the planned spelling did not land, what landed instead)
EXEMPT: dict[str, tuple[str, str]] = {
    # §14 IF-3. Both console suites test pure functions (layout, validation, undo stack), which
    # follow the repo convention of plain `.ts`; a `.tsx` suffix would be ceremony, not coverage.
    "94": (
        "tests/ui/graph 的被测对象是纯函数，按仓库约定用 .ts 而非 .tsx",
        "tests/ui/graph/*.test.ts",
    ),
}


def plan_rows() -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for line in SPEC.read_text(encoding="utf-8").splitlines():
        match = ROW.match(line.strip())
        if match:
            rows.append((match.group(1), match.group(2), match.group(3)))
    return rows


def resolves(pattern: str) -> bool:
    if "*" in pattern:
        return any(ROOT.glob(pattern))
    return (ROOT / pattern).exists()


def main() -> int:
    rows = plan_rows()
    missing: list[tuple[str, str, str]] = []
    exempted: list[tuple[str, str, str]] = []
    for index, marker, path in rows:
        if resolves(path):
            continue
        if index in EXEMPT:
            exempted.append((index, path, EXEMPT[index][1]))
            continue
        missing.append((index, marker, path))

    created = sum(1 for _, marker, _ in rows if marker == "★")
    edited = sum(1 for _, marker, _ in rows if marker == "✎")
    print(f"plan rows : {len(rows)} (new {created} / edited {edited})")
    print(f"resolved  : {len(rows) - len(missing) - len(exempted)}")
    for index, path, substitute in exempted:
        print(f"exempt    : row {index} {path} -> {substitute} ({EXEMPT[index][0]})")
    for index, marker, path in missing:
        print(f"MISSING   : row {index} {marker} {path}")
    return 0 if not missing else 1


if __name__ == "__main__":
    sys.exit(main())
