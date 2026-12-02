# public/landing/ — provenance of the shipped images

Everything in this directory is committed to the repository. The landing page never
fetches an image from a third party at runtime: this project's whole point is that
visitor data stays on your machine, and a hot-linked `images.unsplash.com` URL would
send every visitor's IP address to someone else's server.

Regenerate the bitmaps offline with `python design/build-landing-assets.py`
(`--check-only` asserts them without writing). The masters live in `design/ai/`.

## The alpha-plate contract (2026-12)

Every illustration in this directory is an **alpha plate**: a `colour type 6` PNG whose
field is exactly transparent. The art therefore lands directly on `--bg` — `#121212` in the
dark theme, `#ffffff` in the light one — with no border, no shadow and no dark stage behind
it. What this replaced was a plate painted on a `#121212` field, which the page had to
explain with a stage: a black square on a light page and a darker-than-the-page square on a
dark one are the same defect seen twice.

The rules are asserted twice — once by `design/build-landing-assets.py` and again,
independently, by `tests/unit/landing/assets.test.ts`, which decodes the PNGs in Node:

| Rule | Claim |
| --- | --- |
| A1 | exact size, `colour type 6`, non-interlaced |
| A2 | the eight perimeter probes (four corners, four edge midpoints) have alpha 0 |
| A3 | every `alpha == 0` pixel is exactly `(0, 0, 0)` |
| A4 | every pixel at `alpha >= 32` is grey with `max <= 0x72`, or has a hue in 140–165° |
| A5 | the share of pixels with `alpha > 0` sits inside that asset's coverage window |
| A6 | that asset's jade count and lit-neutral count clear their floors |
| A7 | dark plates carry a bright jade (`max >= 0xA0`); light plates keep every jade at or below `0x50` |

A4 and A6 judge only pixels at `alpha >= 32`, because the 1.5px feather necessarily produces
"art × field" mixtures at the silhouette. A2 and A3 still cover every pixel: how clean the
transparent area is does not depend on that threshold.

The two 0x7x constants are not interchangeable. **`0x72`** is the palette's neutral cap
(`0x12 + 0x60`) and A4's bound. **`INK_CEILING` = `0x70`** is the same expression minus two
bytes, and it is what `clamp_ink_neutral` clamps to — the two bytes are the room the LANCZOS
ripple needs after the clamp.

## The shipped files

| File | Master | How it is produced |
| --- | --- | --- |
| `hero-evolution.png` (1440×900, dark) | `design/ai/landing-warrior-hero-v1.png` (1586×992) | `knockout_dark_field` (luma ≤ 18 → alpha 0, ≥ 22 kept, feathered between, rim un-premultiplied), re-centred on the subject in a 68% optical box (see below), LANCZOS to 1440×900, `smooth_rendered_texture`, a 4-level neutral ladder, `clamp_ink_neutral`, `project_alpha`. 215 KB |
| `hero-evolution-on-light.png` (1440×900, light) | same | the same plate with alpha and every grey copied verbatim and only the jade rebuilt at hue 155 / value 0x30–0x50. 200 KB |
| `rsi-forge.png` (1600×800, dark) | `design/ai/landing-warrior-forge-v1.png` (1774×887) | the same chain, for the three-beat robot triptych. 220 KB |
| `rsi-forge-on-light.png` (1600×800, light) | same | jade repainted, greys verbatim. 195 KB |
| `rsi-loop.png` (1200×800, dark) | `design/ai/landing-loop-v3.png` (1440×960, new) | `knockout_flat_field` on the white field (median of the four corners, tolerance 18), crop to the alpha bbox in an 86% box, LANCZOS down, clamp, project. 43 KB |
| `rsi-loop-on-light.png` (1200×800, light) | same | jade repainted, greys verbatim. 37 KB |
| `closing-band.png` (2048×768) | `design/ai/landing-ribbon-v1.png` (2048×768, new) | `knockout_flat_field`, clamp, project. **No resize**: the generator's native size is the published size (design Q-1: a master is never upscaled). 73 KB |
| `open-graph.jpg` (1200×630) | `design/ai/landing-warrior-hero-v1.png` + `public/brand/brand-mark-256.png` | the hero alpha plate resampled to 1200×630 and composited on a `#171717 → #121212` graphite radial, brand mark 96×96 at `(72, 72)`, JPEG quality 82. 33 KB |

## Why the hero plates use a smaller optical box (2026-12)

Every other plate is cropped so its art fills 86% of the shorter axis. The two hero plates fill
68%, and the difference is geometry rather than taste: the hero master's subject is tall and
narrow (517×619 px of art in a 1586×992 frame), so fitting it to a 1440×900 frame already caps
it at ~47% of the width. Cropping to the *subject* rather than to the knockout's stray specks
(see `art_bbox`) then magnifies it enough to push the plate to 304 KB against a 220 KB budget
and the eager pair to 583 KB against 480 KB. At 68% the plate keeps the scale it was already
published at — the robot still occupies ~37% of the frame width — while sitting in the middle
of it rather than against the left edge, so the centring fix costs no bytes and no page weight.

The `-on-light` files exist for the same reason as `brand-mark-on-light.png`: the theme is a
class on `<html>`, so neither `<picture>` nor the server can choose a plate, and `ThemedImage`
renders both while CSS shows one. Both files are therefore fetched, not swapped on demand —
which is why `tests/unit/landing/assets.test.ts` budgets them separately and pins the two eager
hero plates at ≤ 480 KB together.

