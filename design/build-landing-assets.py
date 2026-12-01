"""Build the landing-page images under `public/landing/` from the committed masters.

Run it from the repo root:

    python design/build-landing-assets.py              # rebuild every shipped asset
    python design/build-landing-assets.py --check-only # assert the files on disk only

------------------------------------------------------------------------------
WHAT IT OWNS
------------------------------------------------------------------------------
`public/landing/` holds six bitmaps plus a credits file:

    hero-evolution.png         1536x960   <= 300 KB   rendered plate: armoured robot warrior
    rsi-forge.png              1600x800   <= 300 KB   rendered plate: the three-beat robot
    rsi-loop.png               1200x800   <= 160 KB   dark plate
    rsi-loop-on-light.png      1200x800   <= 160 KB   light plate
    closing-band.jpg           2400x900   <= 240 KB   a crop of the retired flat hero master
    open-graph.jpg             1200x630   <= 180 KB   that master plus the brand mark
    CREDITS.md                                        provenance (hand-written)

The masters are committed, so this runs offline on a bare checkout - the same
discipline as `design/build-brand-assets.py`. Nothing here touches the network.

------------------------------------------------------------------------------
WHY THERE IS A LIGHT PLATE
------------------------------------------------------------------------------
The art is a solid graphite composition on a `#121212` field. Dropped unchanged onto a
white page it reads as a black rectangle floating in the middle of the layout, which is
the single defect `BrandMark` already solved for the logo with `brand-mark-on-light.png`.
`globals.css` cannot recolour a bitmap, and the theme is a class on `<html>` rather than
`prefers-color-scheme`, so a `<picture><source media>` cannot pick a variant either - the
server does not know the stored theme at render time. Both plates are therefore rendered
and CSS shows exactly one, which is the precedent `BrandMark.tsx` documents at length.

The light plate is a *projection*, not a second illustration: each pixel's position on the
`#121212`->`#3ecf8e` ramp is computed, then repainted on the `#ffffff`->`#0a7448` ramp at the
same position. Dark neutrals (the graphite plates' `#3e3e3e` faces and their cast shadows)
keep their distance from the background instead of their absolute value, so they stay
low-contrast ink on white. Nothing is re-generated with the image model, so the two plates
cannot drift apart.

The two *rendered* plates have no light twin on purpose. A 3D render cannot be re-projected the
way a flat drawing can (its background and its darkest shadows are the same colour, so "position
on the ramp" stops meaning anything), and the page shows both of them inside a bordered dark
stage that is identical in either theme - the same way a dark product photograph sits on a light
page. `ThemedImage` therefore only ever serves the loop illustration.

------------------------------------------------------------------------------
THE MASTER DOMAIN (pipeline order, and why it is fixed)
------------------------------------------------------------------------------
The illustrations come from an image model, and a generated frame is not yet a shippable
asset: it arrives with a vignette, a specular ridge that is brighter than the palette
allows, film grain the brief explicitly forbade, and a lot of margin. Seven steps, in this
order, all in the *master's* domain:

  1. `flatten_field`   - press the near-background ring at the frame edge onto the master's
                         own background colour, so the seam against the page is exact;
  2. `crop_to_art`     - crop to the drawing and re-centre it in an 86% optical box. It reads
                         the background from `(0, 0)`, which is why it must follow step 1;
  3. `flatten_texture` - a *selective* median plus flat-plate snap that removes the
                         sandblasted texture the generator puts on the plates ("flat
                         editorial illustration, solid shapes" is what the brief asked for)
                         and steps over every edge;
  4. `resize`          - LANCZOS to the published size. Before the ink clamp, so the
                         resampler cannot reintroduce an out-of-range highlight afterwards;
  5. `compress_ink`    - clamp *neutral* pixels only, against `INK_CEILING`;
  6. `project_onto_palette` - the existing re-plating pass, which also snaps any residual
                         off-ramp pixel (a stray hue, or a neutral the clamp could not save)
                         onto the ramp.

Step 3 is an addition to the approved design, recorded in its `## 实施过程发现的方案缺陷`
section: without it the new hero costs 246 KB at 1600x1000 (versus the 200 KB budget) and
the eight-file total lands near 1.7 MB, i.e. 1.7x the 1 MB ceiling the asset test enforces.
It only touches pixels that carry no hue, so the brand green and every ramp colour survive
untouched, and it is the identity on a master that is already flat - which is why the
previous masters still rebuild byte for byte.

Step 4 must never touch the ramp, and step 5's neutral branch now shares the same ceiling.
The brand green `#3ecf8e` is the brightest thing in this art by design (measured relative
luminance 171.5), so a global "compress the brightest 99.5% of pixels" pass would quietly
darken the only accent colour by ~40% while still passing the palette assertion - the
pixels would stay on the ramp, just lower down it. `tests/unit/landing/assets.test.ts`
cannot see that, which is why the clamp is restricted to neutrals and why
`docs/plans/landing-visual-refresh/spec.md` AC-16 pins the pipeline's identity on the
previous masters: with the same six illustrations and no art change, the rebuild must be
byte-identical to what is committed.

------------------------------------------------------------------------------
DIRECTION OF THE SCALE (why the master is the big one)
------------------------------------------------------------------------------
The brand pipeline has always gone "big master in, small published files out"
(`design/README.md`): a 1254px master yields the 1024/512/256/64 plates. The flat landing art
copies that: the AI master is 2560x1600 and the published files are downsamples of it. Enlarging
a 1600px render to fake a `@2x` would spend the whole byte budget on interpolation noise. The
rendered masters are committed at the generator's *native* size, never
at the larger size the prompt asked for: the current pair, `landing-warrior-hero-v1.png` and
`landing-warrior-forge-v1.png`, are 1586x992 and 1774x887 as the generator returned them.
Upscaling adds no detail and would only obscure which pixels the model actually produced.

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

The neutral arm is the honest part. The composition is graphite: its plate faces, bevels and
cast shadows are grey, which is NOT on the green ramp; a strictly single-ramp rule would
reject the design's own palette. The arm is bounded twice - a hue spread of 12 and a
luminance cap - so it admits the greys this art is made of and nothing brighter. Any coloured
glyph, any bright near-white lettering and any off-ramp accent still fails, which is the
property the rule exists for: AI-generated art must not smuggle text or a foreign hue into
the page. The residual risk - same-hue lettering - cannot be decided by a colour rule at
all; the 100%/400% human review in `docs/plans/landing-visual-refresh/verify/walkthrough.md`
covers it.

For the rendered plates (`hero-evolution.png`, `rsi-forge.png`) the colour rule is a *hue band*
instead of a ramp, because a shaded object needs the whole grey range: every pixel is either
grey (its channels differ by at most 6 levels, at any lightness - the graphite's highlights and
shadows) or
inside the jade band (hue 140..165 degrees, the brand green `#3ecf8e` sits at 153). The eight
perimeter points are exactly `#121212` like every other plate: `flatten_field_soft` lays the
render's grainy near-black field onto the page colour, fading back in above luma 18 so the
slabs' darkest faces (24..29) keep their shading, and keeps every chromatic pixel whole. It is
also what brings the hero plate from 520 KB to about 240 KB - the grain was most of the file.
`render_rendered` enforces the band by
projection - pixels of the green family are pulled into it and every other hue is drained to
grey - so the assertion can only fail if the projection itself is broken. It cannot see a grey
glyph; the human review is the only guard against lettering, as it always was.

For the photograph-shaped files (`closing-band.jpg`, `open-graph.jpg`): exact size, JPEG,
RGB and a byte budget, with no palette rule - one is a veil-covered band and the other is a
share card, and neither is a palette projection. The closing band additionally has to keep
enough ink to survive the section's `opacity-70` veil, which is measured, not eyeballed:
composited luminance p99 >= 60 (somewhere on the band there is a real highlight; a bare
plate face lands near 23) and p95 >= 38 (the band is not flat). A window that fails both is
abandoned for the next one, and if all four fail the band falls back to the retired
photograph rather than shipping a strip that reads as an empty black band.
"""

