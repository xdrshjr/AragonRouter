"""Render the shipped brand SVGs as terminal ASCII, so they can be judged headlessly.

`public/brand/wordmark.svg` and `public/brand/lockup.svg` are hand-built geometry -
a monoline glyph table and a traced mark silhouette - and there is no image viewer
on the build machine. This tool parses those documents, flattens the path data
(lines, cubics and elliptical arcs), and rasterises fills (even-odd) and strokes at
a requested size, which is close enough to eyeball letterforms, overlaps and the
lockup rhythm.

Only the SVG subset the brand pipeline emits is implemented: absolute `M L C A Z`
paths, `<g transform="translate(x y) scale(s)">`, and solid `fill` / `stroke`.
That is deliberate - a full SVG engine would be a dependency, and this is a
self-check, not a renderer.

Usage:
    python design/preview-svg.py public/brand/wordmark.svg --cols 120
    python design/preview-svg.py public/brand/lockup.svg --cols 100 --rows 26

Exit code is 0 when the document parsed; this tool reports, it never fails a build.
"""

from __future__ import annotations

import argparse
import math
import re
import sys
import xml.etree.ElementTree as ElementTree
from pathlib import Path

#: Samples per output cell, per axis. 4 keeps thin monoline strokes visible.
SUPERSAMPLE = 4
#: Tokens of the subset: a command letter or a number.
TOKEN = re.compile(r"[A-Za-z]|-?\d*\.?\d+(?:[eE][-+]?\d+)?")
#: transform() attribute: the two functions the pipeline emits.
TRANSFORM = re.compile(r"(translate|scale)\(\s*([-\d.\s,]+)\s*\)")


Point = tuple[float, float]


class Affine:
    """2D affine transform, row-vector convention: [a c e; b d f]."""

    def __init__(self, a: float = 1.0, b: float = 0.0, c: float = 0.0,
                 d: float = 1.0, e: float = 0.0, f: float = 0.0) -> None:
        self.a, self.b, self.c, self.d, self.e, self.f = a, b, c, d, e, f

    def apply(self, point: Point) -> Point:
        """Map one point through this transform."""
        x, y = point
        return (self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f)

    def then(self, outer: "Affine") -> "Affine":
        """Compose so that `self` runs first, `outer` second."""
        return Affine(
            self.a * outer.a + self.b * outer.c,
            self.a * outer.b + self.b * outer.d,
            self.c * outer.a + self.d * outer.c,
            self.c * outer.b + self.d * outer.d,
            self.e * outer.a + self.f * outer.c + outer.e,
            self.e * outer.b + self.f * outer.d + outer.f,
        )


def parse_transform(value: str | None) -> Affine:
    """Parse the `translate`/`scale` subset into one composed transform."""
    total = Affine()
    if not value:
        return total
    for name, arguments in TRANSFORM.findall(value):
        numbers = [float(part) for part in re.split(r"[\s,]+", arguments.strip()) if part]
        if name == "translate":
            step = Affine(e=numbers[0], f=numbers[1] if len(numbers) > 1 else 0.0)
        else:
            scale_x = numbers[0]
            scale_y = numbers[1] if len(numbers) > 1 else scale_x
            step = Affine(a=scale_x, d=scale_y)
        total = total.then(step)
    return total


def tokenise(path_data: str) -> list[str]:
    """Split a `d` attribute into command letters and numbers."""
    return TOKEN.findall(path_data)


def flatten_cubic(start: Point, control1: Point, control2: Point, end: Point,
                  steps: int = 12) -> list[Point]:
    """Sample a cubic Bezier into a polyline."""
    points: list[Point] = []
    for step in range(1, steps + 1):
        t = step / steps
        inv = 1.0 - t
        x = (inv ** 3 * start[0] + 3 * inv * inv * t * control1[0]
             + 3 * inv * t * t * control2[0] + t ** 3 * end[0])
        y = (inv ** 3 * start[1] + 3 * inv * inv * t * control1[1]
             + 3 * inv * t * t * control2[1] + t ** 3 * end[1])
        points.append((x, y))
    return points


