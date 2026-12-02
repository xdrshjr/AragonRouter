"""Build the landing-page images under `public/landing/` from the committed masters.

Run it from the repo root:

    python design/build-landing-assets.py              # rebuild every shipped asset
    python design/build-landing-assets.py --check-only # assert the files on disk only

------------------------------------------------------------------------------
WHAT IT OWNS
------------------------------------------------------------------------------
`public/landing/` holds eight bitmaps plus a credits file:

    hero-evolution.png         1440x900   <= 220 KB   alpha plate: armoured robot warrior
    hero-evolution-on-light.png 1440x900  <= 220 KB   the same plate, jade reprojected
    rsi-forge.png              1600x800   <= 230 KB   alpha plate: the three-beat robot
    rsi-forge-on-light.png     1600x800   <= 230 KB   the same plate, jade reprojected
    rsi-loop.png               1200x800   <= 110 KB   alpha plate: the four-slot loop
    rsi-loop-on-light.png      1200x800   <= 110 KB   the same plate, jade reprojected
    closing-band.png           2048x768   <= 200 KB   alpha plate: the ribbon of light
    open-graph.jpg             1200x630   <= 180 KB   that master composed onto graphite
    CREDITS.md                                        provenance (hand-written)

The masters are committed, so this runs offline on a bare checkout - the same
discipline as `design/build-brand-assets.py`. Nothing here touches the network.

------------------------------------------------------------------------------
WHY THE PLATES ARE ALPHA PLATES
------------------------------------------------------------------------------
Previous rounds shipped the art as an opaque rectangle on a `#121212` field, and the page
explained that rectangle with a dark stage: a border, a shadow, a `--surface` backdrop. The
defect the reader sees is the boundary itself - a black square on a white page, a
darker-than-the-page square on a dark one.

The fix is to delete the field from the *pixels* instead of covering it with CSS. Every
published illustration is therefore a `colour type 6` PNG whose field is exactly transparent
(field alpha 0, and `(0, 0, 0)` under it), with a 1.5px feathered edge and an
un-premultiplied rim so no grey halo appears where the art meets the page. The art then sits
directly on `--bg`: `#121212` in the dark theme, `#ffffff` in the light one, no stage either
way.

Both themes get a plate because the theme is a class on `<html>` rather than
`prefers-color-scheme` - the server cannot know the stored theme at render time - so the page
renders both and CSS shows one, the precedent `BrandMark.tsx` documents at length.

The light plate is a *projection*, not a second generation: alpha is copied verbatim, every
grey is copied verbatim (a `#72`-capped neutral is already "dark ink on white paper"), and
only the jade is repainted onto the dark jade the light theme uses. So the two plates cannot
drift apart, and the jade rule is a machine-checkable one (§ A7 below).

------------------------------------------------------------------------------
THE MASTER DOMAIN (pipeline order, and why it is fixed)
------------------------------------------------------------------------------
A generated frame is not yet a shippable asset: it arrives with a field, a specular ridge
brighter than the palette allows, and a lot of margin. Five steps, in this order:

  1. `knockout_dark_field` / `knockout_flat_field` - turn the field into alpha, feather the
     edge and un-premultiply the rim (an `alpha` plate must not carry the field's colour);
  2. `crop_alpha_to_art` - crop flat art to its own alpha bbox and re-centre it in an 86%
     optical box, because the brief asks for 13% margin and generators leave twice that;
  3. `resize` - LANCZOS to the published size, *before* the clamp, so the resampler cannot
     reintroduce an out-of-range highlight afterwards;
  4. `clamp_ink_neutral` - monotone clamp of neutral pixels to `INK_CEILING` (`0x70`);
  5. `project_alpha` - pull the green family into the jade band and drain every other hue to
     grey. Then `to_light_plate` for the `-on-light` twin.

Step 4 and step 5 are the two halves of "this art reads on both backgrounds": step 4 bounds
the neutrals (`#727272` is 4.6:1 on white and 3.9:1 on `#121212`; a near-white highlight
would vanish on white), step 5 keeps the accent the only hue on the page.

------------------------------------------------------------------------------
THE ASSET CONTRACT (asserted here, and re-asserted independently by
`tests/unit/landing/assets.test.ts`, which decodes the PNGs in Node)
------------------------------------------------------------------------------
A1  exact pixel size, `colour type 6`, non-interlaced;
A2  the eight perimeter probes (four corners, four edge midpoints) have alpha 0;
A3  every `alpha == 0` pixel is exactly `(0, 0, 0)`;
A4  every pixel with `alpha >= 32` is either grey (channel spread <= 6, max <= `0x72`) or has
    a hue in 140..165 degrees;
A5  the share of pixels with `alpha > 0` lies inside that asset's coverage window;
A6  jade count (`spread > 24`) and lit-neutral count (grey, `max > 0x60`) clear that asset's
    floors;
A7  dark plates carry a bright jade (`max >= 0xA0`); light plates carry no jade brighter
    than `0x80`.

A4 and A6 only judge pixels at `alpha >= 32` (coverage >= 12.5%). The 1.5px feather
necessarily produces "art x field" mixtures at the silhouette: a grey body pressed onto white
gives a run of mid greys whose hue is undefined and whose max can pass `0x72`. Judging those
would reject any honest output on its first feathered edge while still letting a real stray
hue through - so the judgement starts where a pixel is essentially solid. A2 and A3 still
cover *every* pixel: how clean the transparent area is does not depend on this.

Two constants that look alike and must not be confused:

  * `0x72` = `PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG` (`0x12 + 0x60`): the
    palette's neutral cap, and A4's bound. It has no constant name; it is written `0x72`.
  * `INK_CEILING` = the same expression minus 2 = `0x70`: what `clamp_ink_neutral` clamps to,
    leaving two byte levels for the LANCZOS ripple around a clamped ridge.

The residual risk A4 cannot see is same-hue lettering; the 100%/400% human review in
`docs/plans/landing-artwork-polish/verify/` covers that, as it always has.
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
NEUTRAL_SPREAD = 12
NEUTRAL_LUMINANCE_ABOVE_BG = 0x60

# The brightest neutral a plate may keep, as a byte level: the palette cap (`0x12 + 0x60 =
# 0x72`) less two bytes, so the LANCZOS ripple around a clamped ridge still lands inside.
INK_CEILING = PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG - 2

# The palette cap itself, used by A4 and by nothing else.
NEUTRAL_CEILING = PLATES["dark"]["bg"][0] + NEUTRAL_LUMINANCE_ABOVE_BG

# --- the alpha contract -----------------------------------------------------
# Only pixels at or above this alpha are judged by A4 / A6; below it they are edge mixtures.
ALPHA_JUDGE_MIN = 32
# Alpha below this (3.1% coverage) is LANCZOS ringing around a hard edge, not a visible pixel:
# it is snapped to 0 so the field stays exactly clear after a resize (`settle_alpha_field`).
ALPHA_FIELD_CUTOFF = 8
# The alpha ramp is quantised onto this many byte levels (`quantise_alpha_ramp`). 0 and 255 stay
# exact; only the 1.5px feather between them is stepped, which is worth 13 KB per plate.
ALPHA_RAMP_LADDER = 8
# Feather, in published pixels, applied to the alpha channel after the knockout.
ALPHA_FEATHER_RADIUS = 0.75
# How many byte levels above the flat-field tolerance the alpha ramps back in.
FLAT_FIELD_FEATHER = 6
# Degrees. The brand green `#3ecf8e` sits at 153; this band is the only hue a plate may show.
PLATE_HUE_BAND = (140.0, 165.0)
# The narrower band the projection writes to, leaving room for 8-bit rounding on the way back.
PLATE_HUE_CLAMP = (147.0, 158.0)
# Hues the projection may pull into the band: green, spring green and the teal side of cyan.
PLATE_GREEN_FAMILY = (95.0, 195.0)
# A pixel whose channels differ by at most this is grey, whatever its hue ratio would say.
PLATE_NEUTRAL_CHROMA = 6
# Below this chroma the projection keeps no tint at all: too faint to survive rounding.
PLATE_JADE_MIN_CHROMA = 12
# A7: the jade end of a dark plate is bright; a light plate keeps every jade dark enough to
# read on white (`#0a7448`, the light theme's `--brand`, is 5.83:1 and has max `0x74`).
DARK_JADE_FLOOR = 0xA0
LIGHT_JADE_CEILING = 0x50
# The hue and value the light plate's jade is rebuilt at: hue 155, value 0x40..0x74.
LIGHT_JADE_HUE = 155.0
LIGHT_JADE_VALUE = (0x30, 0x50)

# How much of the shorter axis the art fills after cropping (see `crop_alpha_to_art`).
ART_FILL = 0.86

# The hero plates need a smaller optical box than the rest, and the reason is geometric rather
# than aesthetic. Its master's subject is tall and narrow (517x619 px of art inside a 1586x992
# frame), so fitting it into a 1440x900 frame lets it fill only ~47% of the width even at 86%
# of the height. Once the crop centres that subject instead of the specks (see `art_bbox`), the
# drawing carries markedly more pixels than it did as a mis-cropped sliver - enough to push the
# plate to 304 KB against a 220 KB budget, and the eager pair to 583 KB against 480 KB. 0.68
# reproduces the scale the plate was already published at (~37% of the frame width) while
# keeping the subject centred, so the fix costs no bytes and no page weight.
ART_FILL_BY_ASSET = {
    "hero-evolution.png": 0.68,
    "hero-evolution-on-light.png": 0.68,
}


def fill_for(name: str) -> float:
    """The optical fill for one published plate; most plates take the shared default."""
    return ART_FILL_BY_ASSET.get(name, ART_FILL)

# What counts as "art" when the crop reads the silhouette (see `art_bbox`).
# A knocked-out render keeps a few near-invisible specks far from the subject, and PIL's
# `getbbox()` treats any `alpha >= 1` as content - on the hero master 19 such pixels stretched
# the box across the full frame and published the robot in its left 44%. 16/255 is 6% coverage,
# far below anything a viewer reads as a pixel, and far above knockout residue.
ART_BBOX_ALPHA = 16
# A bbox covering less than this share of the frame means the plate is blank, not sparse.
ART_BBOX_COVERAGE = 0.01
# The share of covered pixels trimmed from each end when reading the silhouette. 0.05% of a
# 1440-wide plate is under 300 pixels of area, so only stray specks fall outside the band while
# an antenna or a thin blade - which still carry thousands of pixels - stays inside it.
ART_BBOX_EDGE = 0.0005

# --- the closing band ------------------------------------------------------
# The ribbon master arrives at the generator's native size. Q-1 of the design: when a native
# master is smaller than the published size, the published size comes down - a master is
# never upscaled. The generator returned 2048x768 (exactly 8:3), so that is the published
# size; `docs/plans/landing-artwork-polish/spec.md` §5.5 records the same number.
BAND_SIZE = (2048, 768)
CLOSING_BAND = "closing-band.png"

# --- the share card --------------------------------------------------------
OG_SIZE = (1200, 630)
OG_MARK_SIZE = 96
OG_MARK_AT = (72, 72)
OG_BUDGET = 180 * 1024
OG_CARD = "open-graph.jpg"
# The card is the one bitmap the page does not show, so it may be opaque: most chat clients
# render a transparent corner as black or white, unpredictably. Its backdrop is the dark
# theme's own graphite, not pure black, so it still looks like this product.
OG_BACKDROP_INNER = (0x17, 0x17, 0x17)
OG_BACKDROP_OUTER = (0x12, 0x12, 0x12)

# --- the assets -------------------------------------------------------------
# (output name, master, target size, byte budget, plate, kind)
#   plate: "dark" / "light" -> that plate's projection;
#   kind:  "rendered" -> a shaded render (`knockout_dark_field`), "flat" -> a flat
#          illustration on a flat field (`knockout_flat_field`), "card" -> the share card.
MASTER_HERO = "landing-warrior-hero-v1.png"
MASTER_FORGE = "landing-warrior-forge-v1.png"
MASTER_LOOP = "landing-loop-v3.png"
MASTER_RIBBON = "landing-ribbon-v1.png"

ASSETS = [
    ("hero-evolution.png", MASTER_HERO, (1440, 900), 220 * 1024, "dark", "rendered"),
    ("hero-evolution-on-light.png", MASTER_HERO, (1440, 900), 220 * 1024, "light", "rendered"),
    ("rsi-forge.png", MASTER_FORGE, (1600, 800), 230 * 1024, "dark", "rendered"),
    ("rsi-forge-on-light.png", MASTER_FORGE, (1600, 800), 230 * 1024, "light", "rendered"),
    ("rsi-loop.png", MASTER_LOOP, (1200, 800), 110 * 1024, "dark", "flat"),
    ("rsi-loop-on-light.png", MASTER_LOOP, (1200, 800), 110 * 1024, "light", "flat"),
    (CLOSING_BAND, MASTER_RIBBON, BAND_SIZE, 200 * 1024, "dark", "flat"),
    (OG_CARD, MASTER_HERO, OG_SIZE, OG_BUDGET, "dark", "card"),
]

# A5 / A6 floors, per asset. One global window would fail honest output: the closing band is
# mostly empty white space and the loop is a sparse line drawing. `-on-light` uses its base
# name's row. Measured values after the first rebuild are recorded in `CREDITS.md`.
ASSET_BOUNDS = {
    "hero-evolution.png": {"coverage": (0.15, 0.70), "jade": 8000, "litNeutral": 2000},
    "rsi-forge.png": {"coverage": (0.15, 0.70), "jade": 8000, "litNeutral": 2000},
    "rsi-loop.png": {"coverage": (0.05, 0.45), "jade": 3000, "litNeutral": 600},
    "closing-band.png": {"coverage": (0.03, 0.60), "jade": 1500, "litNeutral": 400},
}

# Grain removal, reused for the shaded faces of a render (see `smooth_rendered_texture`).
DESPECKLE_SIZE = 5
TEXTURE_SPREAD = 12
# Widest luma range a neighbourhood may have and still count as grain. A render's face is
# itself a gradient and the grain sits on top of it; steps wider than this are real edges.
RENDERED_TEXTURE_SPREAD = 48
# The grey ladder a render's neutral faces are snapped onto (`quantise_render_neutrals`). Not a
# look: it is what brings the two rendered alpha plates inside their byte budgets. Measured on
# the shipped plates - step 3 leaves the hero at 229 KB (budget 220) and the triptych at 236 KB
# (budget 230); step 4 lands them at 206 KB and 216 KB, and at 1440px the difference is not
# visible. See D-2 in the design document.
RENDER_NEUTRAL_LADDER = 4
# The luma window of a render's field: at or below the first level alpha becomes 0, at or
# above the second the pixel is kept whole. Measured on both masters - the generator's grain
# spans 13..16 and the slabs' darkest lit faces sit at 24..29 - so the window has to be
# narrow; 26 (the first try) ate the bottom half of the hero hexagon.
RENDERED_FIELD_FLAT_LUMA = 18
RENDERED_FIELD_KEEP_LUMA = 22

JPEG_QUALITY = 82


class AssetError(RuntimeError):
    """A shipped asset breaks the contract; the message names the rule."""


# --------------------------------------------------------------------------- #
# small colour helpers
# --------------------------------------------------------------------------- #


def relative_luminance(pixel: tuple[int, int, int]) -> float:
    """Rec. 709 luma. Used for the field window, never for a palette decision."""
    return 0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2]


def hue_degrees(pixel: tuple[int, int, int]) -> float:
    """Hue in degrees the way a colour picker shows it (0 red, 120 green, 240 blue)."""
    return colorsys.rgb_to_hsv(*(channel / 255 for channel in pixel))[0] * 360


def channel_spread(pixel: tuple[int, int, int]) -> int:
    """`max(channel) - min(channel)`: the chroma in byte levels."""
    return max(pixel) - min(pixel)


def is_plate_neutral(pixel: tuple[int, int, int]) -> bool:
    """A pixel flat enough to be ink rather than an accent."""
    return channel_spread(pixel) <= PLATE_NEUTRAL_CHROMA


def perimeter_points(image: Image.Image) -> dict[str, tuple[int, int]]:
    """The four corners and the four edge midpoints: where a seam between art and page shows."""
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


def median_rgb(pixels: list[tuple[int, int, int]]) -> tuple[int, int, int]:
    """Channel-wise median: the field colour that ignores one noisy corner."""
    channels = []
    for index in range(3):
        ordered = sorted(pixel[index] for pixel in pixels)
        middle = len(ordered) // 2
        value = (ordered[middle - 1] + ordered[middle]) / 2 if len(ordered) % 2 == 0 else ordered[middle]
        channels.append(int(round(value)))
    return channels[0], channels[1], channels[2]


def corner_field_colour(image: Image.Image) -> tuple[int, int, int]:
    """The flat field's colour: the median of the four corners, not `(0, 0)` alone.

    A generator puts a grain of noise in one corner often enough that a single probe is a coin
    toss; the median of four is the same answer whenever the field is flat and the right one
    whenever a corner is dirty.
    """
    rgb = image.convert("RGB")
    width, height = rgb.size
    return median_rgb([
        rgb.getpixel((0, 0)),
        rgb.getpixel((width - 1, 0)),
        rgb.getpixel((0, height - 1)),
        rgb.getpixel((width - 1, height - 1)),
    ])


def unpremultiply(
    pixel: tuple[int, int, int], alpha: int, field: tuple[int, int, int]
) -> tuple[int, int, int]:
    """Recover the art's own colour from `art*a + field*(1-a)`.

    An alpha plate without this carries a rim of the field's colour: on a white field the art
    grows a pale halo that is brighter than A4 allows, and on a black field it grows a grey
    one. The solve only has meaning for a partly covered pixel, which is why `alpha == 0` is
    written as `(0, 0, 0)` instead of being solved.
    """
    ratio = alpha / 255
    solved = [
        max(0, min(255, int(round((channel - backdrop * (1 - ratio)) / ratio))))
        for channel, backdrop in zip(pixel, field)
    ]
    return solved[0], solved[1], solved[2]


# --------------------------------------------------------------------------- #
# 1. the knockout: field -> alpha
# --------------------------------------------------------------------------- #


def knockout_dark_field(image: Image.Image) -> Image.Image:
    """Render on a near-black field -> RGBA. luma <= 18 -> alpha 0, >= 22 kept, feather between.

    A generated render has no background, only a field: near-black grain reading 13..16 where
    the page is 18, and it is most of what the PNG used to cost. Pixels at or below
    `RENDERED_FIELD_FLAT_LUMA` become transparent; between there and `RENDERED_FIELD_KEEP_LUMA`
    the alpha ramps back in, so a soft shadow still rises smoothly out of the page instead of
    meeting it on a contour. Anything carrying chroma - the jade, its glow, its reflection -
    is kept whole wherever it is, because a glow that fades with the field would lose its
    lower half.
    """
    rgb = image.convert("RGB")
    raw = rgb.tobytes()
    out = bytearray(len(raw) // 3 * 4)
    span = RENDERED_FIELD_KEEP_LUMA - RENDERED_FIELD_FLAT_LUMA
    field = PLATES["dark"]["bg"]
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        target = (index // 3) * 4
        if channel_spread(pixel) > PLATE_NEUTRAL_CHROMA:
            out[target:target + 4] = bytes((*pixel, 255))
            continue
        luma = relative_luminance(pixel)
        if luma <= RENDERED_FIELD_FLAT_LUMA:
            continue  # transparent: leaves (0, 0, 0, 0), which is what A3 wants
        if luma >= RENDERED_FIELD_KEEP_LUMA:
            out[target:target + 4] = bytes((*pixel, 255))
            continue
        alpha = max(1, min(255, int(round(255 * (luma - RENDERED_FIELD_FLAT_LUMA) / span))))
        out[target:target + 4] = bytes((*unpremultiply(pixel, alpha, field), alpha))
    return _feather_alpha(Image.frombytes("RGBA", rgb.size, bytes(out)))


def knockout_flat_field(
    image: Image.Image, tolerance: int = 18, feather: float = 1.5
) -> Image.Image:
    """Flat-field illustration (white or mid-grey) -> RGBA.

    The field colour is the median of the four corners. Distance from it decides the alpha:
    at or below `tolerance` the pixel is field (the generator's own antialiasing is inside
    that radius), `tolerance..tolerance + FLAT_FIELD_FEATHER` ramps back in, above it the
    pixel is art. `feather` is the published-pixel rim applied afterwards, so the silhouette
    meets the page with a soft edge instead of a stair.
    """
    rgb = image.convert("RGB")
    field = corner_field_colour(rgb)
    raw = rgb.tobytes()
    out = bytearray(len(raw) // 3 * 4)
    for index in range(0, len(raw), 3):
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        target = (index // 3) * 4
        distance = math.dist(pixel, field)
        if distance <= tolerance:
            continue  # transparent
        if distance >= tolerance + FLAT_FIELD_FEATHER:
            out[target:target + 4] = bytes((*pixel, 255))
            continue
        alpha = max(1, min(255, int(round(255 * (distance - tolerance) / FLAT_FIELD_FEATHER))))
        out[target:target + 4] = bytes((*unpremultiply(pixel, alpha, field), alpha))
    plate = Image.frombytes("RGBA", rgb.size, bytes(out))
    if feather <= 0:
        return plate
    return _feather_alpha(plate, feather / 2)


def _feather_alpha(image: Image.Image, radius: float = ALPHA_FEATHER_RADIUS) -> Image.Image:
    """Soften the alpha edge by `radius` pixels, without leaking alpha into the empty field.

    A plain blur spreads a halo of alpha 1..30 several pixels into the field, which puts a
    faint grey ring around the art and trips A2 at the frame corners (a single near-threshold
    field pixel blurred into an empty neighbourhood survives as alpha 1). The blurred channel
    is therefore masked to the original art dilated by one pixel: the anti-aliased rim is
    still smoothed, and the field stays exactly clear.
    """
    alpha = image.getchannel("A")
    blurred = alpha.filter(ImageFilter.GaussianBlur(radius))
    reach = alpha.point(lambda value: 255 if value > 0 else 0).filter(ImageFilter.MaxFilter(3))
    softened = image.copy()
    softened.putalpha(ImageChops.multiply(blurred, reach))
    return softened


def settle_alpha_field(image: Image.Image, cutoff: int = ALPHA_FIELD_CUTOFF) -> Image.Image:
    """Snap near-zero alpha to exactly zero, so the empty field stays empty after a resize.

    LANCZOS resamples the alpha channel with a negative lobe, so a hard alpha edge next to an
    empty field leaves a ring of `alpha 1..7` a few pixels out - invisible in a browser, but it
    is what makes A2 fail at the frame corners and what a rim of dirty pixels looks like. Alpha
    below `cutoff` is at most 3% coverage, i.e. not a pixel anyone can see, so clearing it costs
    nothing and buys the exact-zero field the contract is written against. It runs *after* the
    resize, because that is where the ringing is created.
    """
    rgba = image.convert("RGBA")
    raw = rgba.tobytes()
    out = bytearray(raw)
    cleared = 0
    for index in range(3, len(raw), 4):
        if 0 < raw[index] < cutoff:
            out[index] = 0
            out[index - 3:index - 1] = b"\x00\x00"
            out[index - 1] = 0
            cleared += 1
    if not cleared:
        return rgba
    return Image.frombytes("RGBA", rgba.size, bytes(out))


def quantise_render_neutrals(image: Image.Image, step: int = RENDER_NEUTRAL_LADDER) -> Image.Image:
    """Snap a render's *neutral* faces onto a `step` grey ladder, leaving jade and alpha alone.

    Not a look, a byte budget: alpha plates pay for the shaded faces twice over (RGB plus a
    feathered alpha channel), and a photographic crawl of adjacent greys is where the file goes.
    Measured on the two rendered plates: `rsi-forge` is 263 KB untouched, 225 KB at step 3 and
    216 KB at step 4, against a 230 KB budget; the hero is 250 KB -> 216 KB -> 206 KB against
    220 KB. Jade is never touched (its spread puts it outside the neutral branch), alpha is
    carried verbatim, and every level only ever rounds *down*, so the ladder cannot push a
    neutral past `INK_CEILING`. This is the same trade `flatten_texture` makes for the flat art,
    recorded as D-2 in `docs/plans/landing-artwork-polish/spec.md`.
    """
    if step <= 1:
        return image
    rgba = image.convert("RGBA")
    raw = rgba.tobytes()
    out = bytearray(raw)
    moved = 0
    for index in range(0, len(raw), 4):
        if raw[index + 3] == 0:
            continue
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if channel_spread(pixel) > PLATE_NEUTRAL_CHROMA:
            continue
        level = min(max(pixel), round(max(pixel) / step) * step)
        target = (level, level, level)
        if target != pixel:
            out[index:index + 3] = bytes(target)
            moved += 1
    if not moved:
        return rgba
    return Image.frombytes("RGBA", rgba.size, bytes(out))


def quantise_alpha_ramp(image: Image.Image, step: int = ALPHA_RAMP_LADDER) -> Image.Image:
    """Quantise the alpha ramp onto `step` levels, leaving the two endpoints exact.

    The feather is a 1.5px ramp, but LANCZOS turned it into a 40-thousand-pixel gradient of
    adjacent values, and PNG pays one bit of entropy per pixel for every level it has to code.
    Measured: the hero is 227 KB with a continuous ramp and 214 KB at step 8, the triptych 235 KB
    and 216 KB. `0` stays `0` (A2, A3) and `255` stays `255` (the solid body is untouched), so
    this changes only the ramp between them, where a 3% alpha step cannot be seen. See D-3.
    """
    if step <= 1:
        return image
    rgba = image.convert("RGBA")
    ladder = [0 if level == 0 else 255 if level == 255
              else min(255, round(level / step) * step) for level in range(256)]
    alpha = rgba.getchannel("A").point(ladder)
    out = rgba.copy()
    out.putalpha(alpha)
    return out


def clear_transparent_rgb(image: Image.Image) -> Image.Image:
    """A3: every `alpha == 0` pixel is exactly `(0, 0, 0)`.

    `resize` (LANCZOS) blends the art's colour into the transparent margin, so a file can end
    up with clear pixels carrying `(1, 1, 1)` - invisible in every browser, but it is the exact
    shape a half-transparent, dirty-edged plate has, and some renderers do read the colour of a
    clear pixel. Clearing it costs nothing and makes the contract checkable.
    """
    rgba = image.convert("RGBA")
    raw = rgba.tobytes()
    out = bytearray(raw)
    cleared = 0
    for index in range(0, len(raw), 4):
        if raw[index + 3]:
            continue
        if raw[index] or raw[index + 1] or raw[index + 2]:
            out[index:index + 3] = b"\x00\x00\x00"
            cleared += 1
    if not cleared:
        return rgba
    return Image.frombytes("RGBA", rgba.size, bytes(out))


# --------------------------------------------------------------------------- #
# 2. cropping
# --------------------------------------------------------------------------- #


def art_bbox(image: Image.Image, coverage: float = ART_BBOX_COVERAGE) -> tuple[int, int, int, int]:
    """The bbox of the art, ignoring pixels that carry no real coverage.

    `Alpha.getbbox()` counts any pixel with `alpha >= 1`, and a render knocked out of a dark
    field keeps a handful of near-invisible specks far from the subject. On the hero master
    that is a few scattered pixels across the right half: they stretch the box to the full
    frame, the recentring below then "centres" the specks, and the robot is published in the
    left 44% of a frame whose right half is empty.

    A plain alpha threshold is not enough - some of those specks survive at alpha 32..95 - so
    the box comes from the *mass* profile instead: the art is the band holding 99.9% of the
    covered pixels, and a column or row holding only a few of them cannot reach into the frame.
    """
    alpha = image.getchannel("A")
    width, height = image.size
    mask = alpha.point(lambda value: 255 if value >= ART_BBOX_ALPHA else 0)

    def band(axis: str) -> tuple[int, int] | None:
        # A BOX resize collapses the axis into an area average: proportional to the count of
        # covered pixels in each column (or row), and far cheaper than walking them in Python.
        profile = mask.resize((width, 1) if axis == "x" else (1, height), Image.BOX).tobytes()
        total = sum(profile)
        if total == 0:
            return None
        running = 0
        low = high = None
        for index, value in enumerate(profile):
            running += value
            if low is None and running >= total * ART_BBOX_EDGE:
                low = index
            if running >= total * (1.0 - ART_BBOX_EDGE):
                high = index + 1
                break
        return (low, high) if low is not None and high is not None else None

    across = band("x")
    down = band("y")
    if across is None or down is None:
        fallback = alpha.getbbox()
        if fallback is None:
            raise AssetError("illustration is entirely transparent; the master is blank")
        return fallback
    left, right = across
    top, bottom = down
    if (right - left) * (bottom - top) < coverage * width * height:
        raise AssetError("illustration is entirely transparent; the master is blank")
    return left, top, right, bottom


def crop_alpha_to_art(image: Image.Image, fill: float) -> Image.Image:
    """Crop to the art's alpha bbox, then pad back to the frame ratio with `fill` coverage.

    The masters come back with more margin than the brief asked for, and publishing that as-is
    puts a small drawing inside a large empty frame - at 560px wide that reads as "there is
    nothing here". Padding rather than clamping keeps the art centred, which is the one thing
    this function exists to preserve.
    """
    box = art_bbox(image)
    left, top, right, bottom = box
    width, height = image.size
    scale = 1.0 / fill
    crop_width = (right - left) * scale
    crop_height = (bottom - top) * scale
    if crop_width / crop_height > width / height:
        crop_height = crop_width * height / width
    else:
        crop_width = crop_height * width / height
    centre_x = (left + right) / 2
    centre_y = (top + bottom) / 2
    crop = (
        round(centre_x - crop_width / 2),
        round(centre_y - crop_height / 2),
        round(centre_x + crop_width / 2),
        round(centre_y + crop_height / 2),
    )
    padded = Image.new("RGBA", (round(crop_width), round(crop_height)), (0, 0, 0, 0))
    source = image.crop(
        (max(0, crop[0]), max(0, crop[1]), min(width, crop[2]), min(height, crop[3]))
    )
    padded.paste(source, (max(0, -crop[0]), max(0, -crop[1])))
    return padded


def assert_aspect_matches(image: Image.Image, size: tuple[int, int], output: Path) -> None:
    """`resize` keeps neither axis honest, so the source ratio must already be the target's.

    A 16:9 master published at 1600x800 would be squashed by 11% with no error anywhere.
    """
    source_ratio = image.width / image.height
    target_ratio = size[0] / size[1]
    if abs(source_ratio - target_ratio) / target_ratio > 0.01:
        raise AssetError(
            f"{output.name}: source is {image.width}x{image.height} ({source_ratio:.3f}) but "
            f"the published size is {size[0]}x{size[1]} ({target_ratio:.3f}); resampling would "
            f"distort the shapes, so the master has to be generated at the published ratio"
        )


# --------------------------------------------------------------------------- #
# 3. ink clamp and hue projection
# --------------------------------------------------------------------------- #


def clamp_ink_neutral(image: Image.Image, ceiling: int = INK_CEILING) -> tuple[Image.Image, int]:
    """Monotonically clamp *neutral* pixels with `alpha > 0` to `ceiling`.

    `ceiling` is `INK_CEILING` (`0x70`), not A4's palette cap (`0x72`): the two bytes between
    them are the room the LANCZOS ripple needs after the clamp. It cannot create a hue, cannot
    move the jade (whose spread puts it outside the neutral branch) and never touches alpha,
    so it is a pure brightness bound - "no near-white highlight anywhere in the art", which is
    what keeps the same plate readable on `#ffffff`.
    """
    rgba = image.convert("RGBA")
    raw = rgba.tobytes()
    out = bytearray(raw)
    clamped = 0
    for index in range(0, len(raw), 4):
        alpha = raw[index + 3]
        if alpha == 0:
            continue
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if channel_spread(pixel) > NEUTRAL_SPREAD:
            continue
        if max(pixel) <= ceiling:
            continue
        level = min(max(pixel), ceiling)
        out[index:index + 3] = bytes((level, level, level))
        clamped += 1
    if not clamped:
        return rgba, 0
    return Image.frombytes("RGBA", rgba.size, bytes(out)), clamped


def binary(keep) -> list[int]:
    """A lookup table that is 255 where `keep(level)` holds and 0 elsewhere."""
    return [255 if keep(level) else 0 for level in range(256)]


def hue_byte(degrees: float) -> int:
    """A hue in degrees as Pillow stores it in the H channel of an `HSV` image (0..255)."""
    return int(round(degrees * 255 / 360))


def project_alpha(image: Image.Image) -> tuple[Image.Image, int]:
    """Drain every hue outside the jade band to grey and pull the green family into it.

    Works on whole channels, never pixel by pixel: the three decisions (does the pixel carry
    chroma, is its hue in the green family, is it therefore jade) are lookup tables on the H
    channel and on the spread, combined with `ImageChops.multiply`. Pixels that are not jade
    become *exactly* grey - Pillow's integer HSV conversion can leave the channels one level
    apart, so grey is written from the V channel directly. Alpha is carried through untouched.

    The grey it writes is bounded by `INK_CEILING`, and that bound is not cosmetic. A pixel
    whose channels differ by just over `NEUTRAL_SPREAD` (a faint bluish 120/120/133) is not
    neutral, so `clamp_ink_neutral` - which runs before this, as the pipeline says - leaves it
    alone; draining it to grey on its V channel would then produce a 133 grey, i.e. a near-white
    highlight that A4 rejects. Clamping the V channel here closes that hole at the only place
    that can open it. See `## 实施过程发现的方案缺陷` in the design document (D-1).
    """
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A")
    rgb = rgba.convert("RGB")
    hue, saturation, value = rgb.convert("HSV").split()
    spread = _channel_spread_image(rgb)
    tinted = spread.point(binary(lambda level: level >= PLATE_JADE_MIN_CHROMA))
    family_low, family_high = (hue_byte(degrees) for degrees in PLATE_GREEN_FAMILY)
    family = hue.point(binary(lambda level: family_low <= level <= family_high))
    clamp_low, clamp_high = (hue_byte(degrees) for degrees in PLATE_HUE_CLAMP)
    clamped = hue.point([min(max(level, clamp_low), clamp_high) for level in range(256)])
    jade = ImageChops.multiply(tinted, family)
    visible = spread.point(binary(lambda level: level > PLATE_NEUTRAL_CHROMA))
    drained = visible.histogram()[255] - jade.histogram()[255]
    coloured = Image.merge("HSV", (ImageChops.multiply(clamped, jade),
                                   ImageChops.multiply(saturation, jade), value)).convert("RGB")
    bounded = value.point([min(level, INK_CEILING) for level in range(256)])
    grey = Image.merge("RGB", (bounded, bounded, bounded))
    projected = Image.composite(grey, coloured, ImageChops.invert(jade))
    out = projected.convert("RGBA")
    out.putalpha(alpha)
    return out, max(0, drained)


def _channel_spread_image(image: Image.Image) -> Image.Image:
    """Per-pixel `max(channel) - min(channel)` as an `L` image."""
    red, green, blue = image.convert("RGB").split()
    highest = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    lowest = ImageChops.darker(ImageChops.darker(red, green), blue)
    return ImageChops.subtract(highest, lowest)


def to_light_plate(image: Image.Image) -> Image.Image:
    """The `-on-light` twin: alpha and greys verbatim, jade repainted dark.

    Not a second generation and not a per-pixel re-projection of the whole ramp: on white the
    only thing that has to change is the accent. The greys are already "dark ink on white
    paper" because A4 caps every neutral at `0x72`; the bright jade `#3ecf8e` would be 1.9:1
    there, so it is rebuilt at hue 155 with a value between `LIGHT_JADE_VALUE`, which lands on
    something at least as dark as the light theme's own `--brand` (`#0a7448`, 5.83:1).
    """
    rgba = image.convert("RGBA")
    raw = rgba.tobytes()
    out = bytearray(raw)
    low, high = LIGHT_JADE_VALUE
    for index in range(0, len(raw), 4):
        if raw[index + 3] == 0:
            continue
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if channel_spread(pixel) <= PLATE_NEUTRAL_CHROMA:
            continue
        if not PLATE_GREEN_FAMILY[0] <= hue_degrees(pixel) <= PLATE_GREEN_FAMILY[1]:
            continue
        strength = max(pixel) / 255
        value = int(round(low + (high - low) * strength))
        red, green, blue = colorsys.hsv_to_rgb(LIGHT_JADE_HUE / 360, 0.72, value / 255)
        out[index:index + 3] = bytes((
            int(round(red * 255)),
            int(round(green * 255)),
            int(round(blue * 255)),
        ))
    return Image.frombytes("RGBA", rgba.size, bytes(out))


# --------------------------------------------------------------------------- #
# 4. the contract
# --------------------------------------------------------------------------- #


def bounds_for(name: str) -> dict[str, object]:
    """The A5 / A6 windows of one published name; a light plate uses its base asset's row."""
    base = name.replace("-on-light", "")
    bounds = ASSET_BOUNDS.get(base)
    if bounds is None:
        raise AssetError(f"{name}: no ASSET_BOUNDS row; every plate needs its own window")
    return bounds