from __future__ import annotations

import argparse
import colorsys
import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
AI_DIR = ROOT / "design" / "ai"
OUT_DIR = ROOT / "public" / "landing"
BRAND_DIR = ROOT / "public" / "brand"

# --- the palettes, taken from globals.css (C10 tokens) ----------------------
PLATES = {
    "dark": {"bg": (0x12, 0x12, 0x12), "brand": (0x3E, 0xCF, 0x8E)},
    "light": {"bg": (0xFF, 0xFF, 0xFF), "brand": (0x0A, 0x74, 0x48)},
}
PALETTE_TOLERANCE = 12
NEUTRAL_SPREAD = 12
NEUTRAL_LUMINANCE_ABOVE_BG = 0x60

# The brightest neutral the *dark* plate may keep, as a byte level: the dark plate's own cap
# (`0x12 + 0x60 = 0x72`, asserted by `neutral_in_range` and by `assets.test.ts`), less two
# bytes so the LANCZOS ripple around a clamped ridge still lands inside. It is derived, not
# written down, because the light plate has a *floor* at the same order of magnitude
# (`LIGHT_NEUTRAL_FLOOR = 0x68`) and the two are easy to confuse.
INK_CEILING = PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG - 2

# How close to the background a pixel has to be before `flatten_field` presses it flat, and
# how wide the ring is that it works on, as a share of the frame.
FIELD_TOLERANCE = 12
FIELD_MARGIN_FRACTION = 0.10

# Grain removal. The window is in master pixels; `TEXTURE_SPREAD` is the widest neutral
# range (in byte levels) a neighbourhood may have and still count as texture rather than
# structure. Above it there is an edge, and an edge is never smoothed.
# `TEXTURE_LADDER` is the flat-plate grid the textured areas are snapped onto: ten flats
# across the dark plate's legal band, which at 1600px wide still reads as a smooth bevelled
# plate and costs a third of what a photographic gradient costs. The step is not free to be
# arbitrary - it has to be one that leaves every grey the *committed* art already uses where
# it is (4, 8 and 10 all do, 6, 12 and 16 do not), or the six illustrations stop rebuilding
# byte for byte and AC-16 loses its meaning.
DESPECKLE_SIZE = 5
TEXTURE_SPREAD = 12
TEXTURE_LADDER = 10

# How much of the shorter axis the art fills after cropping (see `crop_to_art`).
ART_FILL = 0.86

# Ink gains for the light plate. Both exist for the same reason: this art reads *brighter
# equals more prominent* on `#121212`, and that intuition inverts on white. A straight ramp
# transfer turned a mid-tone trace into pale mint (measured `#a9cebf` on white, ~1.3:1) -
# technically the same ramp position, visually gone.
#   * LIGHT_INK_GAMMA raises mid ramp positions: t^0.45 turns 0.35 into 0.62, so the traces
#     land on a mid green (~#67a98e, ~3:1 on white) and the 100% growth curve still lands on
#     `#0a7448`. Monotone, so the two-tier structure of the drawing survives.
#   * NEUTRAL_INK_GAIN does the same for the graphite greys. The master's plate face is
#     `#3e3e3e` on `#121212` - a contrast of 44 - and a 1:1 transfer made it `#d7d7d7` on
#     white, which is invisible at a glance. A gain of 3.1 lands it near `#8e8e8e`, roughly
#     the same apparent weight the plate has in dark mode, and stays above LIGHT_NEUTRAL_FLOOR.
LIGHT_INK_GAMMA = 0.45
NEUTRAL_INK_GAIN = 3.1

# The darkest grey the light plate may use, as a byte level. 104 is the level whose relative
# luminance equals the light brand green `#0a7448`, so "as dark as the accent" is the line:
# repainted greys and their antialiasing stay above it, black glyph ink does not.
LIGHT_NEUTRAL_FLOOR = 0x68

# --- the closing band ------------------------------------------------------
# The band is a crop of the hero master, not a separate render: a second generation would
# cost another JPEG round trip and could drift from the art above it. The fractions are the
# vertical window of a 1600px-tall master expressed as shares (0.219 * 1600 = 350,
# 0.781 * 1600 = 1250), so a master that arrives at a different size still yields the same
# picture. The published size equals the crop size, which makes the whole step a copy: a
# 2560->2400 *narrowing* would squash the graphite plates' straight edges by 6.25%, and a
# straight edge is exactly where the eye notices that.
CROP_BOX_FRACTIONS = (0.0, 0.219, 1.0, 0.781)
BAND_SIZE = (2400, 900)
BAND_WINDOW_ORDER = ("centre", "left-1/6", "right-1/6", "higher")
# Composited luminance floors under the page's `bg-bg opacity-70` veil
# (`0.7 * 18 + 0.3 * pixel`). See the module docstring for the arithmetic.
BAND_INK_P95 = 38
BAND_INK_P99 = 60

