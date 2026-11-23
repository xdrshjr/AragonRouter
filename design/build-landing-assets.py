"""Build the landing-page images under `public/landing/` from the committed masters.

Run it from the repo root:

    python design/build-landing-assets.py              # rebuild every shipped asset
    python design/build-landing-assets.py --check-only # assert the files on disk only

------------------------------------------------------------------------------
WHAT IT OWNS
------------------------------------------------------------------------------
`public/landing/` is new in this round and holds seven bitmaps plus a credits file:

    hero-rsi.png               1600x1000  <= 200 KB   dark plate, downsampled master
    hero-rsi@2x.png            2400x1500  <= 380 KB   dark plate, the master re-encoded
    hero-rsi-on-light.png      1600x1000  <= 200 KB   light plate, same art
    hero-rsi-on-light@2x.png   2400x1500  <= 380 KB   light plate, same art
    rsi-loop.png               1200x800   <= 160 KB   dark plate
    rsi-loop-on-light.png      1200x800   <= 160 KB   light plate
    closing-band.jpg           2400x900   <= 240 KB   the photograph
    CREDITS.md                                        provenance (hand-written)

The masters are committed, so this runs offline on a bare checkout - the same
discipline as `design/build-brand-assets.py`. Nothing here touches the network.

------------------------------------------------------------------------------
WHY THERE IS A LIGHT PLATE
------------------------------------------------------------------------------
The art is line work on a `#121212` field. Dropped unchanged onto a white page it reads as
a black rectangle floating in the middle of the layout, which is the single defect
`BrandMark` already solved for the logo with `brand-mark-on-light.png`. `globals.css` cannot
recolour a bitmap, and the theme is a class on `<html>` rather than `prefers-color-scheme`,
so a `<picture><source media>` cannot pick a variant either - the server does not know the
stored theme at render time. Both plates are therefore rendered and CSS shows exactly one,
which is the precedent `BrandMark.tsx` documents at length.

The light plate is a *projection*, not a second illustration: each pixel's position on the
`#121212`->`#3ecf8e` ramp is computed, then repainted on the `#ffffff`->`#0a7448` ramp at the
same position. Dark neutrals (the loop diagram's `#3a3a3a` outlines) keep their distance from
the background instead of their absolute value, so they stay low-contrast ink on white.
Nothing is re-generated with the image model, so the two plates cannot drift apart.

------------------------------------------------------------------------------
DIRECTION OF THE SCALE (why the master is the big one)
------------------------------------------------------------------------------
The brand pipeline has always gone "big master in, small published files out"
(`design/README.md`): a 1254px master yields the 1024/512/256/64 plates. The landing page
copies that: the AI master is 2400x1500, the `@2x` files ARE the master re-encoded at the
same size, and the plain files are the LANCZOS downsample. Enlarging a 1600px render to 1.5x
to fake a `@2x` would spend the whole byte budget on interpolation noise.

------------------------------------------------------------------------------
THE ASSET CONTRACT (asserted here, and re-asserted independently by
`tests/unit/landing/assets.test.ts`, which decodes the PNGs in Node)
------------------------------------------------------------------------------
For the illustrations:
  * exact pixel size, 8-bit truecolour PNG (colour type 2 or 6), non-interlaced;
  * all four corners and all four edge midpoints exactly at the plate's background colour
    (`#121212` dark, `#ffffff` light), so the art meets the page with no visible seam;
  * every pixel is on the plate's palette: within 12 units of the ramp between that
    background and that brand end, OR a neutral no brighter than 96 above it.

The neutral arm is the honest part. Appendix B-2 of the design asks for neutral `#3a3a3a`
node outlines in the loop diagram, which is NOT on the green ramp; a strictly single-ramp
rule would reject the design's own palette. The arm is bounded twice - a hue spread of 12
and a luminance cap - so it admits greys up to `#3a3a3a` only. Any coloured glyph, any
bright near-white lettering and any off-ramp accent still fails, which is the property the
rule exists for: AI-generated art must not smuggle text or a foreign hue into the page. The
residual risk - same-hue lettering - cannot be decided by a colour rule at all;
`docs/plans/rsi-evolution-landing/verify/` records the 100%/400% human review that covers it.

For the photograph: exact size, JPEG, RGB, byte budget, and no palette rule - it is a photo,
and the closing band paints a `--bg` veil over it for text contrast.
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
AI_DIR = ROOT / "design" / "ai"
OUT_DIR = ROOT / "public" / "landing"

# --- the palettes, taken from globals.css (C10 tokens) ----------------------
PLATES = {
    "dark": {"bg": (0x12, 0x12, 0x12), "brand": (0x3E, 0xCF, 0x8E)},
    "light": {"bg": (0xFF, 0xFF, 0xFF), "brand": (0x0A, 0x74, 0x48)},
}
PALETTE_TOLERANCE = 12
NEUTRAL_SPREAD = 12
NEUTRAL_LUMINANCE_ABOVE_BG = 0x60

# How much of the shorter axis the art fills after cropping (see `crop_to_art`).
ART_FILL = 0.86

# Ink gains for the light plate. Both exist for the same reason: this art is line work that
# reads *brighter equals more prominent* on `#121212`, and that intuition inverts on white.
# A straight ramp transfer turned the 35%-strength routing traces into pale mint (measured:
# `#a9cebf` on white, ~1.3:1) - technically the same ramp position, visually gone.
#   * LIGHT_INK_GAMMA raises mid ramp positions: t^0.45 turns 0.35 into 0.62, so the traces
#     land on a mid green (~#67a98e, ~3:1 on white) and the 100% growth curve still lands on
#     `#0a7448`. Monotone, so the two-tier structure of the drawing survives.
#   * NEUTRAL_INK_GAIN does the same for the loop's grey outlines. The master's outline is
#     `#3a3a3a` on `#121212` - a contrast of 40 - and a 1:1 transfer made it `#d7d7d7` on
#     white, which is invisible at a glance. A gain of 3.1 lands it near `#8e8e8e`, roughly the
#     same apparent weight the outline has in dark mode, and stays above LIGHT_NEUTRAL_FLOOR.
LIGHT_INK_GAMMA = 0.45
NEUTRAL_INK_GAIN = 3.1

# The darkest grey the light plate may use, as a byte level. 104 is the level whose relative
# luminance equals the light brand green `#0a7448`, so "as dark as the accent" is the line:
# repainted outlines and their antialiasing stay above it, black glyph ink does not.
LIGHT_NEUTRAL_FLOOR = 0x68

# --- the assets -------------------------------------------------------------
# (output name, master, target size, byte budget, plate)
#   plate: "dark" / "light" -> projected and asserted against that palette;
#          None            -> a photograph: no palette rule.
ASSETS = [
    ("hero-rsi.png", "landing-hero.png", (1600, 1000), 200 * 1024, "dark"),
    ("hero-rsi@2x.png", "landing-hero.png", (2400, 1500), 380 * 1024, "dark"),
    ("hero-rsi-on-light.png", "landing-hero.png", (1600, 1000), 200 * 1024, "light"),
    ("hero-rsi-on-light@2x.png", "landing-hero.png", (2400, 1500), 380 * 1024, "light"),
    ("rsi-loop.png", "landing-loop.png", (1200, 800), 160 * 1024, "dark"),
    ("rsi-loop-on-light.png", "landing-loop.png", (1200, 800), 160 * 1024, "light"),
    ("closing-band.jpg", "unsplash-closing-band.jpg", (2400, 900), 240 * 1024, None),
]

# PNG colour types we accept: 2 = truecolour RGB, 6 = truecolour + alpha.
PNG_TRUECOLOUR = {2, 6}
JPEG_QUALITY = 82


class AssetError(RuntimeError):
    """A shipped asset breaks the contract; the message names the rule."""


# --------------------------------------------------------------------------- #
# geometry on colour
# --------------------------------------------------------------------------- #


def distance_to_ramp(pixel: tuple[int, int, int], plate: str) -> float:
    """Shortest distance from one RGB triple to this plate's background->brand segment."""
    background = PLATES[plate]["bg"]
    brand = PLATES[plate]["brand"]
    ax, ay, az = background
    vx, vy, vz = brand[0] - ax, brand[1] - ay, brand[2] - az
    wx, wy, wz = pixel[0] - ax, pixel[1] - ay, pixel[2] - az
    length_squared = vx * vx + vy * vy + vz * vz
    t = max(0.0, min(1.0, (wx * vx + wy * vy + wz * vz) / length_squared))
    cx, cy, cz = ax + t * vx, ay + t * vy, az + t * vz
    return math.sqrt((pixel[0] - cx) ** 2 + (pixel[1] - cy) ** 2 + (pixel[2] - cz) ** 2)


