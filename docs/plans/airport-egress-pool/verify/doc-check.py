"""Report table rows whose (unescaped) cell count differs from their header's."""
from pathlib import Path

path = Path('docs/plans/airport-egress-pool/spec.md')
lines = path.read_text(encoding='utf-8').splitlines()
lines.append('')
block: list[tuple[int, str]] = []
report: list[str] = []


def cell_count(row: str) -> int:
    count = 0
    for position, character in enumerate(row):
        if character == '|' and (position == 0 or row[position - 1] != '\\'):
            count += 1
    return count


def flush() -> None:
    if len(block) < 2:
        block.clear()
        return
    header_width = cell_count(block[0][1])
    for number, row in block:
        width = cell_count(row)
        if width != header_width:
            report.append(f'line {number}: width {width} vs header {header_width}')
    block.clear()


for number, line in enumerate(lines, start=1):
    if line.lstrip().startswith('|'):
        block.append((number, line.strip()))
        continue
    flush()

required = [
    '## 1. 概述', '## 3. 技术设计', '## 4. 文件 / 模块变更计划', '## 5. 接口设计',
    '## 6. 数据模型', '## 9. 测试与验收标准', '## 10. 风险与缓解', '## 第三轮复核',
]
missing = [heading for heading in required if not any(l.startswith(heading) for l in lines)]
report.append(f'lines={len(lines) - 1}')
report.append(f'missing_sections={missing}')

Path('docs/plans/airport-egress-pool/verify/results/doc-check.txt').write_text(
    '\n'.join(report), encoding='utf-8'
)
