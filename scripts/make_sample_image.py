"""Generate the built-in OCR demo sheet (public/samples/gcode-sample.png).

The sample is intentionally clean and high-contrast, like a freshly printed
program sheet. Real phone photos are handled by the in-app enhancement pipeline.
Run with Pillow installed:  python scripts/make_sample_image.py
On Windows the script uses Courier New Bold from C:/Windows/Fonts; other
platforms fall back to an installed monospace font or the bundled DejaVu font.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'samples' / 'gcode-sample.png'
OUT.parent.mkdir(parents=True, exist_ok=True)

LINES = [
    '%',
    'O1001 (BRACKET PLATE)',
    'G90 G21 G17 G40 G49 G80',
    'G54 G00 X0. Y0. Z50.',
    'T01 M06',
    'S6000 M03',
    'G43 H01 Z10.',
    'G00 X0. Y0. Z5.',
    'G01 Z-3. F120',
    'G01 X80. Y0. F600',
    'G03 X90. Y10. I0. J10.',
    'G01 X90. Y50.',
    'G03 X80. Y60. I-10. J0.',
    'G01 X10. Y60.',
    'G03 X0. Y50. I0. J-10.',
    'G01 X0. Y10.',
    'G03 X10. Y0. I10. J0.',
    'G00 Z50.',
    'M05',
    'M30',
    '%',
]

W, H = 1260, 1700
FONT_SIZE = 56
LINE_HEIGHT = 71
FONT_CANDIDATES = [
    'C:/Windows/Fonts/courbd.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Courier New Bold.ttf',
]

def find_font() -> ImageFont.FreeTypeFont:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, FONT_SIZE)
    raise SystemExit('未找到可用的等宽粗体字体，请编辑 FONT_CANDIDATES 指向本机字体。')

img = Image.new('RGB', (W, H), '#f4f3ee')
draw = ImageDraw.Draw(img)
draw.rectangle([30, 30, W - 30, H - 30], outline='#d3d2ca', width=2)
font = find_font()
for index, line in enumerate(LINES):
    draw.text((86, 76 + index * LINE_HEIGHT), line, font=font, fill='#111920')
img.save(OUT, optimize=True)
print('wrote', OUT, img.size)