def flatten_arc(start: Point, radius_x: float, radius_y: float, rotation: float,
                large_arc: bool, sweep: bool, end: Point, steps: int = 16) -> list[Point]:
    """Sample an SVG elliptical arc (endpoint parametrisation) into a polyline."""
    if radius_x == 0 or radius_y == 0 or start == end:
        return [end]
    phi = math.radians(rotation)
    cos_phi, sin_phi = math.cos(phi), math.sin(phi)
    dx, dy = (start[0] - end[0]) / 2.0, (start[1] - end[1]) / 2.0
    x1 = cos_phi * dx + sin_phi * dy
    y1 = -sin_phi * dx + cos_phi * dy
    # Scale radii up when they are too small to reach between the endpoints.
    scale = (x1 * x1) / (radius_x * radius_x) + (y1 * y1) / (radius_y * radius_y)
    if scale > 1.0:
        radius_x *= math.sqrt(scale)
        radius_y *= math.sqrt(scale)
    numerator = (radius_x * radius_x * radius_y * radius_y
                 - radius_x * radius_x * y1 * y1
                 - radius_y * radius_y * x1 * x1)
    denominator = radius_x * radius_x * y1 * y1 + radius_y * radius_y * x1 * x1
    factor = math.sqrt(max(0.0, numerator / denominator)) if denominator else 0.0
    if large_arc == sweep:
        factor = -factor
    centre_x = factor * radius_x * y1 / radius_y
    centre_y = -factor * radius_y * x1 / radius_x
    origin_x = cos_phi * centre_x - sin_phi * centre_y + (start[0] + end[0]) / 2.0
    origin_y = sin_phi * centre_x + cos_phi * centre_y + (start[1] + end[1]) / 2.0
    start_angle = _angle(1.0, 0.0, (x1 - centre_x) / radius_x, (y1 - centre_y) / radius_y)
    sweep_angle = _angle(
        (x1 - centre_x) / radius_x,
        (y1 - centre_y) / radius_y,
        (-x1 - centre_x) / radius_x,
        (-y1 - centre_y) / radius_y,
    )
    if not sweep and sweep_angle > 0:
        sweep_angle -= 2 * math.pi
    elif sweep and sweep_angle < 0:
        sweep_angle += 2 * math.pi
    points: list[Point] = []
    for step in range(1, steps + 1):
        angle = start_angle + sweep_angle * step / steps
        x = origin_x + radius_x * math.cos(angle) * cos_phi - radius_y * math.sin(angle) * sin_phi
        y = origin_y + radius_x * math.cos(angle) * sin_phi + radius_y * math.sin(angle) * cos_phi
        points.append((x, y))
    return points


def _angle(ux: float, uy: float, vx: float, vy: float) -> float:
    """Signed angle between two 2D vectors."""
    dot = ux * vx + uy * vy
    determinant = ux * vy - uy * vx
    return math.atan2(determinant, dot)


def path_polylines(path_data: str) -> list[list[Point]]:
    """Flatten a `d` attribute into one closed/open polyline per subpath."""
    tokens = tokenise(path_data)
    polylines: list[list[Point]] = []
    current: list[Point] = []
    cursor: Point = (0.0, 0.0)
    start: Point = (0.0, 0.0)
    index = 0

    def number() -> float:
        nonlocal index
        value = float(tokens[index])
        index += 1
        return value

    while index < len(tokens):
        command = tokens[index]
        if not command[0].isalpha():
            raise ValueError(f"expected a command, found {command!r}")
        index += 1
        if command == "M":
            if current:
                polylines.append(current)
            cursor = (number(), number())
            start = cursor
            current = [cursor]
        elif command == "L":
            cursor = (number(), number())
            current.append(cursor)
        elif command == "C":
            control1 = (number(), number())
            control2 = (number(), number())
            end = (number(), number())
            current.extend(flatten_cubic(cursor, control1, control2, end))
            cursor = end
        elif command == "A":
            radius_x, radius_y, rotation = number(), number(), number()
            large_arc, sweep = number() != 0, number() != 0
            end = (number(), number())
            current.extend(
                flatten_arc(cursor, radius_x, radius_y, rotation, large_arc, sweep, end)
            )
            cursor = end
        elif command == "Z":
            if current:
                current.append(start)
                polylines.append(current)
            current = []
            cursor = start
        else:
            raise ValueError(f"unsupported path command {command!r}")
    if current:
        polylines.append(current)
    return polylines


