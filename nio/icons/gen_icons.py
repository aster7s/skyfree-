#!/usr/bin/env python3
"""Generate Nio PNG icons (ink, champagne gold) with no third-party libraries."""
import math
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))

BG_TOP = (26, 42, 74)
BG_BOT = (7, 11, 20)
GOLD_HI = (124, 236, 214)
GOLD = (79, 227, 193)
GOLD_LO = (47, 184, 154)


def png_bytes(width, height, pixels):
    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for (r, g, b, a) in row:
            raw += bytes((r, g, b, a))

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        c += struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        return c

    out = b"\x89PNG\r\n\x1a\n"
    out += chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    out += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    out += chunk(b"IEND", b"")
    return out


def blend(base, top, alpha):
    if alpha <= 0:
        return base
    if alpha >= 1:
        return top
    return tuple(int(round(base[i] + (top[i] - base[i]) * alpha)) for i in range(3))


def dist_seg(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    l2 = vx * vx + vy * vy
    t = 0.0 if l2 == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / l2))
    cx, cy = ax + t * vx, ay + t * vy
    return math.hypot(px - cx, py - cy)


def gold_at(t):
    """Vertical metallic ramp: highlight -> champagne -> bronze."""
    if t < 0.5:
        return blend(GOLD_HI, GOLD, t / 0.5)
    return blend(GOLD, GOLD_LO, (t - 0.5) / 0.5)


def render(size, maskable=False):
    """Draw the Nio mark: ink tile, thin gold ring, Marcellus-like gold N."""
    rows = []
    inset = 0 if maskable else size * 0.05
    radius = 0 if maskable else size * 0.20
    s = size
    ring_r = s * (0.35 if maskable else 0.375)
    ring_w = max(1.2, s * (0.0085 if maskable else 0.0075))

    scale = 0.62 if maskable else 0.68
    cx = (s - 1) / 2.0
    n_top = s * 0.5 - s * scale * 0.40
    n_bot = s * 0.5 + s * scale * 0.40
    n_left = cx - s * scale * 0.30
    n_right = cx + s * scale * 0.30
    stem_w = max(1.6, s * 0.038 * (scale / 0.68))
    serif = s * 0.105 * (scale / 0.68)
    serif_h = stem_w * 0.62

    for y in range(s):
        row = []
        for x in range(s):
            # Tile mask
            if maskable:
                inside = True
                edge_alpha = 1.0
            else:
                maxv = s - 1 - inset
                minv = inset
                rx = min(max(x, minv + radius), maxv - radius)
                ry = min(max(y, minv + radius), maxv - radius)
                d = math.hypot(x - rx, y - ry) - radius
                if x < minv or x > maxv or y < minv or y > maxv:
                    inside = d <= -0.5
                    edge_alpha = max(0.0, min(1.0, -d))
                else:
                    inside = True
                    edge_alpha = 1.0
            if not inside:
                row.append((11, 10, 9, 0))
                continue

            # Ink background with a soft warm top glow
            t = y / (s - 1)
            col = blend(BG_TOP, BG_BOT, min(1.0, t * 1.25))
            glow = max(0.0, 1.0 - math.hypot(x - cx, y - s * 0.08) / (s * 0.62))
            col = blend(col, (20, 30, 50), 0.55 * (glow ** 2))

            # Thin gold ring
            rd = abs(math.hypot(x - cx, y - s * 0.5) - ring_r)
            if rd < ring_w + 0.8:
                a = max(0.0, min(1.0, (ring_w + 0.8 - rd) / 1.2))
                col = blend(col, gold_at(max(0.0, min(1.0, (y / s - 0.12) * 1.25))), 0.85 * a)

            # The N: left stem, diagonal, right stem, four small serifs
            ink_gold = gold_at(max(0.0, min(1.0, (y - n_top) / (n_bot - n_top))))
            d = min(
                dist_seg(x, y, n_left, n_top, n_left, n_bot),
                dist_seg(x, y, n_right, n_top, n_right, n_bot),
                dist_seg(x, y, n_left, n_top, n_right, n_bot),
            )
            # Serifs (horizontal ticks) at the four stem ends
            for (sx, sy) in ((n_left, n_top), (n_left, n_bot), (n_right, n_top), (n_right, n_bot)):
                d = min(d, dist_seg(x, y, sx - serif / 2, sy, sx + serif / 2, sy) + stem_w * 0.18)
            half = stem_w * 0.5
            if d < half + 1.0:
                a = max(0.0, min(1.0, (half + 1.0 - d) / 1.4))
                col = blend(col, ink_gold, a)

            row.append((col[0], col[1], col[2], int(round(255 * edge_alpha))))
        rows.append(row)
    return png_bytes(s, s, rows)


def main():
    jobs = [
        ("icon-512.png", 512, False),
        ("icon-192.png", 192, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, True),
    ]
    for name, size, maskable in jobs:
        data = render(size, maskable)
        with open(os.path.join(HERE, name), "wb") as f:
            f.write(data)
        print(name, size, len(data), "bytes")


if __name__ == "__main__":
    main()
