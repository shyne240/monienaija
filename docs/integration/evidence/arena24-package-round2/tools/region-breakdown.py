"""Region breakdown of pixel differences between an approved frame and a capture (no browser).
Usage: region_breakdown.py <approved.png> <actual.png> [threshold]
Regions: sidebar (x<280), topbar (y<64, x>=280), content (rest). Prints % of region pixels over threshold
and mean abs channel diff per region. Analysis only; not a conformance claim."""
import sys
from PIL import Image, ImageChops

a = Image.open(sys.argv[1]).convert('RGB')
b = Image.open(sys.argv[2]).convert('RGB').resize(a.size)
thr = int(sys.argv[3]) if len(sys.argv) > 3 else 24
d = ImageChops.difference(a, b).convert('L')
W, H = a.size
px = d.load()
regions = {
    'sidebar_x<280': (0, 0, 280, H),
    'topbar_y<64_x>=280': (280, 0, W, 64),
    'content': (280, 64, W, H),
}
out = {}
for name, (x0, y0, x1, y1) in regions.items():
    n = over = total = 0
    for y in range(y0, y1):
        for x in range(x0, x1):
            v = px[x, y]
            total += v
            n += 1
            if v > thr:
                over += 1
    out[name] = {
        'pct_over_threshold': round(100.0 * over / max(n, 1), 3),
        'mean_gray_diff': round(total / max(n, 1), 3),
    }
print(out)
