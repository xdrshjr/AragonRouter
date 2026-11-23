# design/ — the brand asset pipeline

Everything the site ships as brand art comes out of this directory, from one master
image, with no network access:

| Shipped file | Size | Source |
| --- | --- | --- |
| `public/brand-mark.png` | 512×512 | master → duotone projection (the `src` anchor of `BrandMark`) |
| `public/brand/brand-mark-1024.png` | 1024×1024 | same plate, hi-dpi / hero |
| `public/brand/brand-mark-256.png` | 256×256 | same plate, 12–40px UI usage |
| `public/brand/brand-mark-64.png` | 64×64 | same plate, small chrome |
| `public/brand/brand-mark-on-light.png` | 512×512 | transparent plate, brand-green ink (light theme) |
| `public/brand/wordmark.svg` | vector | constructed monoline glyph paths, ink `#f5f5f5` |
| `public/brand/wordmark-on-light.svg` | vector | same paths, ink `#121212` |
| `public/brand/lockup.svg` | vector | traced mark silhouette + wordmark, horizontal lockup |
| `src/app/icon.png` | 256×256 | identical bytes to `brand-mark-256.png` (App Router file convention) |
| `src/app/apple-icon.png` | 180×180 | same plate at Apple's touch-icon size |
| `design/preview-32.png` | 32×32 | the 16px legibility self-check artefact |