# --- the share card --------------------------------------------------------
OG_SIZE = (1200, 630)
# Same 1.91:1 ratio as `OG_SIZE`, so the downscale below is exactly 2x and no axis is
# squashed relative to the other.
OG_CROP_SIZE = (2400, 1260)
OG_MARK_SIZE = 96
OG_MARK_AT = (72, 72)
OG_MARK_BACKGROUND = PLATES["dark"]["bg"]
OG_BUDGET = 180 * 1024

CLOSING_BAND = "closing-band.jpg"
OG_CARD = "open-graph.jpg"
BAND_FALLBACK_MASTER = "unsplash-closing-band.jpg"

# --- the assets -------------------------------------------------------------
# (output name, master, target size, byte budget, plate)
#   plate: "dark" / "light" -> projected and asserted against that palette;
#          "rendered"      -> hue-band projection (`render_rendered`), no light twin;
#          None            -> a photograph-shaped file: no palette rule.
#
# The flat hero master is no longer published as an illustration: the hero is a rendered plate
# now, and the retired master survives only as the source of the closing band and the share
# card, which is what keeps those two files byte-identical across this change.
FLAT_HERO_MASTER = "landing-hero-v2.png"
ASSETS = [
    ("hero-evolution.png", "landing-warrior-hero-v1.png", (1536, 960), 300 * 1024, "rendered"),
    ("rsi-forge.png", "landing-warrior-forge-v1.png", (1600, 800), 300 * 1024, "rendered"),
    ("rsi-loop.png", "landing-loop-v2.png", (1200, 800), 160 * 1024, "dark"),
    ("rsi-loop-on-light.png", "landing-loop-v2.png", (1200, 800), 160 * 1024, "light"),
    (CLOSING_BAND, FLAT_HERO_MASTER, BAND_SIZE, 240 * 1024, None),
    (OG_CARD, FLAT_HERO_MASTER, OG_SIZE, OG_BUDGET, None),
]

# --- the rendered plates ----------------------------------------------------
# A rendered plate keeps the whole grey range (a shaded object needs it) and exactly one hue.
RENDERED = "rendered"
# Degrees. The brand green `#3ecf8e` has hue 153; this band is the only hue the page may show.
RENDERED_HUE_BAND = (140.0, 165.0)
# The narrower band the projection writes to, leaving room for 8-bit rounding on the way back to
# RGB: a faint jade pixel can drift a few degrees once its channels are rounded.
RENDERED_HUE_CLAMP = (147.0, 158.0)
# Hues the projection may pull into the band: green, spring green and the teal side of cyan.
RENDERED_GREEN_FAMILY = (95.0, 195.0)
# A pixel whose channels differ by at most this many levels is grey, whatever its hue ratio says.
# It is a spread and not an HSV saturation on purpose: near black, `(6, 7, 6)` is rounding noise
# yet reads as saturation 0.14.
RENDERED_NEUTRAL_CHROMA = 6
# Below this chroma the projection does not keep a tint at all: too faint to survive rounding.
RENDERED_JADE_MIN_CHROMA = 12
# The field of a render (`flatten_field_soft`): luma at or below the first level becomes exactly
# the page background, at or above the second the pixel is kept, and in between it fades back in.
# Measured on both masters: the generator's grain spans 13..16 and the slabs' darkest lit faces
# sit at 24..29, so the window has to be narrow - 26 (the first try) flattened the bottom half
# of the hero hexagon and left the left piece of the triptych without a lower silhouette.
RENDERED_FIELD_FLAT_LUMA = 18
RENDERED_FIELD_KEEP_LUMA = 22
# Blur on the keep-mask, in published pixels, so the field never meets the art on a contour.
RENDERED_FIELD_SOFTNESS = 6
# Widest luma range a neighbourhood may have and still count as grain for `smooth_rendered_texture`.
RENDERED_TEXTURE_SPREAD = 48

# PNG colour types we accept: 2 = truecolour RGB, 6 = truetruecolour + alpha.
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


def relative_luminance(pixel: tuple[int, int, int]) -> float:
    """Rec. 709 luma. Used only for the band's ink floors, never for a palette decision."""
    return 0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2]


