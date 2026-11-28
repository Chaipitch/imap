#!/usr/bin/env python3
"""Generates res/mipmap-*/ic_launcher.png: a dolphin-blue disc with a map pin holding a bolt."""
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
S = 1024  # draw large, then downscale for smooth edges


def draw():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # disc with a vertical gradient (ocean blue)
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        r = int(0x1E + (0x0A - 0x1E) * t)
        g = int(0x9B + (0x4F - 0x9B) * t)
        b = int(0xF0 + (0xA8 - 0xF0) * t)
        gd.line([(0, y), (S, y)], fill=(r, g, b, 255))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).ellipse([24, 24, S - 24, S - 24], fill=255)
    im.paste(grad, (0, 0), mask)
    # pin (white): circle head + triangle tail
    cx, cy, R = S // 2, int(S * 0.42), int(S * 0.25)
    d.ellipse([cx - R, cy - R, cx + R, cy + R], fill="white")
    d.polygon([(cx - int(R * 0.86), cy + int(R * 0.5)), (cx + int(R * 0.86), cy + int(R * 0.5)),
               (cx, int(S * 0.86))], fill="white")
    # bolt (blue) inside the head
    u = R / 10.0
    bolt = [(1.5, -8), (-4.5, 1), (-0.5, 1), (-2, 8), (4.5, -1.5), (0.5, -1.5), (2.5, -8)]
    d.polygon([(cx + x * u, cy + y * u) for x, y in bolt], fill=(0x0E, 0x6F, 0xC8, 255))
    return im


def main():
    big = draw()
    for name, px in SIZES.items():
        out = os.path.join(ROOT, "res", "mipmap-" + name)
        os.makedirs(out, exist_ok=True)
        big.resize((px, px), Image.LANCZOS).save(os.path.join(out, "ic_launcher.png"), optimize=True)
    print("icons written")


if __name__ == "__main__":
    main()
