"""Re-time CodyHouse's 25 frame ink strip into a smoother 48 frame grid for a slow theme switch.

Usage: python scripts/make_ink_sprite.py path/to/ink-transition-effect/img/ink.png   (needs Pillow)
"""
import sys
from pathlib import Path

from PIL import Image

W, H, SOURCE, COLS, ROWS = 640, 360, 25, 6, 8
OUT = Path(__file__).resolve().parent.parent / "frontend" / "src" / "assets" / "ink.webp"


def main(source: str) -> None:
    alpha = Image.open(source).convert("RGBA").getchannel("A")
    frames = [alpha.crop((i * W, 0, (i + 1) * W, H)) for i in range(SOURCE)]
    cover = [sum(v * n for v, n in enumerate(f.histogram())) / (255 * W * H) for f in frames]
    count = COLS * ROWS
    sheet = Image.new("L", (W * COLS, H * ROWS), 0)
    for k in range(count):
        t = k / (count - 1)
        # equal steps of covered area, eased at both ends: the source strip jumps early and idles late
        target = t * t * (3 - 2 * t) * cover[-1]
        i = next(i for i in range(SOURCE - 1) if cover[i + 1] >= target)
        mix = (target - cover[i]) / ((cover[i + 1] - cover[i]) or 1)
        frame = Image.blend(frames[i], frames[i + 1], min(max(mix, 0), 1))
        if k == count - 1:
            frame = Image.new("L", (W, H), 255)
        sheet.paste(frame, (k % COLS * W, k // COLS * H))
    mask = Image.new("RGBA", sheet.size, (0, 0, 0, 0))
    mask.putalpha(sheet)
    mask.save(OUT, "WEBP", quality=60, alpha_quality=82, method=6)
    print(OUT, mask.size, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main(sys.argv[1])
