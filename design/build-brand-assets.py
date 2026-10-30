"""Build the AragonRouter brand set: raster plates, app icons and vector lockups.

Everything the site ships under `public/brand*/` and `src/app/*icon.png` is
produced by this one script, from one master image, with no network access. Run it
from the repo root:

    python design/build-brand-assets.py                  # rebuild all shipped assets
    python design/build-brand-assets.py --check-only      # assert the shipped files
    python design/build-brand-assets.py --channel geometric
    python design/build-brand-assets.py --report          # legibility diagnostics

------------------------------------------------------------------------------
GENERATION CHANNEL - what was actually used, and the probes behind it
------------------------------------------------------------------------------
The user asked for the mark to be drawn with "codex CLI's gpt image". The
channels were therefore tried strictly in this order, and the probe output below
is what this run recorded (`codex-cli 0.154.0`, 2026-10-28):

  1. codex CLI gpt-image                          *** USED ***
     $ codex --version      -> codex-cli 0.154.0
     $ codex --help         -> subcommands: agents, exec, review, login, logout,
                               mcp, plugin, app-server, sandbox, debug, apply, ...
                               flags: -i/--image <FILE>... attaches INPUT images
                               only. There is no `codex image` subcommand and no
                               flag that ASKS for an image to be generated.
     $ codex exec --help    -> same: -i/--image is input-only, `-o` writes the last
                               agent MESSAGE, not an image.
     $ codex login status   -> "Logged in using ChatGPT"
     $ codex features list  -> `image_generation   stable   true`
     Conclusion: image generation is exposed to the agent as a built-in tool
     (the `image_generation` feature plus the bundled system `imagegen` skill),
     not as a CLI subcommand. So the channel is driven by prompting `codex exec`
     and then harvesting the PNG it drops in `$CODEX_HOME/generated_images/`.
     Verified end to end: two separate `codex exec` runs produced
     `design/ai/codex-fork.png` (used here) and `design/ai/codex-probe.png`
     (rejected: asymmetric, read as a compass rather than a router).
     Reproduce the master with:
       codex exec --skip-git-repo-check -C . -o design/ai/codex-fork.txt \
         "<the mark brief in design/README.md>"
     then copy the emitted PNG to design/ai/codex-fork.png.

  2. design/ai-logo.py, Alibaba MaaS `qwen-image-3.0-pro`   (available, not needed)
     `design/probe-maas.py` verified the native DashScope route
     POST {MAAS_BASE_URL}/api/v1/services/aigc/multimodal-generation/generation
     with `MAAS_API_KEY` from `design/.env` (git-ignored; never read from a
     tracked file). Kept as the second channel because it needs the network.

  3. pure-Python geometry                        *** FALLBACK, IMPLEMENTED ***
     `--channel geometric` rasterises the same routing-fork silhouette from
     strokes with Pillow, so a bare checkout with no network and no codex can
     still rebuild byte-for-byte reproducible assets. The traced vector path in
     `public/brand/lockup.svg` then comes from that raster, so channel 3 and
     channel 1 agree on the silhouette.

------------------------------------------------------------------------------
MOTIF - the design intent behind the mark
------------------------------------------------------------------------------
One silhouette, not a collage: a single thick trace enters from the bottom,
reaches a junction node and forks into two arms that end in square terminals.
That is the product in one shape - one request in, a fan-out to several upstreams
out - and it also reads as a capital "A" from the front (two legs, one crossbar
level) which ties it to the name. The construction rules are the ones the reference
marks follow (Anthropic's burst, Supabase's bolt, Vercel's triangle, Linear's
minimal geometry): one weight, mitred 45/90-degree joints, hard terminals, no
curve, no gradient, no glow, no shadow, no bevel, no texture, no lettering, no
frame. Because the silhouette is the whole identity it survives single-colour
printing, and because it is two legs of equal weight it stays legible at 16px.

------------------------------------------------------------------------------
PIPELINE
------------------------------------------------------------------------------
master PNG -> accent "greenness" field -> crop to the mark, re-centre, scale to a
74% optical box -> per-pixel projection onto the exact C10 segment
#121212 -> #3ecf8e -> integer-pixel export at every size the app needs -> contract
self-check -> (for SVG) threshold, Moore-trace the contours, simplify, emit paths.

Projection happens in the *field* domain, never on RGB, which is why every output
pixel is mathematically on the brand segment: t=0 is exactly BG, t=1 is exactly
BRAND, and every value in between is an exact lerp, so the C10 ramp distance is 0
rather than "small enough". Sizes <= 48px get an unsharp pass applied to the field
before the projection, so sharpening cannot drag a pixel off the ramp either.

The light-surface plate (`brand-mark-on-light.png`) is the documented exception:
transparent background, brand-green ink, because a near-black square on a white
page is a hole in the layout. It keeps the same 74% optical box so switching theme
does not resize the logo.
"""

from __future__ import annotations

import argparse
import math
import re
import subprocess
import sys
import xml.etree.ElementTree as ElementTree
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw

# C10 design tokens. Keep in sync with src/app/globals.css.
BG = (0x12, 0x12, 0x12)
BRAND = (0x3E, 0xCF, 0x8E)

# Wordmark ink for each surface (spec: "#f5f5f5 与 #121212 双版本").
WORDMARK_INK_DARK = "#f5f5f5"
WORDMARK_INK_LIGHT = "#121212"

ROOT = Path(__file__).resolve().parent.parent
DESIGN = ROOT / "design"

#: The codex gpt-image master (channel 1). Committed, so rebuilds are offline.
DEFAULT_MASTER = DESIGN / "ai" / "codex-fork.png"
#: Motif `design/ai-logo.py` is asked for when the MaaS channel (2) is used.
MASS_MOTIF = "fork"
#: Destination for the 1024px normalised plate, the reference every size derives from.
NORMALISED = DESIGN / "brand-mark-normalised.png"

#: Fraction of the plate the mark's bounding box is scaled into. 0.74 leaves a
#: 13% margin on every side: well above the 5% floor the icon contract requires,
#: and enough air that the mark does not read as a cropped screenshot.
MARK_RATIO = 0.74

#: A pixel counts as the mark once it is this far towards the accent pole.
INK_THRESHOLD = 0.17
#: Peak G-R the contract demands: BRAND.g - BRAND.r = 145, floor is 135.
MIN_PEAK_GREENNESS = 135