The landing page's images are built by a second script from masters committed alongside the
brand master; see [Landing-page assets](#landing-page-assets) below.

`public/brand-mark.png` is 24 KB, well under the 120 KB budget: the projection only
ever emits colours on one line segment, so the PNG's entropy is tiny.

## Regenerate

```powershell
python design/build-brand-assets.py            # rebuild every shipped asset (offline)
python design/build-brand-assets.py --report   # + 16px legibility diagnostics
python design/build-brand-assets.py --check-only  # assert the files on disk, write nothing
python design/build-brand-assets.py --channel geometric   # skip the master, draw the fork
python design/build-brand-assets.py --channel mass        # re-generate one candidate on MaaS
```

`--channel mass` shells out to `design/ai-logo.py --id fork` and builds from what
comes back; it needs `MAAS_API_KEY` in `design/.env` and a network. `--channel auto`
(the default) uses the committed codex master, reaches for MaaS only when that
master is missing *and* the key is present, and otherwise falls back to geometry —
so a bare offline checkout always succeeds.

The script writes the files, then runs every numeric rule of the asset contract
(squareness, 8-bit truecolour, non-interlaced, corners and edge midpoints exactly
`#121212`, all pixels within 12 units of the `#121212`→`#3ecf8e` segment, peak
greenness ≥ 135, horizontal centring < 6 % of the width, margins > 5 %, 16px
legibility, valid XML in every SVG) and exits non-zero if any of them fails. The
same rules are asserted independently in `tests/unit/brand-assets.test.ts`, so a
regression has to defeat both to ship.

## Generation channel: what was tried, in order

1. **codex CLI `gpt image` — used.** Probed with `codex --version`,
   `codex --help`, `codex exec --help`, `codex login status` and
   `codex features list`. There is no `codex image` subcommand and no
   generate-image flag: `-i/--image` only attaches *input* images, and `-o` writes
   the agent's last *message*. Image generation is a built-in agent tool instead
   (`image_generation  stable  true`, backed by the bundled `imagegen` skill), so
   the channel is driven by prompting `codex exec` and harvesting the PNG it drops
   under `$CODEX_HOME/generated_images/`. The mark shipped today is
   `design/ai/codex-fork.png` (1254×1254), produced that way and committed so
   rebuilds stay offline. `design/ai/codex-probe.png` is an earlier, rejected
   candidate (it read as a compass, not a router).
2. **`design/ai-logo.py` — Alibaba MaaS, `qwen-image-3.0-pro`.** Available and
   previously verified (`design/probe-maas.py`): `POST
   {MAAS_BASE_URL}/api/v1/services/aigc/multimodal-generation/generation` with
   `MAAS_API_KEY` read from `design/.env`. Both values are git-ignored and are
   never written into a tracked file or a test. Needs the network, so it is only a
   fallback.
3. **Pure-Python geometry — implemented, one flag away.** `--channel geometric`
   rasterises the same routing-fork silhouette from strokes with Pillow, and the
   lockup's vector path is then traced from that raster. This is the channel that
   makes "reproducible on a bare checkout with no network and no codex" true.

## The motif

One silhouette, nothing collaged: a single thick trace rises from the bottom,
reaches a junction node and forks into two arms that end in square terminals — one
request in, a fan-out to several upstreams out. Read from the front it is also a
capital **A** (two legs, one crossbar level), which ties the mark to the name. The
construction rules are the ones the reference marks follow (Anthropic's burst,
Supabase's bolt, Vercel's triangle): one weight, mitred 45°/90° joints, hard
terminals, no curve, no gradient, no glow, no shadow, no bevel, no texture, no
lettering, no frame. Single-colour print still works, and the equal-weight legs are
why it survives 16px.

## How the pipeline works

```
master PNG
  → accent "greenness" field        (single channel: how far a pixel leans mint)
  → robust white point              (median of the mark's own ink, not the max:
                                     generative masters have a few #00ff00 specks)
  → crop to the mark, centre,       (74 % optical box, 13 % margin every side)
    scale with LANCZOS
  → unsharp in the *field* domain   (≤ 48px only, so sharpening cannot leave the ramp)
  → project onto #121212→#3ecf8e    (t = 0 → BG, t = 1 → BRAND, exact lerp)
  → export every size
  → threshold → Moore contour trace → Ramer–Douglas–Peucker simplify
  → lockup.svg
```

Two details are worth keeping: projection happens in the field domain, never on
RGB, which is what makes the ramp distance exactly 0 instead of "close enough"; and
the vector mark is traced from the *shipped* 512px plate, so the lockup and the
raster icon cannot drift apart (`--check-only` re-rasterises the traced path and
compares it with the plate, failing below 90 % IoU — currently 98.8 %).

## Tools in this directory

| Script | Purpose |
| --- | --- |
| `build-brand-assets.py` | the pipeline above; the only writer of shipped assets |
| `build-landing-assets.py` | the landing-page images (`public/landing/*`), from the two AI masters plus one photograph |
| `ai-logo.py` | channel 2: MaaS `qwen-image-3.0-pro` candidate generation |
| `probe-maas.py` | one-off probe that established the MaaS route and payload shape |
| `score-logos.py` | ranks candidate masters on coverage, solidity, symmetry, centring, margins, palette fit |
| `inspect-logo.py` | reports background bleed, bounding box and dominant palette for a candidate |
| `contact-sheet.py` | tiles candidates into one sheet for side-by-side review |
| `preview-ascii.py` | renders a PNG's accent mask as terminal ASCII (the 16px check) |
| `preview-svg.py` | renders the emitted SVG paths (lines, cubics, arcs, even-odd fills) as ASCII |

`preview-ascii.py` and `preview-svg.py` exist because the pipeline runs headlessly:
"is this still one shape at 16px?" and "do these letterforms read as
AragonRouter?" are questions statistics cannot answer, and both tools answer them
without an image viewer or a new dependency.

## Landing-page assets

`public/landing/` holds the only images the landing page at `/` renders. They come from three
masters, all committed, so a bare offline checkout rebuilds every one of them:

| Shipped file | Size | Source |
| --- | --- | --- |
| `public/landing/hero-rsi.png` | 1600×1000 | `design/ai/landing-hero.png` (2400×1500) → crop, LANCZOS downsample |
| `public/landing/hero-rsi@2x.png` | 2400×1500 | the same master, re-encoded at its own size (never upscaled) |
| `public/landing/hero-rsi-on-light.png` (`@2x`) | as above | the same art re-projected onto the light palette |
| `public/landing/rsi-loop.png` | 1200×800 | `design/ai/landing-loop.png` (1200×800) → crop, re-encoded |
| `public/landing/rsi-loop-on-light.png` | 1200×800 | the same diagram re-projected onto the light palette |
| `public/landing/closing-band.jpg` | 2400×900 | `design/ai/unsplash-closing-band.jpg` → crop, JPEG q82 |
| `public/landing/CREDITS.md` | — | hand-written provenance of the photograph |

The two illustration pairs exist because the art is line work on a `#121212` field. On a white
page, unchanged, it reads as a black rectangle floating in the layout — the defect
`brand-mark-on-light.png` already solved for the logo. A stylesheet cannot recolour a bitmap and
the theme is a class on `<html>` rather than `prefers-color-scheme`, so `<picture><source media>`
cannot choose either; the page therefore renders both plates and CSS shows one, exactly as
`BrandMark.tsx` documents for the logo.

The light plate is a *re-projection*, never a second generation: each pixel keeps its position on
the master `#121212`→`#3ecf8e` ramp and is repainted on `#ffffff`→`#0a7448`. Two gains are applied
because "brighter means more prominent" inverts on white: `LIGHT_INK_GAMMA` (0.45) lifts the
mid-tones so a 35 %-strength routing trace does not turn into pale mint, and `NEUTRAL_INK_GAIN`
(3.1) does the same for the loop diagram `#3a3a3a` outlines. Both are monotone, so the tiering of
the drawing survives.

```bash
python design/build-landing-assets.py              # rebuild the seven files
python design/build-landing-assets.py --check-only # assert what is on disk, write nothing
```

The scale runs the same way as the brand set - big master in, smaller published file out -
because the reverse (a 1600px render upscaled 1.5x to fake a `@2x`) spends a 380 KB budget on
interpolation noise. It is the exact error an earlier draft of this pipeline made.

The numeric contract, asserted by the script and re-asserted independently by
`tests/unit/landing/assets.test.ts` (which decodes the PNGs in Node, so the check survives a
broken script): exact size, 8-bit truecolour PNG, non-interlaced, all four corners and all four
edge midpoints exactly at that plate background colour (so the art meets the page with no seam),
and every pixel either on that plate background→brand segment within 12 units **or** a bounded
neutral. Dark plate: `#121212`…`#727272`. Light plate: `#686868`…`#ffffff`, floored at the relative
luminance of `#0a7448` - "as dark as the accent" is the edge, so black glyph ink still fails while
the repainted outlines and their antialiasing pass.

That colour rule is only half of "no text in AI art". Machine-decidable is the half worth
automating: a glyph, a logo or a stray hue almost certainly leaves the palette. Same-hue
lettering can pass it, so the second gate is a human 100% / 400% review with screenshots kept
in `docs/plans/rsi-evolution-landing/verify/`. An assertion with no threshold is not an
assertion, and this pipeline does not ship one.
