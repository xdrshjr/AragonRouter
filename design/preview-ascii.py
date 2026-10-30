"""Render a logo PNG as terminal ASCII so the silhouette can be judged headlessly.

The brand pipeline runs on machines with no image viewer, and "is this mark
readable at 16px?" cannot be answered from aggregate statistics alone. This tool
downsamples the accent mask to a small grid and prints it, which is close enough
to eyeball a silhouette: one blob with clean diagonals is a mark, speckle or a
mushy gradient is not.

Dark plate -> `.`, accent ink -> `#`, mid blend -> `+`.

Usage:
    python design/preview-ascii.py design/ai/<master>.png
    python design/preview-ascii.py public/brand-mark.png --cols 16 --threshold 0.5

Exit code is 0 whenever the image could be read; this tool only reports, it
never fails a build. Contract enforcement lives in tests/unit/brand-assets.test.ts.
"""

from __future__ import annotations

import argparse

from PIL import Image

# C10 design tokens, used to flatten a transparent variant before previewing it.
BG = (0x12, 0x12, 0x12)

# A pixel is ink once it is at least this far towards the accent pole. Chosen to
# match the `> 25` greenness gate the test suite uses for the mark bounding box,
# so what this preview shows is what the contract measures.
INK_THRESHOLD = 25


def accent_grid(image: Image.Image, cols: int) -> list[list[float]]:
    """Downsample to a square grid of normalised greenness values in 0..1."""
    # Composite onto the dark plate first: the light-surface variant is
    # transparent, and without this every transparent pixel would still read as
    # brand green and the preview would claim 100% coverage.
    rgba = image.convert("RGBA")
    flat = Image.new("RGB", rgba.size, BG)
    flat.paste(rgba, (0, 0), rgba)
    small = flat.resize((cols, cols), Image.LANCZOS)
    pixels = small.load()
    grid: list[list[float]] = []
    for y in range(cols):
        row: list[float] = []
        for x in range(cols):
            red, green, blue = pixels[x, y]  # type: ignore[misc]
            # Greenness is the same separation the duotone projection uses:
            # mint reads far greener than it reads red.
            row.append(max(0.0, (green - red) / 145.0))
        grid.append(row)
    return grid


def render(grid: list[list[float]], threshold: float) -> str:
    """ASCII art for one grid, one line per row."""
    lines: list[str] = []
    for row in grid:
        lines.append(
            "".join("#" if value >= threshold else "+" if value >= threshold * 0.4 else "." for value in row)
        )
    return "\n".join(lines)


def coverage(grid: list[list[float]], threshold: float) -> float:
    """Fraction of cells that count as ink at this threshold."""
    cells = [value for row in grid for value in row]
    return sum(1 for value in cells if value >= threshold) / len(cells)


def main() -> int:
    parser = argparse.ArgumentParser(description="ASCII preview of a logo's accent mask.")
    parser.add_argument("image", help="PNG to preview")
    parser.add_argument("--cols", type=int, default=32, help="grid size (default 32)")
    parser.add_argument("--threshold", type=float, default=INK_THRESHOLD / 145.0,
                        help="ink cutoff in 0..1 greenness space (default ~0.17)")
    args = parser.parse_args()

    image = Image.open(args.image)
    grid = accent_grid(image, args.cols)
    print(f"{args.image}  {image.size[0]}x{image.size[1]}  grid {args.cols}x{args.cols}")
    print(render(grid, args.threshold))
    print(f"ink coverage at threshold {args.threshold:.2f}: {coverage(grid, args.threshold):.1%}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
