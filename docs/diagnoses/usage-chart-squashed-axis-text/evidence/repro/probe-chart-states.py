"""页签 × 时间范围的全状态复验：任何状态下的文字缩放都必须是 1:1（修复验收第 1、3 条）。

与 `verify-axis-text-fix.py`（只量 7d / Requests）互补：本脚本把四个指标页签与三个时间范围
逐个切一遍，确认变形不是"某个状态碰巧好了"。

前置：`seed-db.mjs` + `next dev -p 3131`（见 analysis.md §2.2）。只读，不改源码。
已知既有告警 `Encountered two children with the same key` 与本次修复无关，单独计数、不参与判定。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
BASE_URL = "http://127.0.0.1:3131"
METRICS = ["Requests", "Input tokens", "Output tokens", "Errors"]
RANGES = ["24h", "30d", "7d"]
KNOWN_PREEXISTING = "Encountered two children with the same key"

MEASURE = """
(svg) => {
  const ctm = svg.getScreenCTM();
  const text = [...svg.querySelectorAll('text')][0];
  const box = text.getBBox();
  const rect = text.getBoundingClientRect();
  return {
    viewBox: svg.getAttribute('viewBox'),
    scaleX: +(rect.width / box.width).toFixed(4),
    scaleY: +(rect.height / box.height).toFixed(4),
    ctm: [+ctm.a.toFixed(4), +ctm.d.toFixed(4)],
  };
}
"""


def main() -> int:
    token = (HERE / "session.txt").read_text(encoding="utf-8").strip()
    if not token:
        print("session.txt 为空：先跑 seed-db.mjs", file=sys.stderr)
        return 2

    rows: list[dict[str, object]] = []
    known: list[str] = []
    unexpected: list[str] = []

    def on_console(message: object) -> None:
        text = getattr(message, "text", "")
        if getattr(message, "type", "") != "error":
            return
        (known if KNOWN_PREEXISTING in text else unexpected).append(text)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        context.add_cookies(
            [{"name": "aragon_session", "value": token, "domain": "127.0.0.1", "path": "/"}]
        )
        page = context.new_page()
        page.on("console", on_console)
        page.goto(f"{BASE_URL}/console", wait_until="networkidle")
        chart = page.locator("figure svg[role='img']").first
        chart.wait_for(state="visible", timeout=60_000)
        page.wait_for_timeout(500)

        for metric in METRICS:
            page.get_by_role("tab", name=metric, exact=True).first.click()
            page.wait_for_timeout(350)
            rows.append({"state": f"metric={metric}", **page.evaluate(MEASURE, chart.element_handle())})

        page.get_by_role("tab", name="Requests", exact=True).first.click()
        page.wait_for_timeout(300)
        for range_label in RANGES:
            page.get_by_role("tab", name=range_label, exact=True).first.click()
            page.wait_for_timeout(800)
            rows.append(
                {"state": f"range={range_label}", **page.evaluate(MEASURE, chart.element_handle())}
            )

        page.close()
        context.close()
        browser.close()

    print(json.dumps({"rows": rows, "knownPreexistingErrors": len(known)}, ensure_ascii=False, indent=2))
    off = [
        row
        for row in rows
        if abs(float(row["scaleX"]) - 1) > 0.01 or abs(float(row["scaleY"]) - 1) > 0.01
    ]
    for message in unexpected:
        print(f"unexpected console error: {message}", file=sys.stderr)
    verdict = "PASS" if not off and not unexpected else f"FAIL {off or unexpected}"
    print(f"all states 1:1 -> {verdict}")
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