class Canvas:
    """Sample grid of booleans plus the transform chain used to fill it."""

    def __init__(self, view: tuple[float, float, float, float], cols: int, rows: int) -> None:
        self.view = view
        self.cols = cols
        self.rows = rows
        self.width = cols * SUPERSAMPLE
        self.height = rows * SUPERSAMPLE
        self.cells = [[False] * self.width for _ in range(self.height)]

    def to_pixel(self, point: Point) -> Point:
        """ViewBox coordinate -> supersampled pixel coordinate."""
        x, y, width, height = self.view
        return (
            (point[0] - x) / width * self.width,
            (point[1] - y) / height * self.height,
        )

    def fill(self, polylines: list[list[Point]], transform: Affine) -> None:
        """Even-odd scanline fill of already-transformed polylines."""
        edges: list[tuple[Point, Point]] = []
        for polyline in polylines:
            mapped = [self.to_pixel(transform.apply(point)) for point in polyline]
            for first, second in zip(mapped, mapped[1:]):
                edges.append((first, second))
        for row in range(self.height):
            scan_y = row + 0.5
            crossings: list[float] = []
            for (x1, y1), (x2, y2) in edges:
                if (y1 <= scan_y < y2) or (y2 <= scan_y < y1):
                    ratio = (scan_y - y1) / (y2 - y1)
                    crossings.append(x1 + ratio * (x2 - x1))
            crossings.sort()
            for index in range(0, len(crossings) - 1, 2):
                left = max(0, int(math.ceil(crossings[index] - 0.5)))
                right = min(self.width - 1, int(math.floor(crossings[index + 1] - 0.5)))
                for column in range(left, right + 1):
                    self.cells[row][column] = True

    def stroke(self, polylines: list[list[Point]], transform: Affine, width: float) -> None:
        """Rasterise polylines as round-capped strokes of viewBox-space width."""
        half = width / 2.0
        for polyline in polylines:
            mapped = [self.to_pixel(transform.apply(point)) for point in polyline]
            for first, second in zip(mapped, mapped[1:]):
                self._segment(first, second, half * self.width / self.view[2])

    def _segment(self, first: Point, second: Point, radius: float) -> None:
        """Mark every cell centre within `radius` of one segment."""
        span = math.hypot(second[0] - first[0], second[1] - first[1])
        steps = max(2, int(span * 2) + 2)
        for step in range(steps + 1):
            t = step / steps
            centre_x = first[0] + (second[0] - first[0]) * t
            centre_y = first[1] + (second[1] - first[1]) * t
            left = max(0, int(centre_x - radius) - 1)
            right = min(self.width - 1, int(centre_x + radius) + 1)
            top = max(0, int(centre_y - radius) - 1)
            bottom = min(self.height - 1, int(centre_y + radius) + 1)
            for row in range(top, bottom + 1):
                for column in range(left, right + 1):
                    if math.hypot(column + 0.5 - centre_x, row + 0.5 - centre_y) <= radius:
                        self.cells[row][column] = True

    def render(self) -> list[str]:
        """Collapse the supersampled grid into text rows."""
        lines: list[str] = []
        for row in range(self.rows):
            cells: list[str] = []
            for column in range(self.cols):
                hits = 0
                for dy in range(SUPERSAMPLE):
                    for dx in range(SUPERSAMPLE):
                        if self.cells[row * SUPERSAMPLE + dy][column * SUPERSAMPLE + dx]:
                            hits += 1
                ratio = hits / (SUPERSAMPLE * SUPERSAMPLE)
                cells.append("#" if ratio > 0.6 else "+" if ratio > 0.2 else ".")
            lines.append("".join(cells))
        return lines


def document_view(root: ElementTree.Element) -> tuple[float, float, float, float]:
    """Return (x, y, width, height) from the viewBox, falling back to attributes."""
    view_box = root.get("viewBox")
    if view_box:
        parts = [float(part) for part in re.split(r"[\s,]+", view_box.strip())]
        if len(parts) == 4:
            return (parts[0], parts[1], parts[2], parts[3])
    return (0.0, 0.0, float(root.get("width", "100")), float(root.get("height", "100")))


def render_document(path: Path, cols: int) -> tuple[list[str], tuple[float, float, float, float]]:
    """Parse an SVG file and rasterise the subset it uses."""
    root = ElementTree.parse(path).getroot()
    view = document_view(root)
    rows = max(1, int(round(cols * view[3] / view[2] / 2.0)))
    canvas = Canvas(view, cols, rows)
    _walk(root, Affine(), canvas, inherited={})
    return canvas.render(), view


def _walk(element: ElementTree.Element, transform: Affine, canvas: Canvas,
          inherited: dict[str, str]) -> None:
    """Recurse the tree, composing transforms and inheriting paint attributes."""
    style = dict(inherited)
    for key in ("fill", "stroke", "stroke-width", "fill-rule"):
        if element.get(key) is not None:
            style[key] = element.get(key) or ""
    local = transform.then(parse_transform(element.get("transform")))
    if element.tag.endswith("path"):
        polylines = path_polylines(element.get("d") or "")
        fill = style.get("fill", "none")
        stroke = style.get("stroke", "none")
        if fill not in ("none", ""):
            canvas.fill(polylines, local)
        if stroke not in ("none", ""):
            canvas.stroke(polylines, local, float(style.get("stroke-width", "1")))
    for child in element:
        _walk(child, local, canvas, style)


def main() -> int:
    parser = argparse.ArgumentParser(description="ASCII preview of a brand SVG.")
    parser.add_argument("svg", help="SVG file to preview")
    parser.add_argument("--cols", type=int, default=100, help="text columns (default 100)")
    args = parser.parse_args()
    path = Path(args.svg)
    if not path.exists():
        print(f"{path} is missing", file=sys.stderr)
        return 2
    lines, view = render_document(path, args.cols)
    print(f"{path}  viewBox {view[2]:g}x{view[3]:g}  preview {args.cols}x{len(lines)}")
    for line in lines:
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
