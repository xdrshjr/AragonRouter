# public/landing/ — provenance of the shipped images

Everything in this directory is committed to the repository. The landing page never
fetches an image from a third party at runtime: this project's whole point is that
visitor data stays on your machine, and a hot-linked `images.unsplash.com` URL would
send every visitor's IP address to someone else's server.

Regenerate the bitmaps offline with `python design/build-landing-assets.py`
(`--check-only` asserts them without writing). The masters live in `design/ai/`.

| File | Master | How it is produced |
| --- | --- | --- |
| `hero-rsi.png` (1600×1000) | `design/ai/landing-hero-v2.png` (2560×1600) | flatten → crop to the art → despeckle → LANCZOS downsample → ink clamp → projected onto the `#121212`→`#3ecf8e` ramp |
| `hero-rsi@2x.png` (2400×1500) | same | the same chain at a **0.94× downsample** of the master (2560→2400) — never upscaled |
| `hero-rsi-on-light.png` (1600×1000) | same | the same art re-projected onto `#ffffff`→`#0a7448` (light plate, see below) |
| `hero-rsi-on-light@2x.png` (2400×1500) | same | the light plate at the same 0.94× step |
| `rsi-loop.png` (1200×800) | `design/ai/landing-loop-v2.png` (1440×960) | crop to the art, despeckle, downsample, palette asserted |
| `rsi-loop-on-light.png` (1200×800) | same | the same diagram re-projected onto the light plate |
| `closing-band.jpg` (2400×900) | `design/ai/landing-hero-v2.png` | **crop, no resize**: `band_box()` cuts 2400×900 straight out of the dark plate, JPEG quality 82. Actual box `(80, 350, 2480, 1250)`; composited under the section's `opacity-70` veil it measures p95 42.9 / p99 62.7 (floors 38 / 60) |
| `open-graph.jpg` (1200×630) | `design/ai/landing-hero-v2.png` + `public/brand/brand-mark-256.png` | centre crop 2400×1260, LANCZOS to 1200×630, brand mark at 96×96 pasted at `(72, 72)` (the five-point `#121212` check passed on the first candidate), JPEG quality 82 |

The `-on-light` files exist because the art is a graphite composition on a `#121212` field:
on a white page, unchanged, it reads as a black rectangle floating in the layout — the defect
`brand-mark-on-light.png` already solved for the logo. They are a re-projection of the same
masters, never a second generation, so the two plates cannot drift apart. `ThemedImage`
renders both and CSS shows one (the theme is a class on `<html>`, so neither `<picture>`
nor the server can choose) — which means both files are fetched, not swapped on demand.

## The illustrations (2026-11 refresh)

Both were generated with the codex CLI's built-in image tool, one image per prompt, in a
single run each. Prompts are committed next to the masters
(`design/ai/landing-hero-v2.txt`, `design/ai/landing-loop-v2.txt`) so the pair is traceable
offline. The tool reported itself only as "OpenAI's built-in ImageGen tool" - it does not
expose an underlying model version - which is why no version number is claimed here.

- **Brief**: "graphite and jade" — near-black graphite plates carrying the volume, one jade
  green (`#3ecf8e`) channel carrying the meaning. Flat editorial illustration, solid shapes,
  two-tone palette, no gradients beyond smooth grey steps, no photographic texture, no glow.
- **Hero** (`landing-hero-v2.png`, 2560×1600, 8:5): a plate in three-quarter view with one
  channel entering from the left, a machined junction at 55–65% of the frame width, three
  channels out to the right, one of them curving back into a milled well.
- **Loop** (`landing-loop-v2.png`, 1440×960, 3:2): four rounded graphite guide slots in a
  ring, joined by one continuous jade band, the top-right slot raised and green-rimmed.
- **What the pipeline changes, and why it is allowed to**: the generator shaded the plates
  with a sandblasted texture the brief had forbidden, which cost 246 KB at 1600×1000 against
  a 200 KB budget. `flatten_texture` removes it with a *selective* median (only pixels whose
  neighbourhood is already flat) and snaps those pixels onto a 10-level grey ladder. Neither
  step can move a pixel that carries hue, so the brand green is untouched, and both are the
  identity on the previous masters — the six illustrations still rebuild byte for byte from
  them, which is the check that keeps this honest.
- **No text, no lettering, no logo** in either image: the copy on the page comes from the
  i18n dictionaries, and a coloured glyph would fail the palette assertion anyway.

## Retired assets

`design/ai/landing-hero.png` and `design/ai/landing-loop.png` are the previous masters (thin
line work on `#121212`, 5.14% and 3.12% non-background pixels). They are **no longer used by
the published files** and are kept for one reason: they are the fixtures for the AC-16
identity check — rebuilding the six illustrations from them with the current pipeline must
produce byte-identical output, which is what proves the ink clamp only ever touches neutral
pixels.

`design/ai/unsplash-closing-band.jpg` and the published `closing-band.jpg` it used to produce
are **retired from the build**: the closing band is now a crop of the hero master, so the
band and the illustration above it cannot disagree. The photograph is kept in `design/ai/` as
the documented fallback — if no crop window clears the ink floors (composited p99 ≥ 60 /
p95 ≥ 38), `render_closing_band()` falls back to it rather than shipping a strip that reads as
a missing image. Nothing in `public/landing/` references it today.

Its licence and credit are recorded here because the file is still in the repository:

- Title: “Two beams of light shining in darkness”
- Photographer: Liana S (`@cherstve_pechivo`)
- Photo page: https://unsplash.com/photos/two-beams-of-light-shining-in-darkness-UgKL6h7kPT8
- Downloaded: 2026-11
- License: the [Unsplash License](https://unsplash.com/license) — free to use, including
  commercially, with no permission needed; attribution is not required but is given here
  because hiding where a picture came from is how a project starts lying about its own work.

No Unsplash API key was used and no request is made to Unsplash at build or run time: the
file was downloaded once, cropped, and committed.
