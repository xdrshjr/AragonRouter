"""Install or verify the approved switchboard landing artwork."""

import argparse
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs/imgs/landing-page-candidates/site-assets/landing"
OUTPUT = ROOT / "public/landing"

# Layout dimensions in pixels and maximum encoded size in KiB.
ASSETS = {
    "hero-evolution.png": (1440, 900, 220),
    "rsi-forge.png": (1600, 800, 230),
    "rsi-loop.png": (1200, 800, 245),
}
ASSETS.update({key.replace(".png", "-on-light.png"): spec for key, spec in ASSETS.items()})
ASSETS["closing-band.png"] = (2048, 768, 200)
ASSETS["open-graph.jpg"] = (1200, 630, 180)


def verify_source(path: Path, width: int, height: int, limit: int) -> None:
    if path.stat().st_size > limit * 1024:
        raise ValueError(f"{path.name} exceeds {limit} KiB")
    with Image.open(path) as image:
        image.load()
        expected = "JPEG" if path.suffix == ".jpg" else "PNG"
        if image.size != (width, height) or image.format != expected:
            raise ValueError(f"{path.name} must be a {width}x{height} {expected}")
        if expected == "PNG":
            colors = image.convert("RGBA")
            alpha = colors.getchannel("A")
            low, high = alpha.getextrema()
            if low != 0 or high < 200:
                raise ValueError(f"{path.name} needs transparent space and visible artwork")
            corners = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1)]
            if any(alpha.getpixel(point) for point in corners):
                raise ValueError(f"{path.name} has a painted background corner")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-only", action="store_true", help="verify without writing")
    args = parser.parse_args()
    try:
        for name, spec in ASSETS.items():
            verify_source(SOURCE / name, *spec)
        if not args.check_only:
            OUTPUT.mkdir(parents=True, exist_ok=True)
        for name in ASSETS:
            target = OUTPUT / name
            artwork = (SOURCE / name).read_bytes()
            if args.check_only:
                if target.read_bytes() != artwork:
                    raise ValueError(f"{name} differs from the approved export")
            else:
                target.write_bytes(artwork)
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    print(f"Verified {len(ASSETS)} switchboard landing assets.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