# Dark plates on the C10 ramp: (relative path, edge length).
DARK_TARGETS: tuple[tuple[str, int], ...] = (
    ("public/brand-mark.png", 512),
    ("public/brand/brand-mark-1024.png", 1024),
    ("public/brand/brand-mark-256.png", 256),
    ("public/brand/brand-mark-64.png", 64),
    ("src/app/icon.png", 256),
    ("src/app/apple-icon.png", 180),
    ("design/preview-32.png", 32),
)

#: Light-surface plate: (relative path, edge length). Exception to the ramp.
ON_LIGHT_TARGETS: tuple[tuple[str, int], ...] = (
    ("public/brand/brand-mark-on-light.png", 512),
)

# The vector documents the lockup contract pins.
SVG_TARGETS: tuple[str, ...] = (
    "public/brand/wordmark.svg",
    "public/brand/wordmark-on-light.svg",
    "public/brand/lockup.svg",
)


# --------------------------------------------------------------------------------
# Colour helpers
# --------------------------------------------------------------------------------
def lerp(start: int, end: int, t: float) -> int:
    """Linear interpolate one channel and round it back into 0..255."""
    return int(round(start + (end - start) * t))


def clamp01(value: float) -> float:
    """Clamp to the 0..1 range."""
    return 0.0 if value < 0.0 else 1.0 if value > 1.0 else value


def accent_from_t(t: float) -> tuple[int, int, int]:
    """Colour of the C10 duotone segment at blend factor `t` - always on-ramp."""
    return (
        lerp(BG[0], BRAND[0], t),
        lerp(BG[1], BRAND[1], t),
        lerp(BG[2], BRAND[2], t),
    )


def ramp_distance(pixel: tuple[int, int, int]) -> float:
    """Distance from a pixel to the segment BG->BRAND (the contract's metric)."""
    dr, dg, db = BRAND[0] - BG[0], BRAND[1] - BG[1], BRAND[2] - BG[2]
    pr, pg, pb = pixel[0] - BG[0], pixel[1] - BG[1], pixel[2] - BG[2]
    length_sq = dr * dr + dg * dg + db * db
    t = clamp01((pr * dr + pg * dg + pb * db) / length_sq)
    er, eg, eb = pr - dr * t, pg - dg * t, pb - db * t
    return math.sqrt(er * er + eg * eg + eb * eb)


def raw_greenness(pixel: tuple[int, int, int]) -> float:
    """How far a pixel sits towards the accent pole, before normalisation.

    The generated masters are a neutral near-black plate plus a mint mark, so
    (G - R) separates them with no per-generation threshold to tune. Blue
    contributes a little because darker mint reads slightly blue-shifted.
    """
    red, green, blue = pixel[0], pixel[1], pixel[2]
    return max(0.0, (green - red) + max(0, green - blue) / 6.0)


# --------------------------------------------------------------------------------
# Channel 3: the same silhouette, drawn from strokes
# --------------------------------------------------------------------------------
def fork_strokes() -> list[tuple[tuple[float, float], tuple[float, float], float]]:
    """Ribbons of the routing fork in unit coordinates (y grows downwards).

    Stem up the middle to a junction, two mirrored 45-degree arms, square node
    and square terminals. One weight everywhere, which is what makes the mark
    read as constructed rather than illustrated.
    """
    return [
        ((0.50, 0.87), (0.50, 0.50), 0.130),
        ((0.50, 0.50), (0.19, 0.19), 0.130),
        ((0.50, 0.50), (0.81, 0.19), 0.130),
    ]


def fork_nodes() -> list[tuple[float, float, float]]:
    """Square nodes of the fork: (centre x, centre y, edge length) in unit space."""
    return [
        (0.50, 0.50, 0.200),
        (0.19, 0.19, 0.200),
        (0.81, 0.19, 0.200),
    ]


def rasterise_fork(edge: int) -> Image.Image:
    """Draw the fork silhouette as a white-on-black mask at `edge` pixels."""
    canvas = Image.new("L", (edge, edge), 0)
    draw = ImageDraw.Draw(canvas)
    for (x0, y0), (x1, y1), width in fork_strokes():
        # Butt caps only: the square nodes below define every terminal.
        draw.line(
            [(x0 * edge, y0 * edge), (x1 * edge, y1 * edge)],
            fill=255,
            width=int(round(width * edge)),
            joint="curve",
        )
    for cx, cy, size in fork_nodes():
        half = size * edge / 2.0
        draw.rectangle(
            [cx * edge - half, cy * edge - half, cx * edge + half, cy * edge + half],
            fill=255,
        )
    return canvas


# --------------------------------------------------------------------------------
# Field extraction: master PNG -> normalised 0..peak "greenness" float image
# --------------------------------------------------------------------------------
def field_from_image(master: Image.Image) -> Image.Image:
    """Convert an RGB master into a single-channel accent field."""
    source = master.convert("RGB")
    width, height = source.size
    pixels = source.load()
    field = Image.new("F", source.size, 0.0)
    out = field.load()
    for y in range(height):
        for x in range(width):
            out[x, y] = raw_greenness(pixels[x, y])  # type: ignore[index]
    return field


def field_from_mask(mask: Image.Image) -> Image.Image:
    """Convert an L-mode silhouette mask into the same 0..peak accent field."""
    return mask.convert("F").point(lambda value: value / 255.0 * 140.0)


def peak_of(field: Image.Image) -> float:
    """Accent level of the mark's own ink, used as the projection's white point.

    Not the maximum: generative masters routinely contain a handful of
    over-saturated fringe pixels (the codex master has a few literal `#00ff00`
    specks along one edge), and normalising by those maps the mark's real ink -
    152 units against a 297 outlier - to half-strength mint, so every export ships
    a dull green that does not match the UI accent.

    Not a fixed percentile either: the mark's interior is a plateau with slight
    generation noise, so any high percentile still lands above it and the body of
    the mark would render at ~96% of the brand green. Taking the median of the
    confidently-ink pixels (>= 40% of the field's maximum) puts the plateau exactly
    at the accent pole, which is what makes `#3ecf8e` appear verbatim in the
    shipped plate while only the anti-aliased boundary blends.
    """
    histogram = field.histogram()
    total = sum(histogram)
    if not total:
        return 1.0
    low, high = field.getextrema()
    if high <= low:
        return max(1.0, float(high))
    step = (high - low) / 255.0
    ink_floor = low + (high - low) * 0.4
    start = max(0, min(255, int((ink_floor - low) / step)))
    ink_total = sum(histogram[start:])
    if not ink_total:
        return max(1.0, float(high))
    seen = 0
    for index in range(start, 256):
        seen += histogram[index]
        if seen >= ink_total / 2.0:
            return max(1.0, float(low + (index + 0.5) * step))
    return max(1.0, float(high))


