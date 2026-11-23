# public/landing/ — provenance of the shipped images

Everything in this directory is committed to the repository. The landing page never
fetches an image from a third party at runtime: this project's whole point is that
visitor data stays on your machine, and a hot-linked `images.unsplash.com` URL would
send every visitor's IP address to someone else's server.

Regenerate the bitmaps offline with `python design/build-landing-assets.py`
(`--check-only` asserts them without writing). The masters live in `design/ai/`.

| File | Master | How it is produced |
| --- | --- | --- |
| `hero-rsi.png` (1600×1000) | `design/ai/landing-hero.png` (2400×1500) | crop to the art, LANCZOS downsample, projected onto the `#121212`→`#3ecf8e` ramp |
| `hero-rsi@2x.png` (2400×1500) | same | the master re-encoded at its own size — never upscaled |
| `hero-rsi-on-light.png` (1600×1000) | same | the same art re-projected onto `#ffffff`→`#0a7448` (light plate, see below) |
| `hero-rsi-on-light@2x.png` (2400×1500) | same | the light plate at the master's own size |
| `rsi-loop.png` (1200×800) | `design/ai/landing-loop.png` (1200×800) | crop to the art, re-encoded, palette asserted |
| `rsi-loop-on-light.png` (1200×800) | same | the same diagram re-projected onto the light plate |
| `closing-band.jpg` (2400×900) | `design/ai/unsplash-closing-band.jpg` | crop to 2400×900, JPEG quality 82 |

The three `-on-light` files exist because the art is line work on a `#121212` field: on a
white page, unchanged, it reads as a black rectangle floating in the layout — the defect
`brand-mark-on-light.png` already solved for the logo. They are a re-projection of the same
masters, never a second generation, so the two plates cannot drift apart. `ThemedImage`
renders both and CSS shows one (the theme is a class on `<html>`, so neither `<picture>`
nor the server can choose) — which means both files are fetched, not swapped on demand.

The two illustrations were generated with the codex CLI's built-in image tool (the
prompts are Appendix B of `docs/plans/rsi-evolution-landing/spec.md`). They contain no
text, no lettering and no logo: the copy on the page comes from the i18n dictionaries.

## The photograph

`closing-band.jpg` is a stock photograph used once, as a full-bleed band behind the
closing call to action, with a `--bg` gradient painted over it so the text keeps its
contrast. It is an atmosphere shot, not a screenshot of this project — the screenshot
on the page is `public/screenshot-01.png`, produced by running this console locally.

- Title: “Two beams of light shining in darkness”
- Photographer: Liana S (`@cherstve_pechivo`)
- Photo page: https://unsplash.com/photos/two-beams-of-light-shining-in-darkness-UgKL6h7kPT8
- Downloaded: 2026-11
- License: the [Unsplash License](https://unsplash.com/license) — free to use, including
  commercially, with no permission needed; attribution is not required but is given here
  because hiding where a picture came from is how a project starts lying about its own
  work.

No Unsplash API key was used and no request is made to Unsplash at build or run time:
the file above was downloaded once, cropped, and committed.