The light plates are a *projection*, never a second generation: alpha is copied, every grey is
copied (A4's `0x72` cap already makes them "dark ink on white paper"), and only the accent is
rebuilt, because `#3ecf8e` is 1.9:1 on white while the light theme's `--brand` (`#0a7448`) is
5.83:1. So the two plates cannot drift apart.

## The two new masters (2026-12)

Both were generated with the codex CLI's built-in image tool, one image per prompt, and the
prompts are committed next to the masters as `design/ai/landing-loop-v3.txt` and
`design/ai/landing-ribbon-v1.txt`. The tool did not expose a model version on either run, so
none is claimed here.

- **`landing-loop-v3.png` (1440×960)** — the `#rsi` mechanism diagram, redrawn because the
  previous one read as a vague loop. Four rounded graphite guide slots in a ring, joined by one
  continuous jade ribbon that neither crosses nor breaks, the top-right slot raised and
  jade-rimmed to mark "this step is the engine", the inside left empty. Flat solid fills, sharp
  silhouette on a pure white field, no text and no icon anywhere.
- **`landing-ribbon-v1.png` (2048×768)** — the closing band, redrawn as an abstract ribbon of
  light instead of a crop of the hero plate. A few very soft grey strands crossing in the lower
  third, faint jade threads where they meet, the upper two thirds empty because the copy sits
  there. Both prompts write "pure white field, exactly two colour families (graphite and jade),
  no channel above `#72`, no text" into the body, because the knockout and A4 depend on it.

`landing-ribbon-v1.png` is the generator's **native** 2048×768. The tool produced a
2400×900 upscale of its own frame; that file was discarded rather than shipped, because AC-170
says a published size may never exceed its master and an upscale adds no detail.

## What the pipeline changes, and why it is allowed to

A raw render costs about 520 KB at the published size, most of it matte grain across the
near-black field. The alpha knockout is what makes the file *both* smaller and correct: turning
the field into alpha removes that entropy, and `smooth_rendered_texture` medians the residual
grain on flat grey faces only.

Two further passes are pure byte budget, and both are recorded as findings in
`docs/plans/landing-artwork-polish/spec.md` (`## 实施过程发现的方案缺陷`, D-2 and D-3):

- `quantise_render_neutrals(step=4)` snaps neutral faces onto a 4-level grey ladder. Measured:
  the triptych is 236 KB untouched and 217 KB at step 4 (budget 230); the hero 227 KB and
  214 KB (budget 220). Jade is never touched (its spread puts it outside the neutral branch),
  alpha is carried verbatim, and every level only rounds *down*, so the ladder cannot push a
  neutral past `INK_CEILING`.
- `quantise_alpha_ramp(step=8)` quantises the feathered alpha ramp, leaving `0` and `255`
  exact. Worth about 13 KB per plate; the ramp between them is 3% per step, which is not a
  visible edge.

Neither pass can move a pixel that carries hue, so the brand green is untouched. JPEG was never
an option for these files: it cannot carry alpha, and re-encoding a plate as JPEG to make it
measurable introduces exactly the ringing A4 rejects.

## Retired assets

`closing-band.jpg` is **deleted** as of 2026-12: the closing band is an alpha PNG now, and
keeping both would double the payload for one section. `LandingClosing.tsx` references the
`.png`, `design/build-landing-assets.py` no longer writes the `.jpg`, and
`tests/unit/landing/assets.test.ts` asserts the `.jpg` is gone.

`design/ai/landing-hero-v2.png` stays in the repository even though no published file is cut
from it any more: it is the master of the retired flat hero and the fixture that proves the ink
clamp only ever touches neutral pixels.

`design/ai/landing-loop-v2.png` likewise stays as a fixture; `rsi-loop.png` is built from
`landing-loop-v3.png` now.

`design/ai/landing-hero.png` and `design/ai/landing-loop.png` are the oldest masters (thin line
work on `#121212`), kept for the same identity check.

`design/ai/unsplash-closing-band.jpg` is **no longer reachable from the build** — the closing
band is a generated ribbon with its own master, so there is no photo fallback left to fall back
to. The file stays in `design/ai/` and its licence is recorded here because it is still in the
repository:

- Title: “Two beams of light shining in darkness”
- Photographer: Liana S (`@cherstve_pechivo`)
- Photo page: https://unsplash.com/photos/two-beams-of-light-shining-in-darkness-UgKL6h7kPT8
- Downloaded: 2026-11
- License: the [Unsplash License](https://unsplash.com/license) — free to use, including
  commercially, with no permission needed; attribution is not required but is given here
  because hiding where a picture came from is how a project starts lying about its own work.

No Unsplash API key was used and no request is made to Unsplash at build or run time: the
file was downloaded once and committed.

## The evidence screenshot is not an illustration

`public/screenshot-01.png` (used by `#proof`) is a capture of this project's own console
running. Its dark pixels come from the console's own dark theme, and it is **not** knocked out,
recoloured or redrawn: doing so would stop it being evidence. Only its *frame* changed — a
hairline window with a `--surface` title bar, and no drop shadow. It is deliberately outside
this directory and outside the alpha contract.
