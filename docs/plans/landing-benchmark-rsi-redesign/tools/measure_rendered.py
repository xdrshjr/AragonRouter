"""Measure the two rendered masters: where the art sits and whether the hexagons are regular.

Run from the repo root:

    python docs/plans/landing-benchmark-rsi-redesign/tools/measure_rendered.py

Read-only. For each master it prints, per object column (thirds for the triptych, the whole frame
for the hero), the bounding box of the drawn pixels and of the jade pixels, as fractions of the
frame, plus the height/width ratio of the jade outline. A regular point-up hexagon has
height / width = 2 / sqrt(3) = 1.1547; a value far from it means the generator (or a resize)
squashed the shape, which the published crop must not inherit silently.
"""

from __future__ import annotations

import colorsys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[4]
MASTERS = {
    "hero": (ROOT / "design" / "ai" / "landing-hero-v3.png", 1),
    "forge": (ROOT / "design" / "ai" / "landing-forge-v1.png", 3),
}

BACKGROUND = (0x12, 0x12, 0x12)
INK_DELTA = 14
JADE_MIN_SATURATION = 0.35


def is_ink(pixel: tuple[int, int, int]) -> bool:
    return max(abs(channel - base) for channel, base in zip(pixel, BACKGROUND)) > INK_DELTA


def is_jade(pixel: tuple[int, int, int]) -> bool:
    hue, saturation, value = colorsys.rgb_to_hsv(*(channel / 255 for channel in pixel))
    return saturation >= JADE_MIN_SATURATION and 0.30 <= hue <= 0.50 and value >= 0.25


def bounding_box(image: Image.Image, box: tuple[int, int, int, int], predicate) -> tuple[int, int, int, int] | None:
    left, top, right, bottom = box
    min_x, min_y, max_x, max_y = right, bottom, left, top
    pixels = image.load()
    for y in range(top, bottom):
        for x in range(left, right):
            if predicate(pixels[x, y]):
                min_x, min_y = min(min_x, x), min(min_y, y)
                max_x, max_y = max(max_x, x), max(max_y, y)
    if min_x > max_x:
        return None
    return min_x, min_y, max_x + 1, max_y + 1


def report(label: str, box: tuple[int, int, int, int] | None, size: tuple[int, int]) -> None:
    if box is None:
        print(f"    {label}: none")
        return
    left, top, right, bottom = box
    width, height = right - left, bottom - top
    print(
        f"    {label}: box={box} size={width}x{height} "
        f"x={left / size[0]:.3f}..{right / size[0]:.3f} "
        f"y={top / size[1]:.3f}..{bottom / size[1]:.3f} h/w={height / width:.4f}"
    )


def main() -> int:
    for name, (path, columns) in MASTERS.items():
        if not path.exists():
            print(f"{name}: missing {path}")
            continue
        with Image.open(path) as source:
            image = source.convert("RGB")
        size = image.size
        print(f"{name}: {path.name} {size[0]}x{size[1]} ratio={size[0] / size[1]:.4f}")
        step = size[0] // columns
        for index in range(columns):
            window = (index * step, 0, (index + 1) * step if index < columns - 1 else size[0], size[1])
            print(f"  column {index + 1}/{columns} window={window}")
            report("ink ", bounding_box(image, window, is_ink), size)
            report("jade", bounding_box(image, window, is_jade), size)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
