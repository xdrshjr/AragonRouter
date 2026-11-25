"""修复验收：量出 USAGE 图表坐标轴文字是否还被非等比缩放（只读，不改源码）。

与 `measure-usage-chart.py`（诊断节点，写 `evidence/measurements.json`，即修复前的对照基线）的区别：
本脚本**不覆盖**任何既有证据，只把结果写到 `--out` 指定的新文件，因此修复后的数字可以与
修复前的基线并存。

用法（先起复现库与 dev server，见 analysis.md §2.2）：
  python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/verify-axis-text-fix.py \
    --out docs/diagnoses/usage-chart-squashed-axis-text/evidence/measurements-after-fix.json

判定（analysis.md 评审结论 §四 第 1/2 条）：
  * yAxisTick.scaleX 与 scaleY 都 ≈ 1.000（viewBox 与盒子同尺寸 → getScreenCTM 恒等）
  * dataDot.screenDiameter.w == .h（r=2.5 是真圆而不是椭圆）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
EVIDENCE = HERE.parent
BASE_URL = "http://127.0.0.1:3131"
VIEWPORTS = [(390, 844), (1024, 900), (1440, 900), (1920, 1000)]

# 用户截图是浅色主题（`.light`）；主题存在 localStorage.aragon-theme，默认 dark
LIGHT_THEME_SCRIPT = "window.localStorage.setItem('aragon-theme', 'light')"

MEASURE_JS = """
(svg) => {
  const ctm = svg.getScreenCTM();
  const texts = [...svg.querySelectorAll('text')];
  const readText = (node) => {
    const bbox = node.getBBox();
    const rect = node.getBoundingClientRect();
    return {
      content: node.textContent,
      fontAttr: node.getAttribute('font-size'),
      userUnits: { w: bbox.width, h: bbox.height },
      screenPx: { w: rect.width, h: rect.height },
      scaleX: bbox.width > 0 ? rect.width / bbox.width : null,
      scaleY: bbox.height > 0 ? rect.height / bbox.height : null,
    };
  };
  const yTick = texts.find((n) => /^[0-9.,]+[kKmM]?$/.test((n.textContent || '').trim()));
  const xLabel = texts.find((n) => /-\\d{2}$/.test((n.textContent || '').trim()));
  const dot = svg.querySelector('circle');
  const dotBox = dot ? dot.getBoundingClientRect() : null;
  const svgRect = svg.getBoundingClientRect();
  const figure = svg.closest('figure');
  const figureRect = figure ? figure.getBoundingClientRect() : null;
  return {
    viewBox: svg.getAttribute('viewBox'),
    preserveAspectRatio: svg.getAttribute('preserveAspectRatio'),
    cssClass: svg.getAttribute('class'),
    screenRect: { w: +svgRect.width.toFixed(3), h: +svgRect.height.toFixed(3) },
    figureRect: figureRect ? { w: +figureRect.width.toFixed(3), h: +figureRect.height.toFixed(3) } : null,
    userUnitsPerCssPx: { x: +ctm.a.toFixed(6), y: +ctm.d.toFixed(6) },
    yAxisTick: yTick ? readText(yTick) : null,
    xAxisLabel: xLabel ? readText(xLabel) : null,
    dataDot: dotBox ? {
      screenDiameter: { w: +dotBox.width.toFixed(3), h: +dotBox.height.toFixed(3) },
      declaredRadius: dot.getAttribute('r'),
    } : null,
  };
}
"""


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, help="JSON file to write the measurements to")
    parser.add_argument("--shots", default="", help="optional directory for PNG screenshots")
    args = parser.parse_args()

    token = (HERE / "session.txt").read_text(encoding="utf-8").strip()
    if not token:
        print("session.txt 为空：先跑 seed-db.mjs", file=sys.stderr)
        return 2

    out_path = Path(args.out)
    shots = Path(args.shots) if args.shots else None
    if shots:
        shots.mkdir(parents=True, exist_ok=True)

    report: dict[str, object] = {"baseUrl": BASE_URL, "viewports": {}}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for width, height in VIEWPORTS:
            context = browser.new_context(
                viewport={"width": width, "height": height},
                device_scale_factor=2,
            )
            context.add_cookies(
                [{"name": "aragon_session", "value": token, "domain": "127.0.0.1", "path": "/"}]
            )
            context.add_init_script(LIGHT_THEME_SCRIPT)
            page = context.new_page()
            page.goto(f"{BASE_URL}/console", wait_until="networkidle")
            chart = page.locator("figure svg[role='img']").first
            chart.wait_for(state="visible", timeout=60_000)
            page.wait_for_timeout(600)
            measured = page.evaluate(MEASURE_JS, chart.element_handle())
            if shots:
                chart.screenshot(path=str(shots / f"after-fix-usage-chart-{width}.png"))
                page.locator("figure").first.screenshot(
                    path=str(shots / f"after-fix-usage-card-{width}.png")
                )
            report["viewports"][f"{width}x{height}"] = measured
            page.close()
            context.close()
        browser.close()

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    summary = {
        key: {
            "viewBox": value["viewBox"],
            "svgBox": value["screenRect"],
            "figureBox": value["figureRect"],
            "textScale": {
                "x": value["yAxisTick"]["scaleX"] if value["yAxisTick"] else None,
                "y": value["yAxisTick"]["scaleY"] if value["yAxisTick"] else None,
            },
            "xLabelScale": {
                "x": value["xAxisLabel"]["scaleX"] if value["xAxisLabel"] else None,
                "y": value["xAxisLabel"]["scaleY"] if value["xAxisLabel"] else None,
            },
            "dot": value["dataDot"]["screenDiameter"] if value["dataDot"] else None,
            "preserveAspectRatio": value["preserveAspectRatio"],
        }
        for key, value in report["viewports"].items()
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"written: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
