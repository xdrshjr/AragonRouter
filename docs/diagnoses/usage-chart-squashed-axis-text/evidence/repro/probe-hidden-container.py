"""手工验证 A2（零尺寸 / 隐藏容器）与首帧换帧：隐藏图表再显示，viewBox 必须恢复而不是塌成 0。

只读，不改源码；结果打印到 stdout。
"""
from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPRO = Path("docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/session.txt")
BASE_URL = "http://127.0.0.1:3131"

READ = """
(svg) => ({ viewBox: svg.getAttribute('viewBox'),
            w: svg.getBoundingClientRect().width,
            h: svg.getBoundingClientRect().height })
"""


def main() -> int:
    token = REPRO.read_text(encoding="utf-8").strip()
    out: dict[str, object] = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
        context.add_cookies([{"name": "aragon_session", "value": token, "domain": "127.0.0.1", "path": "/"}])
        page = context.new_page()
        page.goto(f"{BASE_URL}/console", wait_until="networkidle")
        chart = page.locator("figure svg[role='img']").first
        chart.wait_for(state="visible", timeout=60_000)
        page.wait_for_timeout(500)
        out["initial"] = page.evaluate(READ, chart.element_handle())

        # 折叠：display:none 后盒子是 0x0，hook 必须忽略这次测量（保留上一次有效布局）
        page.evaluate("(svg) => { svg.parentElement.style.display = 'none'; }", chart.element_handle())
        page.wait_for_timeout(500)
        hidden = page.evaluate(READ, chart.element_handle())
        out["hidden"] = hidden
        # 隐藏时容器变窄（模拟折叠侧栏），不应把 viewBox 写成 0
        page.evaluate("(svg) => { svg.parentElement.style.display = ''; }", chart.element_handle())
        page.wait_for_timeout(500)
        out["restored"] = page.evaluate(READ, chart.element_handle())

        # 改窗口宽度，确认跟随（ResizeObserver 生效）
        page.set_viewport_size({"width": 1024, "height": 900})
        page.wait_for_timeout(600)
        out["narrowed1024"] = page.evaluate(READ, chart.element_handle())
        page.close()
        context.close()
        browser.close()

    print(json.dumps(out, ensure_ascii=False, indent=2))
    ok = (
        out["hidden"]["viewBox"] == out["initial"]["viewBox"]
        and out["restored"]["viewBox"] == out["initial"]["viewBox"]
        and out["narrowed1024"]["viewBox"] == "0 0 718 224"
    )
    print("A2/A4 probe:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