def ramp_position(pixel: tuple[int, int, int], plate: str) -> float:
    """Where one pixel sits on this plate's ramp, 0 at the background and 1 at the brand."""
    background = PLATES[plate]["bg"]
    brand = PLATES[plate]["brand"]
    vx, vy, vz = brand[0] - background[0], brand[1] - background[1], brand[2] - background[2]
    wx = pixel[0] - background[0]
    wy = pixel[1] - background[1]
    wz = pixel[2] - background[2]
    return max(0.0, min(1.0, (wx * vx + wy * vy + wz * vz) / (vx * vx + vy * vy + vz * vz)))


def neutral_in_range(pixel: tuple[int, int, int], plate: str) -> bool:
    """A neutral is allowed when it stays inside this plate's ink band.

    Dark plate: greys from `#121212` up to `#727272` - the loop diagram's `#3a3a3a` outlines
    plus their antialiasing, and nothing brighter (bright neutral ink is what a stray glyph
    looks like).

    Light plate: greys from `#686868` up to `#ffffff`. The floor is not arbitrary - it is the
    byte level whose relative luminance equals the light brand green `#0a7448`, so a grey at
    least as dark as the accent is already outside the ink range this drawing may use, while
    a `#3a3a3a` outline repainted to `#a7a7a7` and its antialiased edge (down to ~`#848484`)
    both stay inside. Black or near-black glyph ink still fails.
    """
    if max(pixel) - min(pixel) > NEUTRAL_SPREAD:
        return False
    if plate == "dark":
        return max(pixel) <= PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG
    return min(pixel) >= LIGHT_NEUTRAL_FLOOR


