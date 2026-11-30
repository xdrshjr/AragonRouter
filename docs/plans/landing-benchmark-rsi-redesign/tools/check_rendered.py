"""Check what the server actually sends for `/`, in both languages, without a browser.

Run a production build first (`npm run build`, `npx next start -p 3111`), save the two documents
and point this script at them:

    curl -s http://localhost:3111/ > en.html
    curl -s -H "Cookie: aragon_locale=zh-CN" http://localhost:3111/ > zh.html
    python docs/plans/landing-benchmark-rsi-redesign/tools/check_rendered.py en.html zh.html

Read-only. Every assertion is about the HTML as delivered: what a visitor without JavaScript,
a crawler and a screen reader get. Exit code 1 if any check fails; each line names the check.
"""

from __future__ import annotations

import re
import sys


class Page:
    def __init__(self, path: str) -> None:
        self.html = open(path, encoding="utf-8").read()

    def count(self, needle: str) -> int:
        return self.html.count(needle)

    def has(self, needle: str) -> bool:
        return needle in self.html


class Checks:
    def __init__(self) -> None:
        self.failures = 0
        self.total = 0

    def that(self, label: str, condition: bool, detail: str = "") -> None:
        self.total += 1
        mark = "ok  " if condition else "FAIL"
        if not condition:
            self.failures += 1
        print(f"  {mark} {label}" + (f"  [{detail}]" if detail else ""))


SETTLED = 'data-stage="2"'
ARMED = 'data-reveal="armed"'
STATIC = 'data-reveal="static"'
SQUARE = '<div aria-hidden="true" class="mt-5">'
ENTERED = 'aria-pressed="true"'
LEFT = 'aria-pressed="false"'
CAPS_LABEL = 'class="label-caps"'

SHARED_SCORES = (
    "62.0", "77.5", "81.0", "78.5", "74.0",
    "48.5", "66.0", "69.5", "64.0", "58.5",
    "90.5", "89.0", "85.0",
)

SHARED_IMAGES = (
    "hero-evolution.png",
    "rsi-forge.png",
    "rsi-loop.png",
    "rsi-loop-on-light.png",
    "closing-band.jpg",
)

SECTION_ORDER = (
    'id="benchmarks"',
    'id="hexagon"',
    'id="rsi"',
    'id="platform"',
    'id="proof"',
    'id="quickstart"',
)


def check_shared(page: Page, language: str, checks: Checks) -> None:
    title = page.html[page.html.find("<title>"): page.html.find("</title>")]
    checks.that(f"[{language}] html lang", f'lang="{language}"' in page.html[:400])
    checks.that(f"[{language}] brand in the title", "AragonRouter" in title)
    checks.that(f"[{language}] exactly one h1", page.count("<h1") == 1, str(page.count("<h1")))
    checks.that(f"[{language}] seven h2, one per section after the hero", page.count("<h2") == 7, str(page.count("<h2")))
    found = [page.html.find(token) for token in SECTION_ORDER]
    ordered = all(position >= 0 for position in found) and found == sorted(found)
    checks.that(f"[{language}] sections come in story order", ordered, str(found))
    checks.that(f"[{language}] the chart is delivered settled", page.count(SETTLED) == 1)
    checks.that(
        f"[{language}] nothing is delivered hidden by a reveal",
        page.count(ARMED) == 0,
        f"static={page.count(STATIC)}",
    )
    checks.that(
        f"[{language}] the drawing is aria-hidden and the table is real cells",
        page.count(SQUARE) == 1 and page.count("<table") == 1,
    )
    for image in SHARED_IMAGES:
        checks.that(f"[{language}] references {image}", page.has(f"/landing/{image}"))
    checks.that(f"[{language}] no retired hero plate", not page.has("hero-rsi"))
    # The snippet is the page's only `/api/` path; it appears once in the markup and again in
    # the serialized RSC payload, so the check is "nothing else is an /api/ path".
    stray_apis = [
        match.group(0)
        for match in re.finditer(r"[A-Za-z0-9.:/-]*/api/[A-Za-z0-9/._-]*", page.html)
        if "your-router.example/api/v1/messages" not in match.group(0)
    ]
    checks.that(
        f"[{language}] makes no /api/ request of its own",
        not stray_apis and page.has("your-router.example/api/v1/messages"),
        ", ".join(stray_apis[:3]),
    )
    checks.that(
        f"[{language}] the radar is one named image with both shapes",
        page.has('data-shape="base"') and page.has('data-shape="boosted"') and page.count('role="img"') == 1,
    )
    checks.that(
        f"[{language}] the toggles arrive as pressed / not pressed",
        page.count(ENTERED) >= 1 and page.count(LEFT) >= 1,
    )
    checks.that(f"[{language}] at most one small caps label, on the code card", page.count(CAPS_LABEL) <= 1)
    platform = page.html[page.html.find('id="platform"'): page.html.find('id="proof"')]
    checks.that(
        f"[{language}] the platform cards carry no numbering",
        ">01<" not in platform and ">06<" not in platform,
        f"slice={len(platform)} bytes",
    )
    missing = [score for score in SHARED_SCORES if not page.has(score)]
    checks.that(f"[{language}] every table score is in the document", not missing, ", ".join(missing))


def check_english(page: Page, checks: Checks) -> None:
    checks.that("[en] headline", page.has("Turn your model into an all-rounder"))
    checks.that(
        "[en] the benchmark headline is the one the data supports",
        page.has("deepseek-flash comes close to Claude Opus 5.5 after evolution"),
    )
    checks.that("[en] the illustrative badge is on the page", page.has("Illustrative data"))
    checks.that("[en] the method note says the numbers are not measured", page.has("are not measured results"))
    checks.that("[en] the axis start is printed", page.has("from 40 to 100"))
    checks.that(
        "[en] neutral rivals, no invented product names",
        page.has("Mainstream model A") and page.has("Mainstream model B"),
    )
    checks.that("[en] the hexagon section is titled by its sentence", page.has("A model only generates tokens"))
    checks.that("[en] the six edges are named", all(
        page.has(name) for name in ("Generation", "Memory", "Experience", "Reflection", "Tools", "Process")
    ))


def check_chinese(page: Page, checks: Checks) -> None:
    checks.that("[zh] headline", page.has("把你的模型，进化成六边形战士"))
    checks.that(
        "[zh] the benchmark headline is the one the data supports",
        page.has("deepseek-flash 进化后接近 Claude Opus 5.5"),
    )
    checks.that("[zh] the illustrative badge is on the page", page.has("示意数据"))
    checks.that("[zh] the method note says the numbers are not measured", page.has("不是实测结果"))
    checks.that("[zh] the axis start is printed", page.has("从 40 到 100"))
    checks.that(
        "[zh] neutral rivals",
        page.has("主流模型 A") and page.has("主流模型 B"),
    )
    checks.that("[zh] the hexagon section is titled by its sentence", page.has("模型本来只会生成 Token"))
    checks.that("[zh] the six edges are named", all(
        page.has(name) for name in ("生成", "记忆", "经验", "反思", "工具", "流程")
    ))


def main(arguments: list[str]) -> int:
    if len(arguments) != 2:
        print(__doc__)
        return 2
    checks = Checks()
    english = Page(arguments[0])
    chinese = Page(arguments[1])
    print("shared, as delivered by the server")
    check_shared(english, "en", checks)
    check_shared(chinese, "zh-CN", checks)
    print("English")
    check_english(english, checks)
    print("Chinese")
    check_chinese(chinese, checks)
    print(f"\n{checks.total - checks.failures} of {checks.total} checks passed, {checks.failures} failed")
    return 1 if checks.failures else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