def crop_to_ink(field: Image.Image, threshold: float = 4.0) -> Image.Image:
    """Crop a field to the bounding box of its non-negligible values."""
    width, height = field.size
    pixels = field.load()
    left, top, right, bottom = width, height, -1, -1
    for y in range(height):
        row_has_ink = False
        for x in range(width):
            if pixels[x, y] > threshold:  # type: ignore[operator]
                row_has_ink = True
                if x < left:
                    left = x
                if x > right:
                    right = x
        if row_has_ink:
            if y < top:
                top = y
            bottom = y
    if right < 0:
        raise ValueError("master image contains no accent pixels; cannot build a mark")
    return field.crop((left, top, right + 1, bottom + 1))


def scale_into_plate(field: Image.Image, edge: int, ratio: float) -> Image.Image:
    """Fit a cropped field into an `edge` plate at `ratio`, centred on integers.

    Returns a float field the size of the plate. The mark is placed with integer
    top-left offsets derived from a symmetric split, so the resulting accent
    bounding box is centred to within half a pixel - well inside the 6% tolerance
    - and the margin is exactly (1 - ratio) / 2 on both sides.
    """
    box = int(round(edge * ratio))
    source_w, source_h = field.size
    scale = box / max(source_w, source_h)
    target = (
        max(1, int(round(source_w * scale))),
        max(1, int(round(source_h * scale))),
    )
    resized = field.resize(target, Image.LANCZOS)
    plate = Image.new("F", (edge, edge), 0.0)
    offset_x = (edge - target[0]) // 2
    offset_y = (edge - target[1]) // 2
    plate.paste(resized, (offset_x, offset_y))
    return plate


def sharpen_field(field: Image.Image, edge: int) -> Image.Image:
    """Unsharp pass in the field domain for small sizes only.

    A 16-64px downscale of a thin silhouette loses contrast and turns to mush in a
    browser tab; sharpening the *field* keeps the result on the ramp, whereas
    sharpening RGB would push pixels off the segment.

    Pillow's GaussianBlur refuses `F` images, so the blur is a separable box blur
    over the float buffer - three taps is all an unsharp mask needs at this size,
    and it keeps the pass dependency-free.
    """
    if edge > 48:
        return field
    blurred = _box_blur(field)
    sharp = Image.new("F", field.size, 0.0)
    src, glow, out = field.load(), blurred.load(), sharp.load()
    width, height = field.size
    for y in range(height):
        for x in range(width):
            value = src[x, y] + 0.65 * (src[x, y] - glow[x, y])  # type: ignore[operator]
            out[x, y] = min(255.0, max(0.0, value))  # type: ignore[assignment]
    return sharp


def _box_blur(field: Image.Image) -> Image.Image:
    """3x3 separable box blur of an `F` image, edges clamped."""
    width, height = field.size
    src = field.load()
    horizontal = Image.new("F", field.size, 0.0)
    middle = horizontal.load()
    for y in range(height):
        for x in range(width):
            total = 0.0
            for dx in (-1, 0, 1):
                total += src[min(width - 1, max(0, x + dx)), y]  # type: ignore[operator]
            middle[x, y] = total / 3.0  # type: ignore[assignment]
    blurred = Image.new("F", field.size, 0.0)
    out = blurred.load()
    for y in range(height):
        for x in range(width):
            total = 0.0
            for dy in (-1, 0, 1):
                total += middle[x, min(height - 1, max(0, y + dy))]  # type: ignore[operator]
            out[x, y] = total / 3.0  # type: ignore[assignment]
    return blurred


def plate_from_field(field: Image.Image, edge: int, ratio: float = MARK_RATIO) -> Image.Image:
    """Full pipeline for a dark plate: crop, fit, sharpen, project to duotone.

    The blend factor is normalised against the *resized* field's own peak, not the
    master's. LANCZOS averaging pulls a 1024px master's peak down, and without this
    second normalisation a 64px export would top out at mid-mint (greenness ~84)
    instead of reaching the exact brand green - which is what makes a 16px favicon
    look washed out next to the UI accent.
    """
    scaled = scale_into_plate(crop_to_ink(field), edge, ratio)
    scaled = sharpen_field(scaled, edge)
    peak = peak_of(scaled)
    pixels = scaled.load()
    plate = Image.new("RGB", (edge, edge), BG)
    out = plate.load()
    for y in range(edge):
        for x in range(edge):
            t = clamp01(pixels[x, y] / peak)  # type: ignore[operator]
            out[x, y] = accent_from_t(t)  # type: ignore[index]
    return plate


def plate_on_light(field: Image.Image, edge: int, ratio: float = MARK_RATIO) -> Image.Image:
    """Transparent plate with brand-green ink, for light surfaces only."""
    scaled = scale_into_plate(crop_to_ink(field), edge, ratio)
    scaled = sharpen_field(scaled, edge)
    peak = peak_of(scaled)
    pixels = scaled.load()
    plate = Image.new("RGBA", (edge, edge), (BRAND[0], BRAND[1], BRAND[2], 0))
    out = plate.load()
    for y in range(edge):
        for x in range(edge):
            t = clamp01(pixels[x, y] / peak)  # type: ignore[operator]
            out[x, y] = (BRAND[0], BRAND[1], BRAND[2], int(round(t * 255)))  # type: ignore[index]
    return plate


def flatten_border(image: Image.Image) -> Image.Image:
    """Force the 1px border to pure BG.

    The crop already leaves a wide margin, so this is a guard rather than a fix:
    it makes "corners and edge midpoints are exactly --bg" true by construction
    even if a future master is generated full-bleed.
    """
    edge = image.size[0]
    pixels = image.load()
    for i in range(edge):
        pixels[i, 0] = BG  # type: ignore[index]
        pixels[i, edge - 1] = BG  # type: ignore[index]
        pixels[0, i] = BG  # type: ignore[index]
        pixels[edge - 1, i] = BG  # type: ignore[index]
    return image


