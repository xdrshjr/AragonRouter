"""从用户截图里量「USAGE 图表文字被横向拉伸了多少」（诊断用）。

为什么能量：图表里同一段文字只有两件事可以逐像素量 —— 墨迹宽度、和数字的大写高度
（cap height）。10px 字号下未拉伸时：

    '11-18' 的墨迹宽度   = 25.63 px   （真实 DOM 的 getBBox，见 measurements.json）
    数字的大写高度       = 7.1  px   （10px 系统字体的 cap height）

于是：
    横向倍数 = 截图里的日期宽度 / 25.63
    纵向倍数 = 截图里的数字高度 / 7.1
两者的比值就是"压扁"的程度。纵向那个比值还可以和 DOM 实测的 224/240 = 0.933 对照，
两个独立来源应当互相印证。
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

SHOT = Path(".agentmesh/attachments/paste-1795510224237.png")
EVIDENCE = Path("docs/diagnoses/usage-chart-squashed-axis-text/evidence")
METRICS = EVIDENCE / "measurements.json"
OUT = EVIDENCE / "user-screenshot-metrics.json"

# 截图里各元素的取样窗口 (x0, x1, y0, y1)，都取在卡片内部，背景是纯白 #fff
SAMPLES = {
    # y 轴顶部刻度 "500"（三个数字，用来量高度）
    "yAxis500": (44, 92, 108, 134),
    # x 轴第一个日期 "11-17"（同样 5 个字符，用来量宽度）
    "xAxis1117": (84, 142, 312, 338),
}


def ink_bbox(window: np.ndarray) -> tuple[int, int]:
    """文字墨迹的外接矩形（宽, 高）。阈值取在白底与浅灰网格线之间。"""
    ys, xs = np.where(window < 190)
    if ys.size == 0:
        raise ValueError("取样窗口里没有文字")
    return int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)


def main() -> int:
    gray = np.array(Image.open(SHOT).convert("L"))
    measured = json.loads(METRICS.read_text(encoding="utf-8"))
    reference = measured["viewports"]["1440x900"]["stretched"]
    label_width_unit = reference["xAxisLabel"]["userUnits"]["w"]  # '11-18'
    cap_height_unit = 7.1  # 10px 数字的大写高度

    report: dict[str, object] = {
        "screenshot": str(SHOT).replace("\\", "/"),
        "reference": {
            "note": "真实 DOM 里未拉伸时的量（measurements.json, 1440x900）",
            "xAxisLabelWidthPx": round(label_width_unit, 2),
            "digitCapHeightPx": cap_height_unit,
            "domScaleX": round(reference["yAxisTick"]["scaleX"], 3),
            "domScaleY": round(reference["yAxisTick"]["scaleY"], 3),
        },
        "samples": {},
    }
    for name, (x0, x1, y0, y1) in SAMPLES.items():
        w, h = ink_bbox(gray[y0:y1, x0:x1])
        report["samples"][name] = {"w": w, "h": h}

    stretch_x = report["samples"]["xAxis1117"]["w"] / label_width_unit
    stretch_y = report["samples"]["yAxis500"]["h"] / cap_height_unit
    report["measuredFromScreenshot"] = {
        "horizontalStretch": round(stretch_x, 3),
        "verticalStretch": round(stretch_y, 3),
        "distortion": round(stretch_x / stretch_y, 3),
        "impliedSvgCssWidth": round(720 * stretch_x, 1),
    }
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