def assert_alpha_contract(
    image: Image.Image, label: str, plate: str, bounds: dict[str, object]
) -> None:
    """A2 - A7 on one decoded plate. The first offending pixel is named, so a regression reads."""
    rgba = image.convert("RGBA")
    width, height = rgba.size
    raw = rgba.tobytes()

    # A2: the field must be clear where the art meets the page.
    for name, (x, y) in perimeter_points(rgba).items():
        alpha = rgba.getpixel((x, y))[3]
        if alpha != 0:
            raise AssetError(f"{label}: A2 perimeter {name} has alpha {alpha}, expected 0")

    coverage_window = bounds["coverage"]
    jade_floor = bounds["jade"]
    lit_floor = bounds["litNeutral"]
    covered = 0
    jade = 0
    lit = 0
    jade_peak = 0
    for index in range(0, len(raw), 4):
        alpha = raw[index + 3]
        pixel = (raw[index], raw[index + 1], raw[index + 2])
        if alpha == 0:
            # A3: a clean clear pixel carries no colour of its own.
            if pixel != (0, 0, 0):
                x, y = (index // 4) % width, (index // 4) // width
                raise AssetError(
                    f"{label}: A3 pixel ({x}, {y}) is transparent but RGB {pixel}, expected (0, 0, 0)"
                )
            continue
        covered += 1
        if alpha < ALPHA_JUDGE_MIN:
            continue
        spread = channel_spread(pixel)
        if spread <= PLATE_NEUTRAL_CHROMA and max(pixel) <= NEUTRAL_CEILING:
            if max(pixel) > 0x60:
                lit += 1
            continue
        hue = hue_degrees(pixel)
        if not PLATE_HUE_BAND[0] <= hue <= PLATE_HUE_BAND[1]:
            x, y = (index // 4) % width, (index // 4) // width
            raise AssetError(
                f"{label}: A4 pixel ({x}, {y}) is neither neutral under {NEUTRAL_CEILING:#04x} "
                f"nor in the jade band {PLATE_HUE_BAND[0]:.0f}..{PLATE_HUE_BAND[1]:.0f}; "
                f"RGBA {pixel + (alpha,)} has hue {hue:.1f}"
            )
        if spread > 24:
            jade += 1
            jade_peak = max(jade_peak, max(pixel))

    total = width * height
    coverage = covered / total
    low, high = coverage_window
    if not low <= coverage <= high:
        raise AssetError(
            f"{label}: A5 coverage {coverage:.3f} is outside {low:.2f}..{high:.2f}; the "
            f"knockout kept {covered} of {total} pixels"
        )
    if jade < jade_floor:
        raise AssetError(f"{label}: A6 carries {jade} jade pixels, floor is {jade_floor}")
    if lit < lit_floor:
        raise AssetError(f"{label}: A6 carries {lit} lit neutral pixels, floor is {lit_floor}")

    # A7: the jade end of a dark plate is bright; a light plate keeps every jade dark.
    if plate == "dark":
        if jade_peak < DARK_JADE_FLOOR:
            raise AssetError(
                f"{label}: A7 brightest jade is {jade_peak:#04x}, floor is {DARK_JADE_FLOOR:#04x}"
            )
    elif jade_peak > LIGHT_JADE_CEILING:
        raise AssetError(
            f"{label}: A7 brightest jade is {jade_peak:#04x}, ceiling is "
            f"{LIGHT_JADE_CEILING:#04x}; the light plate's accent would glare on white"
        )


def assert_png_container(path: Path, label: str) -> None:
    """8-bit truecolour + alpha, non-interlaced: the editors this project ships to assume it."""
    with Image.open(path) as image:
        image.load()
        if image.format != "PNG":
            raise AssetError(f"{label}: expected PNG, found {image.format}")
        if image.mode != "RGBA":
            raise AssetError(
                f"{label}: A1 expected colour type 6 (8-bit RGBA), found mode {image.mode}"
            )
        if image.info.get("interlace"):
            raise AssetError(f"{label}: interlaced PNGs are not shipped")


# --------------------------------------------------------------------------- #
# 5. renderers
# --------------------------------------------------------------------------- #


def smooth_rendered_texture(image: Image.Image) -> tuple[Image.Image, int]:
    """Median the matte grain out of the shaded faces, and leave every edge where it was.

    Only pixels whose neighbourhood is already flat and neutral are touched, and the mask is
    opened so a stroke, a bevel or an antialiased edge is never inside it. Jade is excluded by
    construction (`texture_mask` keeps neutrals only). Alpha is carried through.
    """
    rgba = image.convert("RGBA")
    alpha = rgba.getchannel("A")
    rgb = rgba.convert("RGB")
    mask = _texture_mask(rgb)
    if not mask.getbbox():
        return rgba, 0
    covered = sum(1 for value in mask.tobytes() if value)
    if not covered:
        return rgba, 0
    smoothed = rgb.filter(ImageFilter.MedianFilter(DESPECKLE_SIZE))
    out = Image.composite(smoothed, rgb, mask).convert("RGBA")
    out.putalpha(alpha)
    return out, covered


def _texture_mask(rgb: Image.Image, size: int = DESPECKLE_SIZE,
                  spread: int = TEXTURE_SPREAD) -> Image.Image:
    """The pixels whose neighbourhood is *texture* instead of structure."""
    luma = rgb.convert("L")
    local_range = ImageChops.subtract(
        luma.filter(ImageFilter.MaxFilter(size)), luma.filter(ImageFilter.MinFilter(size))
    )
    flat = local_range.point(lambda value: 0xFF if value <= spread else 0x00)
    red, green, blue = rgb.split()
    near_grey = ImageChops.multiply(
        ImageChops.difference(red, green).point(lambda value: 0xFF if value <= NEUTRAL_SPREAD else 0x00),
        ImageChops.difference(green, blue).point(lambda value: 0xFF if value <= NEUTRAL_SPREAD else 0x00),
    )
    candidate = ImageChops.multiply(flat, near_grey)
    # A field is wide; a stroke is a couple of pixels across. Opening the mask keeps every
    # outline exactly as rendered and still reaches the broad faces.
    return candidate.filter(ImageFilter.MinFilter(size)).filter(ImageFilter.MaxFilter(size))


def render_plate(output: Path, master: Path, size: tuple[int, int], plate: str, kind: str) -> None:
    """Produce one alpha plate from one master at exactly `size`."""
    with Image.open(master) as source:
        image = source.convert("RGB")
    if kind == "rendered":
        plate_image = knockout_dark_field(image)
        plate_image = settle_alpha_field(plate_image)
        # Re-centre inside the optical box, exactly like the flat art: a render's silhouette
        # reaches the frame edge on the master (the hero's shield touches the top-right corner),
        # and A2 wants the eight perimeter probes clear. Cropping to the silhouette and padding
        # back keeps the art whole, gives it the margin the contract is written against, and
        # centres the subject rather than whatever specks the knockout left behind.
        plate_image = crop_alpha_to_art(plate_image, fill_for(output.name))
        assert_aspect_matches(plate_image, size, output)
        if plate_image.size != size:
            plate_image = plate_image.resize(size, Image.LANCZOS)
        plate_image, smoothed = smooth_rendered_texture(plate_image)
        if smoothed:
            print(f"    smoothed {smoothed} grain pixel(s) inside the shaded faces")
        plate_image = quantise_render_neutrals(plate_image)
    else:
        plate_image = knockout_flat_field(image)
        plate_image = crop_alpha_to_art(plate_image, fill_for(output.name))
        assert_aspect_matches(plate_image, size, output)
        if plate_image.size != size:
            plate_image = plate_image.resize(size, Image.LANCZOS)
    plate_image, clamped = clamp_ink_neutral(plate_image)
    if clamped:
        print(f"    clamped {clamped} neutral pixel(s) under {INK_CEILING:#04x}")
    plate_image = settle_alpha_field(plate_image)
    plate_image, drained = project_alpha(plate_image)
    if drained:
        print(f"    drained {drained} chromatic pixel(s) outside the jade band to grey")
    if plate == "light":
        plate_image = to_light_plate(plate_image)
    plate_image = quantise_alpha_ramp(plate_image)
    plate_image = clear_transparent_rgb(plate_image)
    plate_image.save(output, "PNG", optimize=True)


def render_closing_band(output: Path, master: Path) -> None:
    """The closing band: the ribbon master knocked out to an alpha strip.

    It is the one picture on the page that is atmosphere rather than a subject, so it is not
    framed and not masked by CSS at the edges - the alpha does that. Q-1 already resolved its
    size: the master is 2048x768 natively and is never upscaled.
    """
    with Image.open(master) as source:
        image = source.convert("RGB")
    plate = knockout_flat_field(image)
    assert_aspect_matches(plate, BAND_SIZE, output)
    if plate.size != BAND_SIZE:
        plate = plate.resize(BAND_SIZE, Image.LANCZOS)
    plate, clamped = clamp_ink_neutral(plate)
    if clamped:
        print(f"    clamped {clamped} neutral pixel(s) under {INK_CEILING:#04x}")
    plate, drained = project_alpha(plate)
    if drained:
        print(f"    drained {drained} chromatic pixel(s) outside the jade band to grey")
    plate = clear_transparent_rgb(plate)
    plate.save(output, "PNG", optimize=True)


def build_og_card(output: Path, master: Path) -> None:
    """Compose the 1.91:1 share card: the hero alpha plate on a graphite gradient.

    The card is the one bitmap the page does not show, so it is allowed to be opaque - most
    chat clients render a transparent corner as black or white, unpredictably. Its backdrop is
    the dark theme's own graphite (`#171717 -> #121212`, never pure black), so it still looks
    like this product without putting a black rectangle on any page.

    The brand mark's own plate is `#121212`, so it only blends where the backdrop is that
    colour. The placement rule is therefore checkable, not hopeful: probe the five points of
    the box, fall through three positions, and if none is clean ship the card bare.
    """
    with Image.open(master) as source:
        hero = knockout_dark_field(source.convert("RGB"))
    hero = hero.resize((OG_SIZE[0], OG_SIZE[1]), Image.LANCZOS)
    card = _graphite_backdrop(OG_SIZE)
    card = Image.alpha_composite(card.convert("RGBA"), hero).convert("RGB")
    placed_at = place_mark(card, BRAND_DIR / "brand-mark-256.png")
    if placed_at is None:
        print("    og card: no clean corner for the brand mark; shipping the card bare")
    else:
        print(f"    og card: brand mark placed at {placed_at}")
    card.save(output, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=False)


def _graphite_backdrop(size: tuple[int, int]) -> Image.Image:
    """A radial `#171717 -> #121212` wash: graphite, so the card never reads as flat black."""
    width, height = size
    inner, outer = OG_BACKDROP_INNER, OG_BACKDROP_OUTER
    mask = Image.new("L", (64, 64))
    mask.putdata([
        max(0, min(255, int(round(255 * (1 - math.dist((x, y), (32, 32)) / 46)))))
        for y in range(64) for x in range(64)
    ])
    mask = mask.resize(size, Image.BICUBIC)
    return Image.composite(
        Image.new("RGB", size, inner), Image.new("RGB", size, outer), mask
    )


def place_mark(
    card: Image.Image, mark_path: Path, size: int = OG_MARK_SIZE, origin: tuple[int, int] = OG_MARK_AT
) -> tuple[int, int] | None:
    """Paste the brand mark on the first clean spot; return its top-left, or None."""
    if not mark_path.exists():
        raise AssetError(f"open graph: {mark_path} is missing")
    with Image.open(mark_path) as source:
        mark = source.convert("RGB").resize((size, size), Image.LANCZOS)
    candidates = [origin, (origin[0] + size + 24, origin[1]), (origin[0], origin[1] + size + 24)]
    for position in candidates:
        if not _is_clean_stamp_area(card, position, size):
            continue
        card.paste(mark, position)
        return position
    return None


def _is_clean_stamp_area(card: Image.Image, origin: tuple[int, int], size: int) -> bool:
    """Are the box's four corners and its centre all darker than the mark's own plate?"""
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
    return all(max(card.getpixel(point)) <= OG_BACKDROP_INNER[0] for point in probes)


def render(
    output: Path, master_name: str, size: tuple[int, int], plate: str, kind: str
) -> None:
    """Produce one published file: a plate, the closing band, or the share card."""
    master = AI_DIR / master_name
    if not master.exists():
        raise AssetError(f"{output.name}: master {master} is missing")
    if kind == "card":
        build_og_card(output, master)
    elif output.name == CLOSING_BAND:
        render_closing_band(output, master)
    else:
        render_plate(output, master, size, plate, kind)


def verify(
    output: Path, size: tuple[int, int], budget: int, plate: str, kind: str
) -> None:
    """Assert the published file: size, container, alpha contract, bytes."""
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
            assert_alpha_contract(image, label, plate, bounds_for(label))
        elif image.format == "JPEG":
            if kind != "card":
                raise AssetError(f"{label}: only the share card ships as JPEG")
            if image.mode not in {"RGB", "L"}:
                raise AssetError(f"{label}: expected 8-bit JPEG, found mode {image.mode}")
        else:
            raise AssetError(f"{label}: unexpected format {image.format}")
    if actual_bytes > budget:
        raise AssetError(
            f"{label}: {actual_bytes / 1024:.0f} KB exceeds the {budget / 1024:.0f} KB budget"
        )


def assert_no_upscale(name: str, master_name: str, size: tuple[int, int]) -> None:
    """AC-170: a published size may never exceed the native size of its master."""
    master = AI_DIR / master_name
    if not master.exists():
        return
    with Image.open(master) as source:
        master_size = source.size
    if size[0] > master_size[0] or size[1] > master_size[1]:
        raise AssetError(
            f"{name}: published {size[0]}x{size[1]} is larger than the native master "
            f"{master_name} at {master_size[0]}x{master_size[1]}; a master is never upscaled"
        )


def build(check_only: bool) -> int:
    """Render every asset (unless checking) and assert the result. Returns an exit code."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    for name, master_name, size, budget, plate, kind in ASSETS:
        output = OUT_DIR / name
        try:
            if not check_only:
                render(output, master_name, size, plate, kind)
            verify(output, size, budget, plate, kind)
            if kind != "card":
                assert_no_upscale(name, master_name, size)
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
        "--check-only", action="store_true", help="assert the shipped files and write nothing"
    )
    arguments = parser.parse_args()
    return build(arguments.check_only)


if __name__ == "__main__":
    sys.exit(main())