def neutral_in_range(pixel: tuple[int, int, int], plate: str) -> bool:
    """A neutral is allowed when it stays inside this plate's ink band.

    Dark plate: greys from `#121212` up to `#727272` - the graphite plates, their cast
    shadows and their bevelled highlight edge, and nothing brighter (bright neutral ink is
    what a stray glyph looks like).

    Light plate: greys from `#686868` up to `#ffffff`. The floor is not arbitrary - it is the
    byte level whose relative luminance equals the light brand green `#0a7448`, so a grey at
    least as dark as the accent is already outside the ink range this drawing may use, while
    a `#3e3e3e` plate repainted to `#c4c4c4` and its antialiased edge both stay inside. Black
    or near-black glyph ink still fails.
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


def perimeter_points(image: Image.Image) -> dict[str, tuple[int, int]]:
    """The four corners and the four edge midpoints: where a seam between art and page would show."""
    width, height = image.size
    return {
        "top-left": (0, 0),
        "top-right": (width - 1, 0),
        "bottom-left": (0, height - 1),
        "bottom-right": (width - 1, height - 1),
        "top-mid": (width // 2, 0),
        "bottom-mid": (width // 2, height - 1),
        "left-mid": (0, height // 2),
        "right-mid": (width - 1, height // 2),
    }


def assert_background_points(image: Image.Image, label: str, plate: str) -> None:
    """Corners and edge midpoints must be exactly the plate background (seamless with the page)."""
    rgb = image.convert("RGB")
    background = PLATES[plate]["bg"]
    wrong = {
        name: rgb.getpixel(xy)
        for name, xy in perimeter_points(rgb).items()
        if rgb.getpixel(xy) != background
    }
    if wrong:
        raise AssetError(f"{label}: background points not {background} -> {wrong}")


def flatten_field_soft(image: Image.Image) -> Image.Image:
    """Lay the near-black field of a rendered plate flat onto the page background, softly.

    A generated render has no background, only a field: near-black grain that reads 13..16 where
    the page is 18, and it is what made the plate cost 520 KB as a PNG - the grain is one or two
    bits of entropy per pixel across most of the frame. Pixels at or below
    `RENDERED_FIELD_FLAT_LUMA` become exactly `#121212`; between there and
    `RENDERED_FIELD_KEEP_LUMA` the original fades back in, so a soft shadow or reflection still
    rises smoothly out of the field instead of meeting it on a contour. The mask is blurred for
    the same reason, and anything that carries chroma - the jade, its glow, its reflection - is
    kept whole wherever it is.

    This is `flatten_field` for a picture that has gradients. That one only paints the corner
    blocks, which is right for flat art and wrong here: it left four faint rectangles.
    """
    weight = image.convert("L").point(
        [
            0 if level <= RENDERED_FIELD_FLAT_LUMA
            else 255 if level >= RENDERED_FIELD_KEEP_LUMA
            else round(255 * (level - RENDERED_FIELD_FLAT_LUMA) / (RENDERED_FIELD_KEEP_LUMA - RENDERED_FIELD_FLAT_LUMA))
            for level in range(256)
        ]
    )
    tinted = channel_spread(image).point(
        binary(range(256), lambda level: level > RENDERED_NEUTRAL_CHROMA)
    )
    keep = ImageChops.lighter(weight, tinted).filter(ImageFilter.GaussianBlur(RENDERED_FIELD_SOFTNESS))
    return Image.composite(image, Image.new("RGB", image.size, PLATES["dark"]["bg"]), keep)


# --------------------------------------------------------------------------- #
# the master domain: flatten, crop, clamp
# --------------------------------------------------------------------------- #


def flatten_field(
    image: Image.Image,
    background: tuple[int, int, int] = PLATES["dark"]["bg"],
    tolerance: int = FIELD_TOLERANCE,
) -> tuple[Image.Image, int]:
    """Press the near-background ring at the frame edge flat onto `background`.

    `assert_background_points` wants the eight perimeter points to be *exactly* the plate
    background; a generated frame arrives with a faint vignette, so the corners come back at
    `(19, 18, 18)` or `(24, 22, 23)` and the illustration shows a hairline seam against the
    page. This makes "is the background flat enough" a guarantee instead of luck, and it also
    steadies `art_bounding_box`, which takes the corner as the background by definition.

    It works on the outer `FIELD_MARGIN_FRACTION` ring only, and there is a measured reason:
    applied to the whole frame it also repaints the art's own dark inner shadows (the
    authored `landing-hero.png` has 2882 such pixels, all of them inside the picture), which
    would make the pipeline look like it changed art it did not change. A seam can only ever
    be at the frame edge, so that is where this belongs. It is the identity on a master whose
    edge is already flat, which is what keeps the rebuild byte-comparable.

    The reference is the master's own corner colour, and the replacement is `background`:
    the two agree on a well-formed master, and disagreeing means the generator drifted off
    the plate, in which case the plate wins.
    """
    rgb = image.convert("RGB")
    reference = relative_luminance(rgb.getpixel((0, 0)))
    width, height = rgb.size
    margin_x = max(1, int(width * FIELD_MARGIN_FRACTION))
    margin_y = max(1, int(height * FIELD_MARGIN_FRACTION))
    raw = rgb.tobytes()
    out = bytearray(raw)
    rewritten = 0
    for y in range(height):
        if margin_y <= y < height - margin_y:
            continue
        row = y * width * 3
        for x in range(width):
            if margin_x <= x < width - margin_x:
                continue
            index = row + x * 3
            pixel = (raw[index], raw[index + 1], raw[index + 2])
            if pixel == background:
                continue
            if abs(relative_luminance(pixel) - reference) <= tolerance:
                out[index:index + 3] = bytes(background)
                rewritten += 1
    if not rewritten:
        return rgb, 0
    return Image.frombytes("RGB", rgb.size, bytes(out)), rewritten


def texture_mask(image: Image.Image, size: int = DESPECKLE_SIZE,
                 spread: int = TEXTURE_SPREAD) -> Image.Image:
    """An 8-bit mask of the pixels whose neighbourhood is *texture* instead of structure.

    Two independent tests have to pass, which is what keeps this pass invisible on art that
    is already clean:

      * the widest range inside the `size` window is at most `spread` levels - a step edge
        (the plate's silhouette, a channel's wall) is far wider than that and is excluded;
      * the pixel itself is neutral - the median is a grey, so a saturated pixel may never
        be pulled towards it, and the brand green is never inside the mask.
    """
    rgb = image.convert("RGB")
    luma = rgb.convert("L")
    local_range = ImageChops.subtract(
        luma.filter(ImageFilter.MaxFilter(size)),
        luma.filter(ImageFilter.MinFilter(size)),
    )
    flat_neighbourhood = local_range.point(lambda value: 0xFF if value <= spread else 0x00)
    red, green, blue = rgb.split()
    near_grey = ImageChops.multiply(
        ImageChops.difference(red, green).point(lambda value: 0xFF if value <= NEUTRAL_SPREAD else 0x00),
        ImageChops.difference(green, blue).point(lambda value: 0xFF if value <= NEUTRAL_SPREAD else 0x00),
    )
    # The field around the art is *not* texture. It is the plate the page sits on, and moving
    # it would either break the exact-background seam the asset contract requires or leave a
    # faint patch where the median averaged the frame edge with the drawing's margin.
    background = rgb.getpixel((0, 0))
    corner = Image.new("RGB", rgb.size, background)
    distance_to_background = ImageChops.difference(rgb, corner).convert("L")
    in_the_art = distance_to_background.point(
        lambda value: 0xFF if value > FIELD_TOLERANCE else 0x00
    )
    candidate = ImageChops.multiply(
        ImageChops.multiply(flat_neighbourhood, near_grey), in_the_art
    )
    # A *field* is wide. A stroke, an outline or an antialiased edge is a couple of pixels
    # across and must keep its exact value, so the mask is opened: erode it until only areas
    # at least `size` thick survive, then grow it back to cover those areas' rims. This is
    # what lets the same pass be the identity on line work and effective on a plate.
    field = candidate.filter(ImageFilter.MinFilter(size)).filter(ImageFilter.MaxFilter(size))
    return field


def snap_plates(image: Image.Image, step: int = TEXTURE_LADDER) -> Image.Image:
    """Snap neutral pixels onto a `step` ladder inside the dark plate's legal band.

    The composition is made of flat grey plates, and the generator shades them with a
    photographic gradient. Rounding those neutrals onto a coarse grid is the literal reading
    of "flat editorial illustration, solid shapes" - and because a flat run of one value
    costs a fraction of a slow crawl of adjacent values, it is also where the byte budget is
    won. Only neutrals move, so no ramp pixel - and in particular not the brand green - can be
    touched, and the result is clamped to the same band `neutral_in_range` accepts.
    """
    rgb = image.convert("RGB")
    raw = rgb.tobytes()
    out = bytearray(raw)
    base = PLATES["dark"]["bg"][0]
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if max(pixel) - min(pixel) > NEUTRAL_SPREAD:
            continue
        level = max(base, min(INK_CEILING, round(max(pixel) / step) * step))
        target = (level, level, level)
        if target != pixel:
            out[index:index + 3] = bytes(target)
    return Image.frombytes("RGB", rgb.size, bytes(out))


def flatten_texture(
    image: Image.Image,
    size: int = DESPECKLE_SIZE,
    spread: int = TEXTURE_SPREAD,
    step: int = TEXTURE_LADDER,
) -> tuple[Image.Image, int]:
    """Median the sandblasted texture out of the plates, and leave every edge where it was.

    The generator shades the graphite plates with a texture the brief had asked it not to add,
    and PNG pays for it twice: once in entropy, and once again because the light plate's
    `NEUTRAL_INK_GAIN` multiplies every one-level wobble by 3.1, which is what turns a mild
    texture into visible mottling on white. Measured on the current master: 246 KB with the
    texture, 119 KB without it, against a 200 KB budget and a 1 MB total for eight files.

    Both operations are *selective* (`texture_mask`): a pixel is only replaced when its own
    neighbourhood is already flat, so no silhouette, bevel or channel wall can move. That is
    also what keeps this pass honest - on the committed masters the mask is empty, the image
    comes back untouched, and the six illustrations still rebuild byte for byte (AC-16 in
    `docs/plans/landing-visual-refresh/spec.md`).
    """
    rgb = image.convert("RGB")
    if size <= 1:
        return rgb, 0
    mask = texture_mask(rgb, size, spread)
    if not mask.getbbox():
        return rgb, 0
    smoothed = snap_plates(rgb.filter(ImageFilter.MedianFilter(size)), step)
    covered = sum(1 for value in mask.tobytes() if value)
    return Image.composite(smoothed, rgb, mask), covered


def compress_ink(
    image: Image.Image,
    ceiling: int = INK_CEILING,
) -> tuple[Image.Image, int]:
    """Bring a too-bright *neutral* highlight back inside the dark plate's ink band.

    A generated frame routinely carries a specular ridge brighter than `#727272` (the master
    in this repository peaks at `#9d9d9d`). Those pixels are neither on the ramp nor inside
    the neutral band, so `assert_palette` - correctly - rejects the frame.

    The rule is deliberately narrow: only pixels whose channel spread is within
    `NEUTRAL_SPREAD` are touched, `bg` is the dark plate's own background, and the scale is
    derived from their own 99.5th percentile. If that percentile is already inside `ceiling`
    the image comes back unchanged, which is why this pass is the identity on both previous
    masters (`p99.5 = 18` and `18`) and on the current one (`p99.5 = 106`).

    What it must NOT be is a whole-frame "compress the top of the histogram" pass: the only
    accent in this palette is the brand green, its relative luminance is 171.5, and it is the
    brightest element by design - a global scale of `(ceiling - bg) / (171.5 - bg)` would take
    it to 104, i.e. darken the single accent colour by 40%, and `assert_palette` would still
    pass because the darkened green stays on the ramp. The measured values are in
    `docs/plans/landing-visual-refresh/spec.md` §R-1.
    """
    rgb = image.convert("RGB")
    raw = rgb.tobytes()
    background = PLATES["dark"]["bg"][0]
    levels = [
        max(raw[index], raw[index + 1], raw[index + 2])
        for index in range(0, len(raw), 3)
        if max(raw[index:index + 3]) - min(raw[index:index + 3]) <= NEUTRAL_SPREAD
    ]
    if not levels:
        return rgb, 0
    levels.sort()
    p995 = levels[min(len(levels) - 1, int(round(0.995 * (len(levels) - 1))))]
    if p995 <= ceiling:
        return rgb, 0

    scale = (ceiling - background) / (p995 - background)
    out = bytearray(raw)
    rewritten = 0
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if max(pixel) - min(pixel) > NEUTRAL_SPREAD:
            continue
        target = tuple(
            max(0, min(ceiling, round(background + (channel - background) * scale)))
            for channel in pixel
        )
        if target != pixel:
            out[index:index + 3] = bytes(target)
            rewritten += 1
    if not rewritten:
        return rgb, 0
    return Image.frombytes("RGB", rgb.size, bytes(out)), rewritten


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


def band_box(master: Image.Image, window: str = "centre") -> tuple[int, int, int, int]:
    """The crop window of the closing band, in pixels, always exactly `BAND_SIZE` wide/high.

    The vertical offset is a fraction of the master's height, so a master delivered at a
    different size still cuts the same part of the picture; the horizontal window is centred
    and is *exactly* 2400 wide, so no axis is resampled at all.

    `window` slides that box when the shipped ink measures too dark: `left-1/6` and
    `right-1/6` move it a sixth of the frame sideways, `higher` lifts it by a third of its
    height (where the master's lit plate face is). The four are the design's §4.5-3 list, and
    the caller walks them in order.
    """
    rgb = master.convert("RGB")
    width, height = rgb.size
    band_width, band_height = BAND_SIZE
    if width < band_width or height < band_height:
        raise AssetError(
            f"closing band: master {width}x{height} is smaller than the {band_width}x"
            f"{band_height} band; refusing to ship half a picture"
        )
    top = round(height * CROP_BOX_FRACTIONS[1])
    left = (width - band_width) // 2
    if window == "left-1/6":
        left = max(0, left - width // 6)
    elif window == "right-1/6":
        left = min(width - band_width, left + width // 6)
    elif window == "higher":
        top = max(0, top - band_height // 3)
    elif window != "centre":
        raise AssetError(f"closing band: unknown window {window!r}")
    top = min(height - band_height, max(0, top))
    return left, top, left + band_width, top + band_height


def band_ink(image: Image.Image) -> tuple[float, float]:
    """The band's p95 / p99 luminance once the section's `opacity-70` veil is composited on."""
    raw = image.convert("RGB").tobytes()
    veil = PLATES["dark"]["bg"][0]
    composited = sorted(
        0.7 * veil + 0.3 * relative_luminance((raw[index], raw[index + 1], raw[index + 2]))
        for index in range(0, len(raw), 3)
    )
    last = len(composited) - 1
    return (
        composited[int(round(0.95 * last))],
        composited[int(round(0.99 * last))],
    )


# --------------------------------------------------------------------------- #
# projection
# --------------------------------------------------------------------------- #


def project_onto_palette(image: Image.Image, plate: str) -> tuple[Image.Image, int]:
    """Repaint the art onto `plate`, snapping any off-palette pixel to its nearest ink.

    Two things happen here, both of which the brand pipeline also does:

      * **re-plating.** A dark master is re-expressed on the light plate by keeping each
        pixel's ramp position and lerping `#ffffff`->`#0a7448` at that position. Neutrals
        keep their *distance from the background* rather than their absolute value, so a
        `#3e3e3e` plate on `#121212` becomes an equally quiet light grey on white.
      * **snapping.** LANCZOS overshoots: one downscale moved 20 pixels a little past the
        ramp's green end (worst `(65,220,151)`, 16 units off). That is ringing, not colour
        drift, and the fix is to project the resampled field back onto the palette rather
        than to trust the filter or to widen the tolerance. The same pass puts any residual
        generative highlight back inside the neutral band, see `repaint`.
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
        # the plate's legal ink band. The clamp is not cosmetic: `LIGHT_NEUTRAL_FLOOR` keeps
        # near-black glyph ink out of the light plate, and `INK_CEILING` keeps a generative
        # specular highlight (the current master peaks at `#9d9d9d`) inside the dark plate's
        # band. Without the ceiling this branch mapped a near-white highlight to near-white,
        # which is exactly the pixel `assert_palette` then rejects.
        source_bg = PLATES["dark"]["bg"][0]
        contrast = abs(pixel[0] - source_bg)
        if plate == "dark":
            level = min(INK_CEILING, background[0] + contrast)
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


def render_illustration(
    output: Path,
    master: Path,
    size: tuple[int, int],
    plate: str,
) -> None:
    """Produce one published illustration from one master at exactly `size`."""
    with Image.open(master) as source:
        image = source.convert("RGB")
        image, flattened = flatten_field(image)
        if flattened:
            print(f"    flattened {flattened} edge pixel(s) onto the master background")
        image = crop_to_art(image, ART_FILL)
        assert_aspect_matches(image, size, output)
        image, textured = flatten_texture(image)
        if textured:
            print(f"    flattened {textured} textured pixel(s)")
        if image.size != size:
            image = image.resize(size, Image.LANCZOS)
        image, clamped = compress_ink(image)
        if clamped:
            print(f"    clamped {clamped} neutral pixel(s) under {INK_CEILING:#04x}")
        image, moved = project_onto_palette(image, plate)
        if moved:
            print(f"    repainted/projected {moved} pixel(s) onto the {plate} plate")
    image.save(output, "PNG", optimize=True)


def assert_aspect_matches(image: Image.Image, size: tuple[int, int], output: Path) -> None:
    """The resample keeps neither axis honest, so the source ratio must already be the target's.

    `image.resize(size)` does not preserve aspect: a 16:9 master published at 1600x800 would be
    squashed by 11% with no error anywhere. The flat art crops to the drawing inside the
    master's own ratio (hero 2560x1600 -> 1600x1000, loop 1440x960 -> 1200x800) and the rendered
    masters arrive at the ratio they were generated at, so both paths can hold this line.
    """
    source_ratio = image.width / image.height
    target_ratio = size[0] / size[1]
    if abs(source_ratio - target_ratio) / target_ratio > 0.01:
        raise AssetError(
            f"{output.name}: source is {image.width}x{image.height} ({source_ratio:.3f}) but the "
            f"published size is {size[0]}x{size[1]} ({target_ratio:.3f}); resampling would "
            f"distort the shapes, so the master has to be generated at the published ratio"
        )


def hue_byte(degrees: float) -> int:
    """A hue in degrees as Pillow stores it in the H channel of an `HSV` image (0..255)."""
    return int(round(degrees * 255 / 360))


def channel_spread(image: Image.Image) -> Image.Image:
    """Per-pixel `max(channel) - min(channel)`: the chroma in byte levels, as an `L` image.

    A pixel whose channels differ by at most `RENDERED_NEUTRAL_CHROMA` is grey however its hue
    ratio reads. That matters near black, where `(6, 7, 6)` is rounding noise but has an HSV
    saturation of 0.14 - which is why the rule is a spread in levels and not a saturation.
    """
    red, green, blue = image.convert("RGB").split()
    highest = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    lowest = ImageChops.darker(ImageChops.darker(red, green), blue)
    return ImageChops.subtract(highest, lowest)


def binary(levels: range, keep) -> list[int]:
    """A lookup table that is 255 where `keep(level)` holds and 0 elsewhere."""
    return [255 if keep(level) else 0 for level in levels]


def project_rendered(image: Image.Image) -> tuple[Image.Image, int]:
    """Drain every hue outside the jade band to grey and pull the green family into it.

    Works on whole channels, never pixel by pixel: the three decisions (does the pixel carry
    chroma, is its hue in the green family, is it therefore jade) are lookup tables on the H
    channel and on the channel spread, combined with `ImageChops.multiply`. Pixels that are not
    jade become *exactly* grey - Pillow's integer HSV conversion can leave the three channels one
    level apart, so grey is written from the V channel directly rather than trusted to S = 0.
    Returns the projected image and the number of visibly chromatic pixels it drained.
    """
    rgb = image.convert("RGB")
    hue, saturation, value = rgb.convert("HSV").split()
    chroma = channel_spread(rgb)
    tinted = chroma.point(binary(range(256), lambda level: level >= RENDERED_JADE_MIN_CHROMA))
    family_low, family_high = (hue_byte(degrees) for degrees in RENDERED_GREEN_FAMILY)
    family = hue.point(
        binary(range(256), lambda level: family_low <= level <= family_high)
    )
    clamp_low, clamp_high = (hue_byte(degrees) for degrees in RENDERED_HUE_CLAMP)
    clamped = hue.point([min(max(level, clamp_low), clamp_high) for level in range(256)])
    jade = ImageChops.multiply(tinted, family)
    kept_hue = ImageChops.multiply(clamped, jade)
    kept_saturation = ImageChops.multiply(saturation, jade)
    visible = chroma.point(binary(range(256), lambda level: level > RENDERED_NEUTRAL_CHROMA))
    drained = visible.histogram()[255] - jade.histogram()[255]
    coloured = Image.merge("HSV", (kept_hue, kept_saturation, value)).convert("RGB")
    grey = Image.merge("RGB", (value, value, value))
    projected = Image.composite(grey, coloured, ImageChops.invert(jade))
    return projected, drained


def drain_stragglers(image: Image.Image) -> Image.Image:
    """Grey out the few jade pixels whose 8-bit rounding landed them outside the band.

    Hue is stored as three integers, so a faint jade pixel (chroma of a dozen levels) can move
    a few degrees when it is rounded or blended. The clamp leaves room for that; this catches
    the rest, so `assert_rendered_palette` is a check of the pipeline and not a coin toss. It
    runs after `flatten_field_soft`, whose blurred mask blends jade with grey at the edges of a
    glow - the last place such a pixel can appear.
    """
    raw = image.convert("RGB").tobytes()
    out = bytearray(raw)
    swept = 0
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if is_off_rendered_band(pixel):
            level = int(round(relative_luminance(pixel)))
            out[index:index + 3] = bytes((level, level, level))
            swept += 1
    if not swept:
        return image
    print(f"    drained {swept} jade pixel(s) whose rounding left the band")
    return Image.frombytes("RGB", image.size, bytes(out))


def smooth_rendered_texture(image: Image.Image) -> tuple[Image.Image, int]:
    """Median the matte grain out of the shaded faces, and leave every edge where it was.

    `texture_mask` already names the pixels whose neighbourhood is flat enough to be grain
    rather than structure, and it is opened so that a stroke, a bevel or an antialiased edge is
    never inside it. Two things differ from `flatten_texture`, and both are because this is a
    shaded object rather than a flat plate: jade pixels are never averaged, and nothing is
    snapped onto the flat art's grey ladder - a render needs its gradient, and that ladder's
    ceiling sits far below a specular highlight. Measured on the two committed masters: the
    field pass alone leaves the hero at 284 KB and the triptych at 337 KB; this brings them to
    241 KB and 283 KB.
    """
    rgb = image.convert("RGB")
    # A wider window than the flat art's: a shaded face is itself a gradient, and the grain sits
    # on top of it. Steps wider than this - a silhouette, a bevel highlight, an inlaid line - are
    # still left exactly as rendered.
    mask = texture_mask(rgb, DESPECKLE_SIZE, RENDERED_TEXTURE_SPREAD)
    if not mask.getbbox():
        return rgb, 0
    jade = channel_spread(rgb).point(
        binary(range(256), lambda level: level > RENDERED_NEUTRAL_CHROMA)
    )
    mask = ImageChops.subtract(mask, jade)
    covered = sum(1 for value in mask.tobytes() if value)
    if not covered:
        return rgb, 0
    smoothed = rgb.filter(ImageFilter.MedianFilter(DESPECKLE_SIZE))
    return Image.composite(smoothed, rgb, mask), covered


def is_off_rendered_band(pixel: tuple[int, int, int]) -> bool:
    """True when a pixel visibly carries chroma and its hue is not jade. `assets.test.ts` mirrors this."""
    if max(pixel) - min(pixel) <= RENDERED_NEUTRAL_CHROMA:
        return False
    hue = colorsys.rgb_to_hsv(*(channel / 255 for channel in pixel))[0] * 360
    return not RENDERED_HUE_BAND[0] <= hue <= RENDERED_HUE_BAND[1]


def assert_rendered_palette(image: Image.Image, label: str) -> None:
    """Every pixel is grey or jade; name the first offender so a regression is readable."""
    raw = image.convert("RGB").tobytes()
    off_band = 0
    worst: tuple[int, int, int] | None = None
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if is_off_rendered_band(pixel):
            off_band += 1
            if worst is None:
                worst = pixel
    if off_band:
        raise AssetError(
            f"{label}: {off_band} pixel(s) outside the rendered palette (grey or hue "
            f"{RENDERED_HUE_BAND[0]:.0f}..{RENDERED_HUE_BAND[1]:.0f}); first offender {worst}"
        )


def render_rendered(output: Path, master: Path, size: tuple[int, int]) -> None:
    """Produce one rendered plate: resample the native render, project it, lay its field flat.

    In that order, because each step assumes the last: the projection needs the resampled
    resolution to decide what is chroma and what is rounding noise, and the field can only be
    flattened once every pixel is either exactly grey or jade.
    """
    with Image.open(master) as source:
        image = source.convert("RGB")
    assert_aspect_matches(image, size, output)
    image = image.resize(size, Image.LANCZOS)
    image, drained = project_rendered(image)
    if drained:
        print(f"    drained {drained} chromatic pixel(s) outside the jade band to grey")
    image = flatten_field_soft(image)
    image, smoothed = smooth_rendered_texture(image)
    if smoothed:
        print(f"    smoothed {smoothed} grain pixel(s) inside the shaded faces")
    image = drain_stragglers(image)
    image.save(output, "PNG", optimize=True)


def render_closing_band(output: Path, master: Path) -> None:
    """Cut the closing band out of the hero master, and prove it still has ink.

    The band sits under `bg-bg opacity-70` plus an edge fade, so a dark-on-dark composition
    can composite into "a strip that looks like a missing image". The ink floors are measured
    on the composited result - the shipped file, not the drawing - and a window that cannot
    clear them is dropped for the next one. If no window clears them, the retired photograph
    is shipped instead: the band's job is atmosphere and contrast, not proof that the page
    owns an illustration, so a legible photograph beats an illegible crop.
    """
    with Image.open(master) as source:
        rgb = source.convert("RGB")
        for window in BAND_WINDOW_ORDER:
            box = band_box(rgb, window)
            cropped = rgb.crop(box)
            p95, p99 = band_ink(cropped)
            verdict = "ok" if (p95 >= BAND_INK_P95 and p99 >= BAND_INK_P99) else "too flat"
            print(f"    band window {window:<9} {box} p95={p95:.1f} p99={p99:.1f} -> {verdict}")
            if p95 >= BAND_INK_P95 and p99 >= BAND_INK_P99:
                cropped.save(
                    output, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=False
                )
                return
    fallback = AI_DIR / BAND_FALLBACK_MASTER
    if not fallback.exists():
        raise AssetError(
            f"closing band: no window cleared p95>={BAND_INK_P95} / p99>={BAND_INK_P99} and the "
            f"fallback master {BAND_FALLBACK_MASTER} is missing"
        )
    print(f"    band window none      falling back to {BAND_FALLBACK_MASTER}")
    with Image.open(fallback) as source:
        rgb = source.convert("RGB")
        if rgb.size != BAND_SIZE:
            rgb = rgb.resize(BAND_SIZE, Image.LANCZOS)
    rgb.save(output, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=False)


def build_og_card(output: Path, master: Path) -> None:
    """Compose the 1.91:1 share card: hero master, centre crop, brand mark in the corner.

    A 1:1 crop of the square logo lands in a 1.91:1 card and loses half of it, so the card
    is a picture - the same art the page opens with - with the mark placed on the dead
    background corner where it can be read at 300px.

    The mark's own plate is `#121212`, so it only blends in on a spot that is *exactly* the
    background; dropped onto the art it would punch a 96px dark hole. The placement rule is
    therefore checkable, not hopeful: probe the five points of the box (four corners and the
    centre), fall through `(72,72)` -> right of it -> below it, and if none is clean, ship
    the card without a mark and say so. The card stands without it - it is a product
    screenshot in form either way.
    """
    with Image.open(master) as source:
        rgb = source.convert("RGB")
    width, height = rgb.size
    crop_width, crop_height = OG_CROP_SIZE
    if width < crop_width or height < crop_height:
        raise AssetError(
            f"open graph: master {width}x{height} is smaller than the {crop_width}x"
            f"{crop_height} crop"
        )
    left = (width - crop_width) // 2
    top = (height - crop_height) // 2
    card = rgb.crop((left, top, left + crop_width, top + crop_height))
    card = card.resize(OG_SIZE, Image.LANCZOS)

    mark_path = BRAND_DIR / "brand-mark-256.png"
    placed_at = place_mark(card, mark_path)
    if placed_at is None:
        print(f"    og card: no clean corner for the brand mark; shipping the card bare")
    else:
        print(f"    og card: brand mark placed at {placed_at}")
    card.save(output, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=False)


def place_mark(
    card: Image.Image,
    mark_path: Path,
    size: int = OG_MARK_SIZE,
    origin: tuple[int, int] = OG_MARK_AT,
) -> tuple[int, int] | None:
    """Paste the brand mark on the first clean spot; return its top-left, or None."""
    if not mark_path.exists():
        raise AssetError(f"open graph: {mark_path} is missing")
    with Image.open(mark_path) as source:
        mark = source.convert("RGB").resize((size, size), Image.LANCZOS)
    candidates = [
        origin,
        (origin[0] + size + 24, origin[1]),
        (origin[0], origin[1] + size + 24),
    ]
    for position in candidates:
        if not is_clean_stamp_area(card, position, size):
            continue
        card.paste(mark, position)
        return position
    return None


def is_clean_stamp_area(card: Image.Image, origin: tuple[int, int], size: int) -> bool:
    """Are the box's four corners and its centre exactly the plate background?

    Five points rather than a full-area scan: the mark is opaque, so all that can show is
    the box outline and its middle - and a box whose outline is clean but whose middle sits
    on the drawing is the case a corner-only check would wave through.
    """
    left, top = origin
    if left < 0 or top < 0 or left + size >= card.width or top + size >= card.height:
        return False
    half = size // 2
    probes = (
        (left, top),
        (left + size - 1, top),
        (left, top + size - 1),
        (left + size - 1, top + size - 1),
        (left + half, top + half),
    )
    return all(card.getpixel(point) == OG_MARK_BACKGROUND for point in probes)


def render(
    output: Path,
    master_name: str,
    size: tuple[int, int],
    plate: str | None,
) -> None:
    """Produce one published file: the flat pipeline, the rendered one, or a photo composition."""
    master = AI_DIR / master_name
    if not master.exists():
        raise AssetError(f"{output.name}: master {master} is missing")
    if output.name == CLOSING_BAND:
        render_closing_band(output, master)
    elif output.name == OG_CARD:
        build_og_card(output, master)
    elif plate == RENDERED:
        render_rendered(output, master, size)
    else:
        render_illustration(output, master, size, plate)  # type: ignore[arg-type]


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
        if plate == RENDERED:
            assert_background_points(image, label, "dark")
            assert_rendered_palette(image, label)
        elif plate is not None:
            assert_background_points(image, label, plate)
            assert_palette(image, label, plate)
        if label == CLOSING_BAND:
            p95, p99 = band_ink(image)
            if p95 < BAND_INK_P95 or p99 < BAND_INK_P99:
                raise AssetError(
                    f"{label}: composited under the veil it is p95={p95:.1f} "
                    f"(floor {BAND_INK_P95}) / p99={p99:.1f} (floor {BAND_INK_P99}); the band "
                    f"would read as an empty strip"
                )
    if actual_bytes > budget:
        raise AssetError(
            f"{label}: {actual_bytes / 1024:.0f} KB exceeds the {budget / 1024:.0f} KB budget"
        )


def verify_band_geometry(master_name: str) -> None:
    """The closing band must be a copy, not a resample (AC-1).

    The crop window is derived from a fraction of the master, so the width has to be
    redistributed - never squeezed - for the graphites plates' straight edges to stay
    straight. Checking the box's own dimensions is the only place that can be proven.
    """
    master = AI_DIR / master_name
    if not master.exists():
        return
    with Image.open(master) as source:
        rgb = source.convert("RGB")
    box = band_box(rgb)
    if (box[2] - box[0], box[3] - box[1]) != BAND_SIZE:
        raise AssetError(
            f"{CLOSING_BAND}: crop window {box} is not {BAND_SIZE[0]}x{BAND_SIZE[1]}; the "
            f"resample would distort the straight edges"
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
                render(output, master_name, size, plate)
                verify(output, size, budget, plate)
            if name == CLOSING_BAND:
                verify_band_geometry(master_name)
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
