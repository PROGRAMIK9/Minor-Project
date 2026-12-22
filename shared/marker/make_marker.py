"""Draw the PipeLab registration marker (shared/marker/pipelab-marker.png).

One fixed image for every project: phones (ARCore/ARKit) and XREAL find it
with AR Foundation image tracking, so it ships in the app's reference image
library. Printed 150 mm wide. Lay it flat where the web's grid centre should
be, arrow pointing to the back of the scene (the web's -Z).

Image trackers want many sharp, non-repeating corners and no large flat
areas, so the field is seeded random polygons and rings in black and white,
around a plain arrow. Re-running gives the same image (fixed seed).

    python shared/marker/make_marker.py      # needs Pillow
"""
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
SEED = 25_2026
OUT = Path(__file__).with_name('pipelab-marker.png')


def main() -> None:
    rng = random.Random(SEED)
    img = Image.new('L', (SIZE, SIZE), 255)
    d = ImageDraw.Draw(img)
    margin = 56
    # Thick frame: a strong outline helps the tracker find the edges at a distance.
    d.rectangle([0, 0, SIZE - 1, SIZE - 1], fill=0)
    d.rectangle([margin, margin, SIZE - margin - 1, SIZE - margin - 1], fill=255)

    def inside(x: float, y: float, pad: float) -> bool:
        return margin + pad < x < SIZE - margin - pad and margin + pad < y < SIZE - margin - pad

    # A clear zone in the centre for the arrow.
    cx, cy, clear = SIZE / 2, SIZE / 2, 170

    for _ in range(420):
        r = rng.choice([10, 14, 18, 24, 32, 44])
        x, y = rng.uniform(margin, SIZE - margin), rng.uniform(margin, SIZE - margin)
        if not inside(x, y, r) or math.hypot(x - cx, y - cy) < clear + r:
            continue
        shade = rng.choice([0, 0, 0, 255])
        kind = rng.random()
        if kind < 0.55:
            n = rng.choice([3, 4, 5])
            a0 = rng.uniform(0, math.tau)
            pts = [(x + r * math.cos(a0 + i * math.tau / n + rng.uniform(-0.35, 0.35)),
                    y + r * math.sin(a0 + i * math.tau / n + rng.uniform(-0.35, 0.35))) for i in range(n)]
            d.polygon(pts, fill=shade)
        elif kind < 0.8:
            d.ellipse([x - r, y - r, x + r, y + r], outline=0, width=max(3, r // 4))
        else:
            w, h = r * rng.uniform(0.4, 1.4), r * rng.uniform(0.4, 1.4)
            d.rectangle([x - w, y - h, x + w, y + h], fill=shade)

    # The arrow: points to the top edge, which is the back of the scene.
    d.ellipse([cx - clear + 12, cy - clear + 12, cx + clear - 12, cy + clear - 12], outline=0, width=14)
    d.polygon([(cx, cy - 120), (cx + 70, cy - 20), (cx + 26, cy - 20), (cx + 26, cy + 110),
               (cx - 26, cy + 110), (cx - 26, cy - 20), (cx - 70, cy - 20)], fill=0)
    # An asymmetric notch on the frame (top-left) so the image has no rotational symmetry.
    d.rectangle([0, 0, 180, margin + 40], fill=0)
    img.save(OUT, optimize=True)
    print(OUT)


if __name__ == '__main__':
    main()