# --------------------------------------------------------------------------------
# Self-checks that mirror tests/unit/brand-assets.test.ts
# --------------------------------------------------------------------------------
def legibility_report(image: Image.Image, grid: int = 16) -> dict[str, float]:
    """Describe the mark as it will look at `grid` pixels (the 16px tab icon)."""
    small = image.convert("RGB").resize((grid, grid), Image.LANCZOS)
    pixels = small.load()
    mask = [[False] * grid for _ in range(grid)]
    for y in range(grid):
        for x in range(grid):
            pixel = pixels[x, y]  # type: ignore[index]
            mask[y][x] = (pixel[1] - pixel[0]) / (BRAND[1] - BRAND[0]) >= INK_THRESHOLD

    ink = sum(1 for row in mask for cell in row if cell)
    columns = [x for x in range(grid) if any(mask[y][x] for y in range(grid))]
    rows = [y for y in range(grid) if any(mask[y])]
    blobs = _blob_sizes(mask, grid)
    largest = blobs[0] if blobs else 0
    mirrored = sum(
        1
        for y in range(grid)
        for x in range(grid)
        if mask[y][x] and mask[y][grid - 1 - x]
    )
    return {
        "coverage": ink / (grid * grid),
        "blobs": float(len(blobs)),
        "largest_share": (largest / ink) if ink else 0.0,
        "span_x": (len(columns) / grid) if columns else 0.0,
        "span_y": (len(rows) / grid) if rows else 0.0,
        "symmetry": (mirrored / ink) if ink else 0.0,
    }


def _blob_sizes(mask: list[list[bool]], grid: int) -> list[int]:
    """Sizes of 8-connected ink blobs, largest first."""
    seen = [[False] * grid for _ in range(grid)]
    sizes: list[int] = []
    for start_y in range(grid):
        for start_x in range(grid):
            if not mask[start_y][start_x] or seen[start_y][start_x]:
                continue
            queue = deque([(start_x, start_y)])
            seen[start_y][start_x] = True
            count = 0
            while queue:
                x, y = queue.popleft()
                count += 1
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < grid and 0 <= ny < grid:
                            if mask[ny][nx] and not seen[ny][nx]:
                                seen[ny][nx] = True
                                queue.append((nx, ny))
            sizes.append(count)
    sizes.sort(reverse=True)
    return sizes


def check_legible(image: Image.Image) -> list[str]:
    """Assert the mark still reads as one shape in a 16px browser tab."""
    stats = legibility_report(image)
    problems: list[str] = []
    if not 0.06 <= stats["coverage"] <= 0.40:
        problems.append(f"16px coverage {stats['coverage']:.0%} outside 6-40%")
    if stats["blobs"] > 4:
        problems.append(f"16px mask fragments into {int(stats['blobs'])} blobs")
    if stats["largest_share"] < 0.80:
        problems.append(f"16px largest blob only {stats['largest_share']:.0%} of ink")
    if max(stats["span_x"], stats["span_y"]) < 0.45:
        problems.append(
            f"16px mark spans only {stats['span_x']:.0%}x{stats['span_y']:.0%} of the icon"
        )
    return problems


def png_interlace_flag(path: Path) -> int:
    """PNG interlace method, read straight out of IHDR.

    Pillow never puts `interlace` into `Image.info`, so `image.info.get("interlace", 0)`
    silently reads 0 for an interlaced file and the contract check would never fire.
    IHDR is the first chunk: 8 signature bytes + 4 length + 4 type, then width(4),
    height(4), bit depth(1), colour type(1), compression(1), filter(1), interlace(1) -
    so the flag is byte 28 of the file.
    """
    header = path.read_bytes()[:29]
    if len(header) < 29 or header[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path.name} is not a PNG")
    return header[28]


