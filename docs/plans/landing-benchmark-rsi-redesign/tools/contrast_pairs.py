"""Print the WCAG contrast of the colour pairs the redesign puts on screen.

Every value below is a C10 token from `src/app/globals.css`; the expected numbers in
`../spec.md` AC-142 come from this script, so a reviewer can recompute them instead of
trusting the prose. Read-only.

    python docs/plans/landing-benchmark-rsi-redesign/tools/contrast_pairs.py
"""

from __future__ import annotations

DARK = {
    "bg": "#121212",
    "surface": "#171717",
    "surface-2": "#1f1f1f",
    "border": "#2a2a2a",
    "text": "#ededed",
    "muted": "#8f8f8f",
    "brand": "#3ecf8e",
    "on-brand": "#04150d",
}

LIGHT = {
    "bg": "#ffffff",
    "surface": "#f8f8f8",
    "surface-2": "#f1f1f1",
    "border": "#e5e5e5",
    "text": "#1a1a1a",
    "muted": "#6b6b6b",
    "brand": "#0a7448",
    "on-brand": "#ffffff",
}

# (label, theme, foreground token, background token, what it is used for)
PAIRS = (
    ("muted on surface", "dark", "muted", "surface", "stock dot, rival ring, radar axis label"),
    ("muted on surface", "light", "muted", "surface", "stock dot, rival ring, radar axis label"),
    ("text on surface", "dark", "text", "surface", "reference tick"),
    ("text on surface", "light", "text", "surface", "reference tick"),
    ("brand on surface", "dark", "brand", "surface", "connector, evolved dot, radar polygon"),
    ("brand on surface", "light", "brand", "surface", "connector, evolved dot, radar polygon"),
    ("muted on surface-2", "dark", "muted", "surface-2", "illustrative badge, replay button"),
    ("muted on surface-2", "light", "muted", "surface-2", "illustrative badge, replay button"),
    ("text on surface-2", "dark", "text", "surface-2", "score in the evolved column"),
    ("text on surface-2", "light", "text", "surface-2", "score in the evolved column"),
    ("on-brand on brand", "dark", "on-brand", "brand", "gain badge, pressed toggle, HUD badge"),
    ("on-brand on brand", "light", "on-brand", "brand", "gain badge, pressed toggle, HUD badge"),
    ("border on surface", "dark", "border", "surface", "gridlines: decoration, exempt (1.4.11)"),
    ("border on surface", "light", "border", "surface", "gridlines: decoration, exempt (1.4.11)"),
)


def luminance(hex_colour: str) -> float:
    """Relative luminance per WCAG 2.1."""
    channels = [int(hex_colour[index : index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [value / 12.92 if value <= 0.03928 else ((value + 0.055) / 1.055) ** 2.4 for value in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def contrast(foreground: str, background: str) -> float:
    """Contrast ratio per WCAG 2.1: (lighter + 0.05) / (darker + 0.05)."""
    first, second = luminance(foreground), luminance(background)
    return (max(first, second) + 0.05) / (min(first, second) + 0.05)


def main() -> int:
    print(f"{'pair':<26} {'ratio':>6}  >=3:1  >=4.5:1  use")
    for label, theme, foreground, background, use in PAIRS:
        palette = DARK if theme == "dark" else LIGHT
        ratio = contrast(palette[foreground], palette[background])
        name = f"{theme} {label}"
        print(f"{name:<26} {ratio:6.2f}  {'yes' if ratio >= 3 else 'NO ':>5}  "
              f"{'yes' if ratio >= 4.5 else 'no ':>6}  {use} ({foreground} on {background})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
