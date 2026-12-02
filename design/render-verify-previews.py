"""Write the §6.6 walkthrough evidence: each alpha plate composited onto both page backgrounds.

The pages themselves are rendered by Next; what cannot be checked by reading code is whether an
illustration still shows a rectangle against `--bg`. This composes every shipped plate onto the
two real token values, so that question has an artefact instead of an opinion.
"""

from pathlib import Path

from PIL import Image

DARK = (0x12, 0x12, 0x12)
LIGHT = (0xFF, 0xFF, 0xFF)
OUT = Path('docs/plans/landing-artwork-polish/verify')
OUT.mkdir(parents=True, exist_ok=True)

# The dark plate of each pair, and its light twin, shown on the background they are used on.
PAIRS = [
    ('hero-evolution.png', 'hero-evolution-on-light.png', 'hero'),
    ('rsi-forge.png', 'rsi-forge-on-light.png', 'rsi-forge'),
    ('rsi-loop.png', 'rsi-loop-on-light.png', 'rsi-loop'),
]
SHARED = ['closing-band.png']

for dark_name, light_name, stem in PAIRS:
    for name, background, theme in (
        (dark_name, DARK, 'dark'),
        (light_name, LIGHT, 'light'),
    ):
        plate = Image.open(f'public/landing/{name}').convert('RGBA')
        canvas = Image.new('RGBA', plate.size, background + (255,))
        composed = Image.alpha_composite(canvas, plate).convert('RGB')
        target = OUT / f'{stem}-{theme}.png'
        # Half scale keeps each artefact small enough to open; the seam is scale-invariant.
        composed.resize((composed.width // 2, composed.height // 2), Image.LANCZOS).save(target)
        print(f'{target}  {composed.size[0]}x{composed.size[1]} -> half')

for name in SHARED:
    plate = Image.open(f'public/landing/{name}').convert('RGBA')
    for background, theme in ((DARK, 'dark'), (LIGHT, 'light')):
        canvas = Image.new('RGBA', plate.size, background + (255,))
        composed = Image.alpha_composite(canvas, plate).convert('RGB')
        target = OUT / f'closing-band-{theme}.png'
        composed.resize((composed.width // 2, composed.height // 2), Image.LANCZOS).save(target)
        print(f'{target}  {composed.size[0]}x{composed.size[1]} -> half')
