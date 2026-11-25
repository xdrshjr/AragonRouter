"""在真实页面里量出 USAGE 图表文字被拉伸了多少（诊断用，不改任何源码）。

前置：
  1) node docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/seed-db.mjs
  2) DATABASE_PATH=<repro>/db/aragon-repro.db node node_modules/next/dist/bin/next dev -p 3131 -H 127.0.0.1
运行：
  python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/measure-usage-chart.py
输出：
  evidence/measurements.json      量测结果（原始数字）
  evidence/shots/*.png            截图
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
EVIDENCE = HERE.parent
SHOTS = EVIDENCE / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)
BASE_URL = "http://127.0.0.1:3131"
# 1024/1440/1920 覆盖用户截图那种桌面宽度；390 是手机（此时方向反过来：文字被横向压窄）
VIEWPORTS = [(390, 844), (1024, 900), (1440, 900), (1920, 1000)]

# 用户截图是浅色主题（`.light`）；主题存在 localStorage.aragon-theme，默认 dark
LIGHT_THEME_SCRIPT = "window.localStorage.setItem('aragon-theme', 'light')"

MEASURE_JS = """
(svg) => {
  const ctm = svg.getScreenCTM();
  // 图表里的所有文字：y 轴刻度 + x 轴日期
  const texts = [...svg.querySelectorAll('text')];
  const readText = (node) => {
    const bbox = node.getBBox();          // 用户坐标（viewBox 单位）
    const rect = node.getBoundingClientRect(); // 屏幕坐标（CSS px）
    return {
      content: node.textContent,
      fontAttr: node.getAttribute('font-size'),
      userUnits: { w: bbox.width, h: bbox.height },
      screenPx: { w: rect.width, h: rect.height },
      // 屏幕宽 / 用户单位宽 = 水平缩放；屏幕高 / 用户单位高 = 垂直缩放
      scaleX: bbox.width > 0 ? rect.width / bbox.width : null,
      scaleY: bbox.height > 0 ? rect.height / bbox.height : null,
    };
  };
  const yTick = texts.find((n) => /^[0-9.,]+[kKmM]?$/.test((n.textContent || '').trim()));
  const xLabel = texts.find((n) => /-\\d{2}$/.test((n.textContent || '').trim()));
  // 数据点也是 <circle r="2.5">，它同样被非等比缩放：量一条对角线半径
  const dot = svg.querySelector('circle');
  const dotBox = dot ? dot.getBoundingClientRect() : null;
  return {
    viewBox: svg.getAttribute('viewBox'),
    preserveAspectRatio: svg.getAttribute('preserveAspectRatio'),
    cssClass: svg.getAttribute('class'),
    screenRect: {
      w: svg.getBoundingClientRect().width,
      h: svg.getBoundingClientRect().height,
    },
    userUnitsPerCssPx: { x: ctm.a, y: ctm.d },
    yAxisTick: yTick ? readText(yTick) : null,
    xAxisLabel: xLabel ? readText(xLabel) : null,
    dataDot: dotBox ? {
      // r=2.5 在用户坐标下是直径 5；屏幕上量的直径暴露椭圆化
      screenDiameter: { w: +dotBox.width.toFixed(3), h: +dotBox.height.toFixed(3) },
      declaredRadius: dot.getAttribute('r'),
    } : null,
  };
}
"""


def main() -> int:
    token = (HERE / "session.txt").read_text(encoding="utf-8").strip()
    if not token:
        print("session.txt 为空：先跑 seed-db.mjs", file=sys.stderr)
        return 2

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
            chart = page.locator("section svg[role='img'], figure svg[role='img']").first
            chart.wait_for(state="visible", timeout=60_000)
            page.wait_for_timeout(600)

            before = page.evaluate(MEASURE_JS, chart.element_handle())

            card = page.locator("figure").first
            card.screenshot(path=str(SHOTS / f"usage-card-{width}.png"))
            chart.screenshot(path=str(SHOTS / f"usage-chart-{width}.png"))

            # 对照实验：把 preserveAspectRatio 换成 meet（等比缩放）后重新量一次，
            # 同一个 <text> 立刻变成正方形缩放——证明是缩放模式而不是字号的问题。
            page.evaluate(
                "(svg) => svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')",
                chart.element_handle(),
            )
            page.wait_for_timeout(200)
            after = page.evaluate(MEASURE_JS, chart.element_handle())
            chart.screenshot(path=str(SHOTS / f"usage-chart-{width}-meet.png"))

            report["viewports"][f"{width}x{height}"] = {"stretched": before, "meet": after}
            page.close()
            context.close()
        browser.close()

    out = EVIDENCE / "measurements.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(
        {
            key: {
                "screen": value["stretched"]["screenRect"],
                "textScale": {
                    "x": value["stretched"]["yAxisTick"]["scaleX"] if value["stretched"]["yAxisTick"] else None,
                    "y": value["stretched"]["yAxisTick"]["scaleY"] if value["stretched"]["yAxisTick"] else None,
                },
            }
            for key, value in report["viewports"].items()
        },
        ensure_ascii=False,
        indent=2,
    ))
    print(f"written: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