def check_plate(path: Path, edge: int) -> list[str]:
    """Assert one shipped dark plate against every C-BRAND-ASSETS numeric rule."""
    problems: list[str] = []
    if not path.exists():
        return [f"{path} is missing"]
    image = Image.open(path)
    if image.size != (edge, edge):
        problems.append(f"{path.name}: {image.size[0]}x{image.size[1]} != {edge}x{edge}")
    if image.mode not in ("RGB", "RGBA"):
        problems.append(f"{path.name}: mode {image.mode} is not 8-bit truecolour")
    if png_interlace_flag(path) != 0:
        problems.append(f"{path.name}: PNG is interlaced")

    rgb = image.convert("RGB")
    width, height = rgb.size
    pixels = rgb.load()
    for x, y in (
        (0, 0),
        (width - 1, 0),
        (0, height - 1),
        (width - 1, height - 1),
        (width // 2, 0),
        (width // 2, height - 1),
        (0, height // 2),
        (width - 1, height // 2),
    ):
        if pixels[x, y] != BG:  # type: ignore[index]
            problems.append(f"{path.name}: edge pixel ({x},{y}) is not --bg")
            break

    off_ramp = 0
    peak = -1
    min_x, max_x = width, -1
    for y in range(height):
        for x in range(width):
            pixel = pixels[x, y]  # type: ignore[index]
            if ramp_distance(pixel) > 12:
                off_ramp += 1
            greenness = pixel[1] - pixel[0]
            if greenness > peak:
                peak = greenness
            if greenness > 25:
                min_x = min(min_x, x)
                max_x = max(max_x, x)
    if off_ramp:
        problems.append(f"{path.name}: {off_ramp} pixels off the C10 ramp")
    if peak < MIN_PEAK_GREENNESS:
        problems.append(f"{path.name}: peak greenness {peak} < {MIN_PEAK_GREENNESS}")
    if max_x < 0:
        problems.append(f"{path.name}: no accent pixels at all")
        return problems

    centre = (min_x + max_x) / 2
    if abs(centre - width / 2) >= width * 0.06:
        problems.append(f"{path.name}: mark centre is {centre:.1f}, plate centre {width / 2}")
    if min(min_x, width - 1 - max_x) <= width * 0.05:
        problems.append(f"{path.name}: mark touches the plate edge")
    return problems


# --------------------------------------------------------------------------------
# Vector output: trace the mask into contour paths
# --------------------------------------------------------------------------------
MOORE = ((0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1))


def mask_from_field(field: Image.Image, threshold: float = 0.5) -> list[list[bool]]:
    """Binarise a normalised field (0..1) into a row-major boolean grid."""
    width, height = field.size
    peak = peak_of(field)
    pixels = field.load()
    return [
        [pixels[x, y] / peak >= threshold for x in range(width)]  # type: ignore[operator]
        for y in range(height)
    ]


def _components(grid: list[list[bool]], width: int, height: int, want: bool) -> list[list[tuple[int, int]]]:
    """8-connected components of cells whose value equals `want`, largest first."""
    seen = [[False] * width for _ in range(height)]
    found: list[list[tuple[int, int]]] = []
    for start_y in range(height):
        for start_x in range(width):
            if grid[start_y][start_x] != want or seen[start_y][start_x]:
                continue
            queue = deque([(start_x, start_y)])
            seen[start_y][start_x] = True
            cells: list[tuple[int, int]] = []
            while queue:
                x, y = queue.popleft()
                cells.append((x, y))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < width and 0 <= ny < height:
                            if grid[ny][nx] == want and not seen[ny][nx]:
                                seen[ny][nx] = True
                                queue.append((nx, ny))
            found.append(cells)
    found.sort(key=len, reverse=True)
    return found


def hole_cells(grid: list[list[bool]], width: int, height: int) -> list[list[tuple[int, int]]]:
    """Background cells fully enclosed by ink (the counters of the mark).

    Flood the background from the border: whatever background is left untouched is
    a hole, and tracing it as its own ring lets `fill-rule="evenodd"` subtract it
    without the caller thinking about winding order.
    """
    outside: set[tuple[int, int]] = set()
    queue: deque[tuple[int, int]] = deque()
    for x in range(width):
        for y in (0, height - 1):
            if not grid[y][x]:
                outside.add((x, y))
                queue.append((x, y))
    for y in range(height):
        for x in (0, width - 1):
            if not grid[y][x]:
                outside.add((x, y))
                queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height:
                if not grid[ny][nx] and (nx, ny) not in outside:
                    outside.add((nx, ny))
                    queue.append((nx, ny))
    enclosed = {
        (x, y)
        for y in range(height)
        for x in range(width)
        if not grid[y][x] and (x, y) not in outside
    }
    if not enclosed:
        return []
    found: list[list[tuple[int, int]]] = []
    remaining = set(enclosed)
    while remaining:
        start = min(remaining, key=lambda cell: (cell[1], cell[0]))
        cluster: set[tuple[int, int]] = set()
        queue = deque([start])
        cluster.add(start)
        while queue:
            x, y = queue.popleft()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    cell = (x + dx, y + dy)
                    if cell in remaining and cell not in cluster:
                        cluster.add(cell)
                        queue.append(cell)
        remaining -= cluster
        found.append(sorted(cluster))
    found.sort(key=len, reverse=True)
    return found


def moore_trace(cells: set[tuple[int, int]], start: tuple[int, int]) -> list[tuple[int, int]]:
    """Walk the outer boundary of one 8-connected cell set, clockwise."""
    contour = [start]
    previous = (start[0] - 1, start[1])
    current = start
    visited: set[tuple[tuple[int, int], tuple[int, int]]] = set()
    limit = 8 * len(cells) + 16
    while len(contour) < limit:
        index = MOORE.index(
            ((previous[0] - current[0]), (previous[1] - current[1]))
        )
        step = None
        for offset in range(1, 9):
            candidate = (
                current[0] + MOORE[(index + offset) % 8][0],
                current[1] + MOORE[(index + offset) % 8][1],
            )
            if candidate in cells:
                step = candidate
                previous = (
                    current[0] + MOORE[(index + offset - 1) % 8][0],
                    current[1] + MOORE[(index + offset - 1) % 8][1],
                )
                break
        if step is None:
            break
        state = (step, previous)
        if step == start or state in visited:
            break
        visited.add(state)
        contour.append(step)
        current = step
    return contour


def simplify(points: list[tuple[int, int]], epsilon: float) -> list[tuple[int, int]]:
    """Ramer-Douglas-Peucker: drop points that sit within `epsilon` of a chord."""
    if len(points) < 3:
        return points
    first, last = points[0], points[-1]
    index, distance = 0, -1.0
    for i in range(1, len(points) - 1):
        current = _point_distance(points[i], first, last)
        if current > distance:
            index, distance = i, current
    if distance <= epsilon:
        return [first, last]
    return simplify(points[: index + 1], epsilon)[:-1] + simplify(points[index:], epsilon)


def _point_distance(point: tuple[int, int], first: tuple[int, int], last: tuple[int, int]) -> float:
    """Perpendicular distance from `point` to the segment first->last."""
    span_x, span_y = last[0] - first[0], last[1] - first[1]
    if span_x == 0 and span_y == 0:
        return math.hypot(point[0] - first[0], point[1] - first[1])
    offset_x, offset_y = point[0] - first[0], point[1] - first[1]
    cross = offset_x * span_y - offset_y * span_x
    return abs(cross) / math.hypot(span_x, span_y)


def clean_mask(grid: list[list[bool]], min_ink: int = 200, min_hole: int = 200) -> list[list[bool]]:
    """Drop speckle and pinholes so the traced silhouette is one clean shape.

    A generative master carries a little dithering along its edges; thresholded at
    512px that shows up as 8-pixel islands and 1-pixel pinholes. Rasterised they are
    invisible, but traced into an SVG they become a dozen nonsense rings and the
    lockup stops looking like a constructed mark. Only the vector path is cleaned -
    the shipped plates keep their natural anti-aliasing.
    """
    height, width = len(grid), len(grid[0])
    cleaned = [row[:] for row in grid]
    for cells in _components(grid, width, height, want=True):
        if len(cells) < min_ink:
            for x, y in cells:
                cleaned[y][x] = False
    for cells in hole_cells(cleaned, width, height):
        if len(cells) < min_hole:
            for x, y in cells:
                cleaned[y][x] = True
    return cleaned


def contour_path(grid: list[list[bool]], transform: "Transform") -> str:
    """Outer + counter contours of the ink mask as one even-odd `d` attribute."""
    height, width = len(grid), len(grid[0])
    parts: list[str] = []
    rings: list[list[tuple[int, int]]] = []
    for cells in _components(grid, width, height, want=True):
        start = min(cells, key=lambda cell: (cell[1], cell[0]))
        rings.append(moore_trace(set(cells), start))
    for cells in hole_cells(grid, width, height):
        cell_set = set(cells)
        start = min(cell_set, key=lambda cell: (cell[1], cell[0]))
        rings.append(moore_trace(cell_set, start))
    for ring in rings:
        simplified = simplify(ring + [ring[0]], 1.2)
        if len(simplified) < 4:
            continue
        coords = [transform.apply(point) for point in simplified]
        parts.append(
            "M"
            + " L".join(f"{x:.2f} {y:.2f}" for x, y in coords)
            + " Z"
        )
    if not parts:
        raise ValueError("could not trace any contour from the mark mask")
    return " ".join(parts)


def path_rings(path_data: str) -> list[list[tuple[float, float]]]:
    """Split an emitted `d` attribute back into its closed rings of points."""
    rings: list[list[tuple[float, float]]] = []
    for chunk in path_data.split("Z"):
        points = [
            (float(x), float(y))
            for x, y in re.findall(r"(-?\d+\.\d+) (-?\d+\.\d+)", chunk)
        ]
        if len(points) >= 3:
            rings.append(points)
    return rings


class Transform:
    """Map mask pixel coordinates into a target SVG box, scaled and centred."""

    def __init__(self, source: tuple[int, int], box: tuple[float, float, float, float]) -> None:
        source_w, source_h = source
        x, y, width, height = box
        scale = min(width / source_w, height / source_h)
        self.scale = scale
        self.offset_x = x + (width - source_w * scale) / 2.0
        self.offset_y = y + (height - source_h * scale) / 2.0

    def apply(self, point: tuple[int, int]) -> tuple[float, float]:
        """Pixel coordinate -> SVG coordinate."""
        return (
            self.offset_x + (point[0] + 0.5) * self.scale,
            self.offset_y + (point[1] + 0.5) * self.scale,
        )


# --------------------------------------------------------------------------------
# Wordmark: geometric monoline, constructed as paths (no font file, no <text>)
# --------------------------------------------------------------------------------
#: Cap height 0, baseline 100, x-height top 38, round letters centred on x=31.
GLYPH_ADVANCE: dict[str, float] = {
    "A": 87, "r": 51, "a": 83, "g": 83, "o": 83, "n": 81,
    "R": 83, "u": 81, "t": 55, "e": 83,
}

GLYPH_PATHS: dict[str, tuple[str, ...]] = {
    "A": ("M0,100 L33,0 L66,100", "M13,63 L53,63"),
    "r": ("M0,38 L0,100", "M0,63 C0,45 10,38 30,38"),
    "a": ("M31,38 A31,31 0 1,1 31,100 A31,31 0 1,1 31,38", "M62,38 L62,100"),
    "g": (
        "M31,38 A31,31 0 1,1 31,100 A31,31 0 1,1 31,38",
        "M62,38 L62,112",
        "M62,112 C62,127 50,131 33,131",
    ),
    "o": ("M31,38 A31,31 0 1,1 31,100 A31,31 0 1,1 31,38",),
    "n": ("M0,38 L0,100", "M0,63 C0,44 12,38 30,38 C48,38 60,46 60,63 L60,100"),
    "R": (
        "M0,0 L0,100",
        "M0,0 L34,0 C54,0 62,11 62,26 C62,41 54,52 34,52 L0,52",
        "M32,52 L62,100",
    ),
    "u": ("M0,38 L0,74 C0,92 10,100 30,100 C50,100 60,92 60,74 L60,38",),
    "t": ("M16,10 L16,88 C16,97 23,100 34,100", "M2,38 L34,38"),
    "e": ("M56.92,52 L5.08,52", "M5.08,52 A31,31 0 1,0 48.78,43.61"),
}

#: Stroke weight of the monoline face, in the same units as the glyph grid.
STROKE = 11.0
#: Ink extents of the glyph grid, including the stroke's half-width.
GLYPH_TOP = -STROKE / 2.0
GLYPH_BOTTOM = 131.0 + STROKE / 2.0
#: Whitespace above cap height and below the descender.
WORDMARK_PAD = 8.0
#: Gap between adjacent glyph ink boxes.
WORDMARK_TRACKING = 10.0
#: Width / height the shipped wordmark has to match: BrandMark sizes it 5.9:1.
WORDMARK_ASPECT = 5.9


def wordmark_geometry() -> tuple[str, tuple[float, float]]:
    """Return the wordmark `d` attribute and its (width, height) viewBox size."""
    shift_y = -GLYPH_TOP + WORDMARK_PAD
    parts: list[str] = []
    cursor = 0.0
    for index, letter in enumerate("AragonRouter"):
        for subpath in GLYPH_PATHS[letter]:
            parts.append(_offset_path(subpath, cursor - STROKE / 2.0, shift_y))
        cursor += GLYPH_ADVANCE[letter]
    ink_width = cursor - WORDMARK_TRACKING
    height = GLYPH_BOTTOM - GLYPH_TOP + 2 * WORDMARK_PAD
    width = height * WORDMARK_ASPECT
    pad_x = (width - ink_width) / 2.0
    if pad_x < 0:
        raise ValueError(f"wordmark ink {ink_width:.0f} does not fit the {width:.0f} box")
    return _offset_path(" ".join(parts), pad_x, 0.0), (width, height)


def _offset_path(path: str, dx: float, dy: float) -> str:
    """Translate an absolute path string by (dx, dy).

    Every command used by the glyph table is absolute and takes x y pairs for
    moves and lines, `A rx ry rot large sweep x y` for arcs, and three x y pairs per
    `C`, so a token-wise rewrite is enough - and a lot less error prone than
    keeping each glyph's numbers duplicated per placement.
    """
    tokens = re.findall(r"[A-Za-z]|-?\d*\.?\d+", path)
    out: list[str] = []
    index = 0
    while index < len(tokens):
        token = tokens[index]
        if not token[0].isalpha():
            raise ValueError(f"expected a path command at {index}, got {token!r}")
        out.append(token)
        index += 1
        if token == "Z":
            continue
        if token == "A":
            values = [float(value) for value in tokens[index : index + 7]]
            if len(values) != 7:
                raise ValueError(f"truncated arc command in {path!r}")
            values[5] += dx
            values[6] += dy
            out.extend(
                [
                    f"{values[0]:g}",
                    f"{values[1]:g}",
                    f"{values[2]:g}",
                    f"{int(values[3])}",
                    f"{int(values[4])}",
                    f"{values[5]:.2f}",
                    f"{values[6]:.2f}",
                ]
            )
            index += 7
            continue
        pairs = 3 if token == "C" else 1
        for _ in range(pairs):
            out.append(f"{float(tokens[index]) + dx:.2f}")
            out.append(f"{float(tokens[index + 1]) + dy:.2f}")
            index += 2
    return " ".join(out)


def wordmark_svg(ink: str) -> str:
    """Standalone wordmark document, ink supplied by surface."""
    path, (width, height) = wordmark_geometry()
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="{height:.0f}" '
        f'viewBox="0 0 {width:.2f} {height:.2f}" role="img" aria-label="AragonRouter">\n'
        f"  <!-- Geometric monoline wordmark: constructed outline paths, no font file. -->\n"
        f'  <g fill="none" stroke="{ink}" stroke-width="{STROKE:g}" '
        'stroke-linecap="round" stroke-linejoin="round">\n'
        f'    <path d="{path}"/>\n'
        "  </g>\n"
        "</svg>\n"
    )


def lockup_svg(grid: list[list[bool]]) -> str:
    """Horizontal lockup: vector mark on the left, wordmark on the right."""
    mark_box = 256.0
    gap = 56.0
    wordmark_height = 118.0
    path, (wordmark_width, wordmark_view_h) = wordmark_geometry()
    scale = wordmark_height / wordmark_view_h
    total_width = mark_box + gap + wordmark_width * scale
    mark_path = contour_path(grid, Transform((len(grid[0]), len(grid)), (0.0, 0.0, mark_box, mark_box)))
    wordmark_y = (mark_box - wordmark_height) / 2.0
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{total_width:.0f}" '
        f'height="{mark_box:.0f}" viewBox="0 0 {total_width:.2f} {mark_box:.0f}" '
        'role="img" aria-label="AragonRouter">\n'
        "  <!-- Lockup: traced mark silhouette + the same wordmark paths as wordmark.svg. -->\n"
        f'  <path transform="translate(0 0)" fill="#3ecf8e" fill-rule="evenodd" d="{mark_path}"/>\n'
        f'  <g transform="translate({mark_box + gap:.2f} {wordmark_y:.2f}) scale({scale:.4f})" '
        f'fill="none" stroke="{WORDMARK_INK_DARK}" stroke-width="{STROKE:g}" '
        'stroke-linecap="round" stroke-linejoin="round">\n'
        f'    <path d="{path}"/>\n'
        "  </g>\n"
        "</svg>\n"
    )


def validate_svg(path: Path) -> list[str]:
    """Parse a written SVG and assert it has the root element and non-trivial paths."""
    try:
        tree = ElementTree.parse(path)
    except ElementTree.ParseError as error:
        return [f"{path.name}: not well-formed XML ({error})"]
    root = tree.getroot()
    problems: list[str] = []
    if not root.tag.endswith("svg"):
        problems.append(f"{path.name}: root element is {root.tag}, not <svg>")
    if not any(element.tag.endswith("path") for element in root.iter()):
        problems.append(f"{path.name}: contains no <path> geometry")
    if any(element.tag.endswith("text") for element in root.iter()):
        problems.append(f"{path.name}: contains <text>, which needs a font to render")
    if any(element.tag.endswith("image") for element in root.iter()):
        problems.append(f"{path.name}: embeds a raster <image>")
    return problems


# --------------------------------------------------------------------------------
# Orchestration
# --------------------------------------------------------------------------------
def resolve_field(channel: str, master: Path) -> tuple[Image.Image, str]:
    """Pick the generation channel and return its accent field plus a label.

    Order is the one the brief fixes: the committed codex master, then a live MaaS
    generation, then pure geometry. `auto` only reaches for the network when no
    master is on disk *and* `design/.env` actually holds a key, so a bare offline
    checkout always lands on the geometric channel instead of failing on a socket.
    """
    if channel in ("auto", "codex"):
        if master.exists():
            print(f"channel  codex gpt-image master {master.relative_to(ROOT)}")
            return field_from_image(Image.open(master)), "codex gpt-image"
        if channel == "codex":
            raise FileNotFoundError(f"--channel codex needs the master at {master}")
    if channel in ("auto", "mass"):
        if channel == "mass" or _has_maas_credentials():
            try:
                generated = generate_with_mass()
                print(f"channel  MaaS qwen-image-3.0-pro -> {generated.name}")
                return field_from_image(Image.open(generated)), "MaaS qwen-image-3.0-pro"
            except RuntimeError as error:
                if channel == "mass":
                    raise
                print(f"channel  MaaS unavailable ({error}); falling back to geometry")
        else:
            print("channel  MaaS skipped: no MAAS_API_KEY in design/.env")
    print("channel  pure-python geometry (routing fork)")
    mask = rasterise_fork(1024)
    return field_from_mask(mask), "geometric"


def _has_maas_credentials() -> bool:
    """True when design/.env exposes the MaaS key the fallback channel needs."""
    env_file = DESIGN / ".env"
    if not env_file.exists():
        return False
    for line in env_file.read_text(encoding="utf-8").splitlines():
        name, _, value = line.strip().partition("=")
        if name.strip() == "MAAS_API_KEY" and value.strip():
            return True
    return False


def generate_with_mass() -> Path:
    """Ask `design/ai-logo.py` for one candidate and return the file it wrote.

    Channel 2 keeps its own script: candidate prompting, the endpoint and the
    response shape all live in `design/ai-logo.py`, and duplicating that here would
    give two places to drift. The wrapper owns the timeout, the error reporting and
    picking up the fresh file.

    Only the shipped motif (`fork`) is requested, not `--all`: six generations
    would take minutes and, if the whole set is wanted, that is an explicit
    `python design/ai-logo.py --all` followed by `--master <chosen>.png`.

    Raises:
        RuntimeError: the script is missing, the call failed, or no image came back.
    """
    script = DESIGN / "ai-logo.py"
    if not script.exists():
        raise RuntimeError(f"{script} is missing")
    before = {path for path in (DESIGN / "ai").glob("*.png")}
    try:
        completed = subprocess.run(
            [sys.executable, str(script), "--id", MASS_MOTIF],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=900,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise RuntimeError(f"could not run {script.name}: {error}") from error
    if completed.returncode != 0:
        detail = (completed.stdout + completed.stderr).strip().splitlines()[-3:]
        raise RuntimeError("ai-logo.py exited {}: {}".format(
            completed.returncode, " | ".join(detail) or "no output"))
    fresh = [path for path in (DESIGN / "ai").glob("*.png") if path not in before]
    if not fresh:
        raise RuntimeError("ai-logo.py wrote no new candidate")
    return max(fresh, key=lambda path: path.stat().st_mtime)


def build(channel: str, master: Path, report: bool) -> int:
    """Write every shipped asset and return a process exit code."""
    field, used = resolve_field(channel, master)

    NORMALISED.parent.mkdir(parents=True, exist_ok=True)
    normalised = plate_from_field(field, 1024)
    normalised.save(NORMALISED, optimize=True)
    print(f"wrote    {NORMALISED.relative_to(ROOT)}  1024x1024  [{used}]")

    for relative, edge in DARK_TARGETS:
        destination = ROOT / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        plate = flatten_border(plate_from_field(field, edge))
        plate.save(destination, optimize=True)
        print(f"wrote    {relative}  {edge}x{edge}  {destination.stat().st_size // 1024} KB")

    for relative, edge in ON_LIGHT_TARGETS:
        destination = ROOT / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        plate_on_light(field, edge).save(destination, optimize=True)
        print(f"wrote    {relative}  {edge}x{edge}  {destination.stat().st_size // 1024} KB")

    # Trace the mask off the *shipped* 512 plate, so the vector mark in the lockup
    # and the raster mark in the icon are the same silhouette, not two cousins.
    trace_field = field_from_image(plate_from_field(field, 512))
    grid = clean_mask(mask_from_field(trace_field, threshold=0.5))
    documents = {
        "public/brand/wordmark.svg": wordmark_svg(WORDMARK_INK_DARK),
        "public/brand/wordmark-on-light.svg": wordmark_svg(WORDMARK_INK_LIGHT),
        "public/brand/lockup.svg": lockup_svg(grid),
    }
    for relative, document in documents.items():
        destination = ROOT / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(document, encoding="utf-8")
        print(f"wrote    {relative}  {destination.stat().st_size} bytes")

    if report:
        print_legibility(ROOT / "public/brand/brand-mark-64.png")

    return check_all()


def print_legibility(path: Path) -> None:
    """Print the 16px diagnostics used to judge the silhouette."""
    image = Image.open(path).convert("RGB")
    stats = legibility_report(image)
    print(
        "16px     coverage {:.0%}  blobs {:.0f}  largest {:.0%}  "
        "span {:.0%}x{:.0%}  sym {:.0%}".format(
            stats["coverage"],
            stats["blobs"],
            stats["largest_share"],
            stats["span_x"],
            stats["span_y"],
            stats["symmetry"],
        )
    )
    small = image.resize((16, 16), Image.LANCZOS)
    pixels = small.load()
    for y in range(16):
        print(
            "16px     "
            + "".join(
                "##"
                if (pixels[x, y][1] - pixels[x, y][0]) / (BRAND[1] - BRAND[0]) >= INK_THRESHOLD
                else ".."
                for x in range(16)
            )
        )


def check_lockup(path: Path) -> list[str]:
    """Assert the lockup's vector mark really is the silhouette in the raster plate.

    The lockup is the most fragile artefact: it is the only place where the mark
    exists as paths, and a tracing regression there is invisible until someone
    prints it. So the traced rings are rasterised back to a 512px mask and compared
    against the shipped plate with an IoU floor.
    """
    if not path.exists():
        return [f"{path.name} is missing"]
    document = path.read_text(encoding="utf-8")
    match = re.search(r'fill-rule="evenodd" d="([^"]+)"', document)
    if not match:
        return [f"{path.name}: no mark path found"]
    rings = path_rings(match.group(1))
    problems: list[str] = []
    if not 1 <= len(rings) <= 4:
        problems.append(f"{path.name}: mark traced as {len(rings)} rings, expected 1-4")
    mark_box = 256.0
    xs = [x for ring in rings for x, _ in ring]
    ys = [y for ring in rings for _, y in ring]
    if not xs or not ys:
        return problems + [f"{path.name}: mark path is empty"]
    coverage = (max(xs) - min(xs)) / mark_box
    if not 0.55 <= coverage <= 0.95:
        problems.append(f"{path.name}: mark spans {coverage:.0%} of its box")

    plate = ROOT / "public/brand-mark.png"
    if plate.exists():
        problems.extend(_compare_masks(path, rings, Image.open(plate).convert("RGB")))
    return problems


def _compare_masks(path: Path, rings: list[list[tuple[float, float]]],
                   plate: Image.Image) -> list[str]:
    """IoU between the lockup's vector mark and the 512px plate's accent mask."""
    edge = plate.size[0]
    field = field_from_image(plate)
    grid = clean_mask(mask_from_field(field, 0.5))
    # The lockup draws the mark inside a 256-unit box that was traced from the
    # 512px plate, so the comparison has to scale back up by edge / 256.
    scale = edge / 256.0
    rendered = Image.new("L", (edge, edge), 0)
    draw = ImageDraw.Draw(rendered)
    for index, ring in enumerate(rings):
        if len(ring) < 3:
            continue
        points = [(x * scale, y * scale) for x, y in ring]
        draw.polygon(points, outline=255 if index % 2 == 0 else 0,
                     fill=255 if index % 2 == 0 else 0)
    pixels = rendered.load()
    inter = union = 0
    for y in range(edge):
        for x in range(edge):
            vector = pixels[x, y] > 127  # type: ignore[operator]
            raster = grid[y][x]
            if vector and raster:
                inter += 1
            if vector or raster:
                union += 1
    if not union:
        return [f"{path.name}: could not compare the vector mark with the raster"]
    iou = inter / union
    print(f"lockup   vector mark vs raster plate IoU {iou:.1%}")
    if iou < 0.90:
        return [f"{path.name}: vector mark differs from the plate (IoU {iou:.0%})"]
    return []


def check_all() -> int:
    """Run every contract check over the files on disk; non-zero means a failure."""
    problems: list[str] = []
    for relative, edge in DARK_TARGETS:
        problems.extend(check_plate(ROOT / relative, edge))
    for relative, edge in ON_LIGHT_TARGETS:
        path = ROOT / relative
        if not path.exists():
            problems.append(f"{relative} is missing")
            continue
        image = Image.open(path)
        if image.size != (edge, edge):
            problems.append(f"{relative}: {image.size} != {edge}x{edge}")
        if image.mode != "RGBA":
            problems.append(f"{relative}: mode {image.mode} is not 8-bit truecolour+alpha")
    for relative in SVG_TARGETS:
        if not (ROOT / relative).exists():
            problems.append(f"{relative} is missing")
            continue
        problems.extend(validate_svg(ROOT / relative))
    problems.extend(check_lockup(ROOT / "public/brand/lockup.svg"))

    small = ROOT / "public/brand/brand-mark-64.png"
    if small.exists():
        problems.extend(check_legible(Image.open(small).convert("RGB")))

    wordmark, (box_w, box_h) = wordmark_geometry()
    ratio = box_w / box_h
    if abs(ratio - WORDMARK_ASPECT) > 0.02:
        problems.append(f"wordmark aspect {ratio:.3f} != {WORDMARK_ASPECT}")
    if not wordmark:
        problems.append("wordmark path is empty")

    if problems:
        print("\nFAILED")
        for problem in problems:
            print(f"  - {problem}")
        return 1
    print("\nOK       every C-BRAND-ASSETS rule holds")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the AragonRouter brand assets.")
    parser.add_argument("--channel", choices=("auto", "codex", "mass", "geometric"),
                        default="auto", help="generation channel (default: auto)")
    parser.add_argument("--master", type=Path, default=DEFAULT_MASTER,
                        help="master PNG for the codex/MaaS channel")
    parser.add_argument("--check-only", action="store_true",
                        help="assert the shipped files without rewriting them")
    parser.add_argument("--report", action="store_true", help="print 16px diagnostics")
    args = parser.parse_args()

    if args.check_only:
        return check_all()
    return build(args.channel, args.master, args.report)


if __name__ == "__main__":
    raise SystemExit(main())
