"""校验 analysis.md 第 7 节「证据清单」里点到的每个文件真的存在。

用法（仓库根目录）：
  python docs/diagnoses/usage-chart-squashed-axis-text/evidence/repro/check-evidence.py
退出码 0 = 全部存在；1 = 有缺失（会打印缺失项）。
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[5]  # …/docs/diagnoses/<bug>/evidence/repro → 仓库根
DOC_DIR = Path("docs/diagnoses/usage-chart-squashed-axis-text")


def resolve(doc_dir: Path, path: str) -> Path | None:
    """证据清单里的路径写作 `evidence/...`，同格里的第二个文件常写成裸名（`user-xaxis-zoom.png`）。"""
    for base in (doc_dir, doc_dir / "evidence", doc_dir / "evidence" / "repro",
                 doc_dir / "evidence" / "shots"):
        candidate = base / path
        if candidate.exists():
            return candidate
    return None


def main() -> int:
    text = (ROOT / DOC_DIR / "analysis.md").read_text(encoding="utf-8")
    # 只取第 7 节
    section = text.split("## 7. 证据清单", 1)[1]
    paths: list[str] = []
    for cell in re.findall(r"`([^`]+)`", section):
        for piece in cell.split("、"):
            piece = piece.strip()
            if piece.endswith((".md", ".png", ".json", ".py", ".mjs", ".html", ".txt")):
                paths.append(piece)
    missing = [p for p in paths if resolve(ROOT / DOC_DIR, p) is None]
    print(f"检查 {len(paths)} 个证据路径，缺失 {len(missing)} 个")
    for path in paths:
        mark = "OK  " if resolve(ROOT / DOC_DIR, path) is not None else "MISS"
        print(f"  {mark} {path}")
    for path in missing:
        print(f"缺失: {path}", file=sys.stderr)
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
