"""Génère les icônes PNG de l'appli (écran d'accueil iPhone, Android, favicon).

Usage : python tools/make_icons.py
Pur Python (zlib) : aucune dépendance à installer.
"""

import math
import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icons"

BG = (11, 12, 16)
SEG = (38, 43, 61)
SEG_STRONG = (58, 64, 86)
GOLD = (255, 201, 77)
TEAL = (45, 212, 191)
CORAL = (251, 113, 133)


def smooth(edge_dist):
    """Couverture anti-crénelée à partir d'une distance signée (pixels, >0 = dedans)."""
    return max(0.0, min(1.0, edge_dist + 0.5))


def ring_cover(r, ang, radius, thick, a0, a1, gap_px):
    """Couverture d'un segment d'anneau (angles en tours, 0 = haut, sens horaire)."""
    radial = thick / 2 - abs(r - radius)
    if radial < -1:
        return 0.0
    span_lo = (ang - a0) % 1.0
    span = (a1 - a0) % 1.0
    if span_lo > span:
        return 0.0
    along = min(span_lo, span - span_lo) * 2 * math.pi * radius - gap_px / 2
    return smooth(radial) * smooth(along)


def draw(size, maskable=False):
    s = size
    scale = 0.82 if maskable else 1.0
    cx = cy = s / 2
    px = []
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            dx = x + 0.5 - cx
            dy = y + 0.5 - cy
            r = math.hypot(dx, dy) / scale
            ang = (math.atan2(dy, dx) / (2 * math.pi) + 0.25) % 1.0
            col = list(BG)

            def blend(c, a):
                for i in range(3):
                    col[i] = col[i] * (1 - a) + c[i] * a

            # Anneau extérieur : le chorus AABA.
            sec_colors = [TEAL, TEAL, CORAL, TEAL]
            for k, c in enumerate(sec_colors):
                a = ring_cover(r, ang, 0.405 * s, 0.05 * s, k / 4, (k + 1) / 4, 0.035 * s)
                if a:
                    blend(c, a)
            # Anneau des 8 temps : le 1 allumé.
            for k in range(8):
                c = GOLD if k == 0 else (SEG_STRONG if k == 4 else SEG)
                a = ring_cover(r, ang, 0.29 * s, 0.11 * s, k / 8, (k + 1) / 8, 0.03 * s)
                if a:
                    blend(c, a)
            # Point central.
            a = smooth(0.075 * s - r)
            if a:
                blend(GOLD, a)

            alpha = 255
            if not maskable:
                # Coins arrondis (le système iOS arrondit lui-même, mais c'est plus joli ailleurs).
                rad = 0.22 * s
                qx = max(abs(dx) - (s / 2 - rad), 0)
                qy = max(abs(dy) - (s / 2 - rad), 0)
                alpha = int(255 * smooth(rad - math.hypot(qx, qy)))
            row += bytes([int(col[0]), int(col[1]), int(col[2]), alpha])
        px.append(bytes(row))
    return b"".join(px)


def png(size, data):
    def chunk(tag, payload):
        c = struct.pack(">I", len(payload)) + tag + payload
        return c + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(data, 9)) + chunk(b"IEND", b"")


def main():
    OUT.mkdir(exist_ok=True)
    targets = [
        ("apple-touch-icon.png", 180, True),
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
    ]
    for name, size, maskable in targets:
        (OUT / name).write_bytes(png(size, draw(size, maskable)))
        print("écrit", name)


if __name__ == "__main__":
    main()
