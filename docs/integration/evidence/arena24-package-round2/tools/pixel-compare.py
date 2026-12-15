#!/usr/bin/env python3
"""Pixel comparison of an approved reference render against an actual browser capture.

Usage: pixel-compare.py <approved.png> <actual.png> <diff-out.png> [--threshold 24]

Reports viewport sizes, the mean absolute channel difference, the share of pixels whose largest
channel difference exceeds the threshold, and the bounding box of changed pixels. The difference
image is the actual capture with differing pixels painted red. Element-level or visual judgement
is NOT produced here; this only measures pixels. Conformance needs a human assessment on top.
"""
import json
import sys

from PIL import Image, ImageChops, ImageDraw


def main() -> int:
    args = sys.argv[1:]
    if len(args) < 3:
        print(__doc__)
        return 2
    approved_path, actual_path, diff_path = args[0], args[1], args[2]
    threshold = 24
    if '--threshold' in args:
        threshold = int(args[args.index('--threshold') + 1])

    approved = Image.open(approved_path).convert('RGB')
    actual = Image.open(actual_path).convert('RGB')
    result = {
        'approved_size': list(approved.size),
        'actual_size': list(actual.size),
        'threshold': threshold,
    }
    if approved.size != actual.size:
        result['comparable'] = False
        result['reason'] = 'viewport sizes differ; no pixel comparison made'
        print(json.dumps(result, indent=1))
        return 1

    diff = ImageChops.difference(approved, actual)
    w, h = diff.size
    px = diff.load()
    total = w * h
    changed = 0
    sum_abs = 0
    minx, miny, maxx, maxy = w, h, -1, -1
    mask = Image.new('L', (w, h), 0)
    mpx = mask.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            m = max(r, g, b)
            sum_abs += r + g + b
            if m > threshold:
                changed += 1
                mpx[x, y] = 255
                if x < minx: minx = x
                if y < miny: miny = y
                if x > maxx: maxx = x
                if y > maxy: maxy = y
    result['comparable'] = True
    result['mean_abs_channel_diff'] = round(sum_abs / (total * 3), 3)
    result['pixels_over_threshold_pct'] = round(100.0 * changed / total, 3)
    result['changed_bbox'] = None if changed == 0 else [minx, miny, maxx, maxy]

    out = actual.copy()
    red = Image.new('RGB', (w, h), (255, 0, 0))
    out.paste(red, mask=mask)
    ImageDraw.Draw(out).text((8, h - 18), 'red = pixel diff > threshold', fill=(255, 0, 0))
    out.save(diff_path)
    print(json.dumps(result, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main())
