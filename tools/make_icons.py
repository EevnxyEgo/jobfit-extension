#!/usr/bin/env python3
"""Generate JobFit's PNG icons with no third-party dependencies.

Draws a rounded square in the brand green with a white checkmark ("good fit")
and writes icons/16.png, icons/48.png, icons/128.png. Re-run after changing
the brand color or mark:  python tools/make_icons.py
"""

import math
import os
import struct
import zlib

GREEN = (15, 110, 86)   # --accent, #0F6E56
WHITE = (255, 255, 255)
SS = 4                  # supersampling factor for anti-aliased edges

# Checkmark vertices as fractions of the icon size.
CHECK = [(0.26, 0.52), (0.43, 0.69), (0.74, 0.33)]


def in_rounded_rect(x, y, n, r):
    cx = min(max(x, r), n - r)
    cy = min(max(y, r), n - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def dist_to_segment(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def sample(fx, fy, n, r, pts, thickness):
    """Return straight RGBA for a single sub-sample point."""
    if not in_rounded_rect(fx, fy, n, r):
        return (0, 0, 0, 0)
    d = min(
        dist_to_segment(fx, fy, *pts[0], *pts[1]),
        dist_to_segment(fx, fy, *pts[1], *pts[2]),
    )
    return (*WHITE, 255) if d <= thickness / 2 else (*GREEN, 255)


def make_rows(n):
    r = n * 0.22
    pts = [(px * n, py * n) for px, py in CHECK]
    thickness = max(1.5, n * 0.11)
    rows = bytearray()
    for y in range(n):
        rows.append(0)  # PNG filter type 0 (none) per scanline
        for x in range(n):
            ra = ga = ba = a_sum = 0.0
            for j in range(SS):
                for i in range(SS):
                    fx = x + (i + 0.5) / SS
                    fy = y + (j + 0.5) / SS
                    cr, cg, cb, ca = sample(fx, fy, n, r, pts, thickness)
                    a = ca / 255.0
                    ra += cr * a
                    ga += cg * a
                    ba += cb * a
                    a_sum += a
            samples = SS * SS
            if a_sum > 0:
                rows += bytes((round(ra / a_sum), round(ga / a_sum), round(ba / a_sum), round(255 * a_sum / samples)))
            else:
                rows += bytes((0, 0, 0, 0))
    return bytes(rows)


def write_png(n, path):
    def chunk(typ, data):
        return (
            struct.pack(">I", len(data))
            + typ
            + data
            + struct.pack(">I", zlib.crc32(typ + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)  # 8-bit RGBA
    idat = zlib.compress(make_rows(n), 9)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b""))


def main():
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(here, "icons")
    os.makedirs(out, exist_ok=True)
    for n in (16, 48, 128):
        write_png(n, os.path.join(out, f"{n}.png"))
        print(f"wrote icons/{n}.png")


if __name__ == "__main__":
    main()
