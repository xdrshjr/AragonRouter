"""给候选修复原型拍照 + 量文字缩放（诊断用）。

运行：
  python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/shoot-prototype.py
输出：
  evidence/shots/prototype-compare-1122.png
  evidence/shots/prototype-compare-390.png
  evidence/prototype-measurements.json
"""
from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
EVIDENCE = HERE.parent
SHOTS = EVIDENCE / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)
PAGE = (HERE / "axis-text-prototype.html").as_uri()

MEASURE = """
() => {
  const read = (id) => {
    const svg = document.getElementById(id);
    const texts = [...svg.querySelectorAll('text')];
    const sample = texts.find((n) => n.textContent.trim() === '500') || texts[0];
    const bbox = sample.getBBox();
    const rect = sample.getBoundingClientRect();
    return {
      viewBox: svg.getAttribute('viewBox'),
      preserveAspectRatio: svg.getAttribute('preserveAspectRatio'),
      box: { w: Math.round(svg.getBoundingClientRect().width), h: Math.round(svg.getBoundingClientRect().height) },
      text: sample.textContent,
      scaleX: +(rect.width / bbox.width).toFixed(4),
      scaleY: +(rect.height / bbox.height).toFixed(4),
      distortion: +((rect.width / bbox.width) / (rect.height / bbox.height)).toFixed(3),
      renderedPx: { w: +rect.width.toFixed(2), h: +rect.height.toFixed(2) },
    };
  };
  return { current: read('current'), fixed: read('fixed') };
}
"""


def main() -> int:
    report: dict[str, object] = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width, name in ((1440, "1122"), (390, "390")):
            context = browser.new_context(viewport={"width": width, "height": 900}, device_scale_factor=2)
            page = context.new_page()
            page.goto(PAGE, wait_until="load")
            page.wait_for_timeout(400)
            report[name] = page.evaluate(MEASURE)
            page.screenshot(path=str(SHOTS / f"prototype-compare-{name}.png"), full_page=True)
            context.close()
        browser.close()

    (EVIDENCE / "prototype-measurements.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