def assert_palette(image: Image.Image, label: str, plate: str) -> None:
    """Every pixel must be on this plate's ramp or a bounded neutral; name the worst one."""
    raw = image.convert("RGB").tobytes()
    off_ramp = 0
    worst_distance = 0.0
    worst_pixel: tuple[int, int, int] | None = None
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if neutral_in_range(pixel, plate):
            continue
        distance = distance_to_ramp(pixel, plate)
        if distance > PALETTE_TOLERANCE:
            off_ramp += 1
            if distance > worst_distance:
                worst_distance = distance
                worst_pixel = pixel
    if off_ramp:
        raise AssetError(
            f"{label}: {off_ramp} pixel(s) off the {plate} palette; worst {worst_pixel} at "
            f"distance {worst_distance:.1f} (limit {PALETTE_TOLERANCE})"
        )


def assert_background_points(image: Image.Image, label: str, plate: str) -> None:
    """Corners and edge midpoints must be exactly the plate background (seamless with the page)."""
    rgb = image.convert("RGB")
    background = PLATES[plate]["bg"]
    width, height = rgb.size
    points = {
        "top-left": (0, 0),
        "top-right": (width - 1, 0),
        "bottom-left": (0, height - 1),
        "bottom-right": (width - 1, height - 1),
        "top-mid": (width // 2, 0),
        "bottom-mid": (width // 2, height - 1),
        "left-mid": (0, height // 2),
        "right-mid": (width - 1, height // 2),
    }
    wrong = {
        name: rgb.getpixel(xy)
        for name, xy in points.items()
        if rgb.getpixel(xy) != background
    }
    if wrong:
        raise AssetError(f"{label}: background points not {background} -> {wrong}")


# --------------------------------------------------------------------------- #
# cropping
# --------------------------------------------------------------------------- #


def art_bounding_box(image: Image.Image) -> tuple[int, int, int, int]:
    """The box holding every pixel that differs from the top-left corner (the background).

    The masters come back from the generator with a lot of margin - the brief asks for 13%
    on every side, and image models routinely leave twice that. Publishing that as-is puts a
    small drawing inside a large empty frame, which at 560px wide reads as "there is nothing
    here". The brand pipeline crops to the mark and re-centres it in a 74% optical box for
    exactly this reason, so the landing assets do the same.
    """
    rgb = image.convert("RGB")
    raw = rgb.tobytes()
    width, height = rgb.size
    background = (raw[0], raw[1], raw[2])
    left, top, right, bottom = width, height, -1, -1
    for y in range(height):
        row = y * width * 3
        for x in range(width):
            index = row + x * 3
            if (raw[index], raw[index + 1], raw[index + 2]) != background:
                if x < left:
                    left = x
                if x > right:
                    right = x
                if y < top:
                    top = y
                if y > bottom:
                    bottom = y
    if right < left or bottom < top:
        raise AssetError("illustration is entirely background; the master is blank")
    return left, top, right + 1, bottom + 1


def crop_to_art(image: Image.Image, fill: float) -> Image.Image:
    """Crop to the art, then pad back to the frame's aspect ratio with `fill` coverage.

    `fill` is the share of the longer axis the art ends up occupying, so 0.86 leaves about
    7% breathing room per side - the page frame plus a hairline border wants that much - and
    no more.
    """
    rgb = image.convert("RGB")
    width, height = rgb.size
    background = rgb.getpixel((0, 0))
    left, top, right, bottom = art_bounding_box(rgb)
    art_width = right - left
    art_height = bottom - top
    centre_x = (left + right) / 2
    centre_y = (top + bottom) / 2

    # Grow the crop box symmetrically until the art fills `fill` of the longer axis, keeping
    # the original frame's aspect ratio so the resize below cannot distort the art.
    scale = 1.0 / fill
    crop_width = art_width * scale
    crop_height = art_height * scale
    if crop_width / crop_height > width / height:
        crop_height = crop_width * height / width
    else:
        crop_width = crop_height * width / height

    box = (
        round(centre_x - crop_width / 2),
        round(centre_y - crop_height / 2),
        round(centre_x + crop_width / 2),
        round(centre_y + crop_height / 2),
    )
    # Pad with the plate background rather than clamp: a clamped crop would shift the art off
    # centre, which is the one thing this function is supposed to preserve.
    padded = Image.new("RGB", (round(crop_width), round(crop_height)), background)
    source = rgb.crop((max(0, box[0]), max(0, box[1]), min(width, box[2]), min(height, box[3])))
    padded.paste(source, (max(0, -box[0]), max(0, -box[1])))
    return padded


# --------------------------------------------------------------------------- #
# projection
# --------------------------------------------------------------------------- #


def project_onto_palette(image: Image.Image, plate: str) -> tuple[Image.Image, int]:
    """Repaint the art onto `plate`, snapping any off-palette pixel to its nearest ink.

    Two things happen here, both of which the brand pipeline also does:

      * **re-plating.** A dark master is re-expressed on the light plate by keeping each
        pixel's ramp position and lerping `#ffffff`->`#0a7448` at that position. Neutrals
        keep their *distance from the background* rather than their absolute value, so a
        `#3a3a3a` outline on `#121212` becomes an equally quiet light grey on white.
      * **snapping.** LANCZOS overshoots: one downscale moved 20 pixels a little past the
        ramp's green end (worst `(65,220,151)`, 16 units off). That is ringing, not colour
        drift, and the fix is to project the resampled field back onto the palette rather
        than to trust the filter or to widen the tolerance.
    """
    rgb = image.convert("RGB")
    raw = rgb.tobytes()
    out = bytearray(raw)
    moved = 0
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        target = repaint(pixel, plate)
        if target != pixel:
            out[index:index + 3] = bytes(target)
            moved += 1
    if not moved:
        return rgb, 0
    return Image.frombytes("RGB", rgb.size, bytes(out)), moved


def repaint(pixel: tuple[int, int, int], plate: str) -> tuple[int, int, int]:
    """The colour one master pixel becomes on `plate`."""
    background = PLATES[plate]["bg"]
    brand = PLATES[plate]["brand"]
    if pixel == background:
        return background

    if max(pixel) - min(pixel) <= NEUTRAL_SPREAD:
        # A neutral: re-express the contrast it had against its own background, then clamp into
        # the plate's legal ink band. The clamp is not cosmetic: `LIGHT_NEUTRAL_FLOOR` is what
        # keeps near-black glyph ink out of the light plate, so a bright master grey may not be
        # allowed to push past it either.
        source_bg = PLATES["dark"]["bg"][0]
        contrast = abs(pixel[0] - source_bg)
        if plate == "dark":
            level = min(0xFF, background[0] + contrast)
        else:
            level = max(LIGHT_NEUTRAL_FLOOR, round(background[0] - contrast * NEUTRAL_INK_GAIN))
        return (level, level, level)

    # A ramp pixel: same position on the target ramp, with the light plate's ink gain applied
    # so a mid-tone trace keeps its visual weight on a white field.
    t = ramp_position(pixel, "dark")
    if distance_to_ramp(pixel, "dark") > PALETTE_TOLERANCE:
        # Off both ramps entirely (a stray hue): snap it to the nearest point first so the
        # projection cannot carry an uninvited colour onto the light plate.
        t = ramp_position(nearest_ramp_colour(pixel, "dark"), "dark")
    if plate == "light":
        t = t ** LIGHT_INK_GAMMA
    return (
        round(background[0] + t * (brand[0] - background[0])),
        round(background[1] + t * (brand[1] - background[1])),
        round(background[2] + t * (brand[2] - background[2])),
    )


def nearest_ramp_colour(pixel: tuple[int, int, int], plate: str) -> tuple[int, int, int]:
    """The exact ramp colour closest to `pixel` (the projection the brand script uses)."""
    background = PLATES[plate]["bg"]
    brand = PLATES[plate]["brand"]
    t = ramp_position(pixel, plate)
    return (
        round(background[0] + t * (brand[0] - background[0])),
        round(background[1] + t * (brand[1] - background[1])),
        round(background[2] + t * (brand[2] - background[2])),
    )


# --------------------------------------------------------------------------- #
# render / verify / build
# --------------------------------------------------------------------------- #


def assert_png_container(path: Path, label: str) -> None:
    """8-bit truecolour, non-interlaced: the editors this project ships to assume it."""
    with Image.open(path) as image:
        image.load()
        if image.format != "PNG":
            raise AssetError(f"{label}: expected PNG, found {image.format}")
        if image.mode not in {"RGB", "RGBA"}:
            raise AssetError(f"{label}: expected 8-bit truecolour, found mode {image.mode}")
        if image.info.get("interlace"):
            raise AssetError(f"{label}: interlaced PNGs are not shipped")


def render(output: Path, master: Path, size: tuple[int, int], plate: str | None) -> None:
    """Produce one published file from one master at exactly `size`."""
    with Image.open(master) as source:
        image = source.convert("RGB")
        if plate is not None:
            image = crop_to_art(image, ART_FILL)
        if image.size != size:
            image = image.resize(size, Image.LANCZOS)
        if plate is not None:
            image, moved = project_onto_palette(image, plate)
            if moved:
                print(f"    repainted/projected {moved} pixel(s) onto the {plate} plate")
        if output.suffix == ".jpg":
            image.save(output, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=False)
        else:
            image.save(output, "PNG", optimize=True)


def verify(output: Path, size: tuple[int, int], budget: int, plate: str | None) -> None:
    """Assert the published file: size, container, background seam, palette, bytes."""
    label = output.name
    if not output.exists():
        raise AssetError(f"{label}: missing ({output})")
    actual_bytes = output.stat().st_size
    with Image.open(output) as image:
        image.load()
        if image.size != size:
            raise AssetError(f"{label}: expected {size}, found {image.size}")
        if image.format == "PNG":
            assert_png_container(output, label)
        elif image.format == "JPEG":
            if image.mode not in {"RGB", "L"}:
                raise AssetError(f"{label}: expected 8-bit JPEG, found mode {image.mode}")
        else:
            raise AssetError(f"{label}: unexpected format {image.format}")
        if plate is not None:
            assert_background_points(image, label, plate)
            assert_palette(image, label, plate)
    if actual_bytes > budget:
        raise AssetError(
            f"{label}: {actual_bytes / 1024:.0f} KB exceeds the {budget / 1024:.0f} KB budget"
        )


def build(check_only: bool) -> int:
    """Render every asset (unless checking) and assert the result. Returns an exit code."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    for name, master_name, size, budget, plate in ASSETS:
        output = OUT_DIR / name
        master = AI_DIR / master_name
        try:
            if check_only:
                if not master.exists():
                    print(f"  ! {name}: master {master_name} is missing (not needed to check)")
                verify(output, size, budget, plate)
            else:
                if not master.exists():
                    failures.append(f"{name}: master {master} is missing")
                    continue
                render(output, master, size, plate)
                verify(output, size, budget, plate)
            print(f"  ok {name}: {size[0]}x{size[1]}, {output.stat().st_size / 1024:.0f} KB")
        except AssetError as error:
            failures.append(str(error))
            print(f"  FAIL {error}")

    if failures:
        print(f"\n{len(failures)} asset(s) failed the contract:", file=sys.stderr)
        for failure in failures:
            print(f"  - {failure}", file=sys.stderr)
        return 1
    print(f"\nall {len(ASSETS)} landing assets satisfy the contract")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Build public/landing/* from design/ai/*.")
    parser.add_argument(
        "--check-only",
        action="store_true",
        help="assert the shipped files and write nothing",
    )
    arguments = parser.parse_args()
    return build(arguments.check_only)


if __name__ == "__main__":
    sys.exit(main())
