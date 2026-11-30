"""Read-only measurement of the jade channels in the published landing illustrations.

Why this exists: the redesign traces the hero's channels with an SVG overlay (a packet that
enters, reaches the junction, splits three ways and loops back). An overlay drawn from
guesswork lands a few percent off the bitmap and reads as a defect at every size, because
the overlay and the bitmap scale together. The waypoints in `../spec.md` come from this
script, so they can be re-derived instead of trusted.

It reads committed PNGs and prints numbers. It writes nothing.

    python docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py
    python docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py --step 40
    python docs/plans/landing-benchmark-rsi-redesign/tools/measure_channels.py --verify-paths

`--verify-paths` samples the overlay paths the spec publishes and checks that every sample
lands on jade in `public/landing/hero-rsi.png`. It exits 1 when one does not, which is the
signal to re-measure before touching the constants in `landing-content.ts`.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[4]
TARGETS = (
    ("hero", ROOT / "public" / "landing" / "hero-rsi.png"),
    ("loop", ROOT / "public" / "landing" / "rsi-loop.png"),
)

# The overlay paths of `../spec.md` section 5.5.2, in the 1600x1000 space of the hero plate.
# Keep them identical to `HERO_FLOW` in `src/components/landing/landing-content.ts`.
HERO_JUNCTION = (919, 437)
HERO_STRAIGHTS = (
    ("entry", (196, 512), (886, 443)),
    ("upper", (948, 408), (1300, 273)),
    ("middle", (950, 436), (1372, 392)),
    ("loopback-1", (960, 467), (1120, 485)),
)
HERO_CURVE = ((1120, 485), (1190, 494), (1230, 515), (1250, 550))
HERO_TAIL = ((1250, 550), (1271, 590))

Point = tuple[float, float]


def is_jade(red: int, green: int, blue: int) -> bool:
    """Brand green and its antialiased neighbours: green clearly above both other channels."""
    return green > 120 and green - red > 45 and green - blue > 20


def runs(column: list[bool]) -> list[tuple[int, int]]:
    """Contiguous `True` stretches of one column, as inclusive `(start, end)` pairs."""
    found: list[tuple[int, int]] = []
    start: int | None = None
    for y, hit in enumerate(column):
        if hit and start is None:
            start = y
        elif not hit and start is not None:
            found.append((start, y - 1))
            start = None
    if start is not None:
        found.append((start, len(column) - 1))
    return found


def measure(name: str, path: Path, step: int) -> None:
    if not path.exists():
        print(f"{name}: missing {path}")
        return
    with Image.open(path) as source:
        image = source.convert("RGB")
    width, height = image.size
    print(f"{name}: {width}x{height}  ({path.relative_to(ROOT).as_posix()})")
    for x in range(0, width, step):
        column = [is_jade(*image.getpixel((x, y))) for y in range(height)]
        found = runs(column)
        if not found:
            continue
        described = "  ".join(f"y{start}-{end}" for start, end in found)
        print(f"  x={x:<5} {described}")


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def on_straight(start: Point, end: Point, t: float) -> Point:
    return (lerp(start[0], end[0], t), lerp(start[1], end[1], t))


def on_cubic(a: Point, c1: Point, c2: Point, b: Point, t: float) -> Point:
    u = 1 - t
    return (
        u**3 * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t**3 * b[0],
        u**3 * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t**3 * b[1],
    )


def verify_paths(path: Path) -> int:
    """Every sample of every overlay path must land on jade. Returns an exit code."""
    with Image.open(path) as source:
        image = source.convert("RGB")
    samples: list[tuple[str, float, Point]] = []
    for name, start, end in HERO_STRAIGHTS:
        samples += [(name, t, on_straight(start, end, t)) for t in (0, 0.2, 0.4, 0.6, 0.8, 1.0)]
    samples += [("loopback-2", t, on_cubic(*HERO_CURVE, t)) for t in (0.1, 0.25, 0.5, 0.75, 0.9)]
    samples += [("loopback-3", t, on_straight(*HERO_TAIL, t)) for t in (0.2, 0.5, 0.8, 1.0)]

    misses = 0
    for name, t, (x, y) in samples:
        pixel = image.getpixel((round(x), round(y)))
        ok = is_jade(*pixel)
        misses += 0 if ok else 1
        print(f"  {'ok  ' if ok else 'MISS'} {name:<11} t={t:<4} ({x:7.1f}, {y:6.1f}) rgb={pixel}")
    print(f"junction centre {HERO_JUNCTION}: {len(samples) - misses}/{len(samples)} samples on jade")
    return 1 if misses else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Print the jade channel centre lines.")
    parser.add_argument("--step", type=int, default=20, help="column stride in pixels")
    parser.add_argument("--target", choices=["hero", "loop", "all"], default="all")
    parser.add_argument(
        "--verify-paths",
        action="store_true",
        help="check the spec's overlay waypoints against the hero plate instead of measuring",
    )
    arguments = parser.parse_args()
    if arguments.verify_paths:
        return verify_paths(TARGETS[0][1])
    for name, path in TARGETS:
        if arguments.target not in {"all", name}:
            continue
        measure(name, path, arguments.step)
        print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
