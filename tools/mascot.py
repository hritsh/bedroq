#!/usr/bin/env python3
"""Bedroq's mascot: an original dark pixel-art character, drawn on a 22x27 grid.

Writes resources/images/sprite_{idle,talk,listen,wave}{,_big,~bw}.png, menu_icon{,~bw}.png and
docs/mascot-preview.png. Run from the repo root:  uv run --with pillow tools/mascot.py
Colours are Pebble's 64-colour palette (each channel 0, 85, 170 or 255), so nothing shifts on the watch.
"""
import os
from PIL import Image

PAL = {
    ".": None,               # transparent
    "K": (0, 0, 0),          # outline, hoodie
    "H": (0, 0, 0),          # hair
    "h": (85, 85, 85),       # hair shine
    "S": (255, 255, 255),    # skin (pale)
    "s": (255, 170, 170),    # skin shade
    "E": (170, 0, 0),        # eye
    "e": (255, 0, 0),        # eye glint
    "M": (85, 0, 0),         # mouth
    "W": (255, 255, 255),    # drawstrings, socks
    "G": (0, 0, 0),          # hoodie seam
    "C": (85, 85, 85),       # hoodie
    "R": (255, 0, 85),       # hair pin
}

BASE = [
    "......................",
    ".......KKKKKKKK.......",
    ".....KKHHHHHHHHKK.....",
    "....KHHhhHHHHHHHHK....",
    "...KHHhHHHHHHHHHRRK...",
    "...KHHHHHHHHHHHHRRK...",
    "...KHHHHHHHHHHHHHHK...",
    "...KHHSSSSSSSSSSHHK...",
    "...KHSSSSSSSSSSSSHK...",
    "...KHSSeESSSSeESSHK...",
    "...KHSSEESSSSEESSHK...",
    "...KHSsSSSSSSSSsSHK...",
    "...KHHSSSSMMSSSSHHK...",
    "...KHHHSSSSSSSSHHHK...",
    "...KHHHHKSSSSKHHHHK...",
    "...KHHHKKKWKWKKKHHK...",
    "...KHHKKKKWKWKKKKHK...",
    "...KHHKKKKGKGKKKKHK...",
    "...KKKKKKKGKGKKKKKK...",
    "....KSKKKKKKKKKKKSK...",
    "....KSKKKKKKKKKKKSK...",
    ".....KKKKKKKKKKKKK....",
    "......KKKKKKKKKKK.....",
    ".......KWK...KWK......",
    ".......KWK...KWK......",
    ".......KKK...KKK......",
    "......................",
]


def frame(edits):
    rows = [list(r) for r in BASE]
    # The hoodie's inside is grey, so it stands apart from the black hair.
    for y in range(15, 23):
        for x in range(6, 16):
            if rows[y][x] == "K" and rows[y][x - 1] in "KC" and rows[y][x + 1] in "KCWG":
                rows[y][x] = "C"
    for (y, x), c in edits.items():
        rows[y][x] = c
    return ["".join(r) for r in rows]


def row_edits(y, text, x0):
    return {(y, x0 + i): c for i, c in enumerate(text) if c != " "}


# Talking: mouth open.
TALK = frame({(12, 10): "M", (12, 11): "M", (13, 10): "M", (13, 11): "M"})

# Listening: eyes glance to the side, right hand cupped by the ear (sleeve up the side).
LISTEN = {(9, 7): "E", (9, 8): "e", (10, 7): "E", (10, 8): "E",
          (9, 13): "E", (9, 14): "e", (10, 13): "E", (10, 14): "E"}
LISTEN.update({(19, 17): "K", (20, 17): "K"})
LISTEN.update(row_edits(8, "KKK", 18))
LISTEN.update(row_edits(9, "KSSK", 18))
LISTEN.update(row_edits(10, "KSSK", 18))
LISTEN.update(row_edits(11, "KSK", 18))
for y in range(12, 19):
    LISTEN.update(row_edits(y, "KKK", 18))
LISTEN = frame(LISTEN)

# Waving: right arm raised in a sleeve, open hand, a small smile.
WAVE = {(19, 17): "K", (20, 17): "K"}
WAVE.update(row_edits(2, "K.K.K", 17))
WAVE.update(row_edits(3, "KSKSK", 17))
WAVE.update(row_edits(4, "KSSSK", 17))
WAVE.update(row_edits(5, "KSSSK", 17))
WAVE.update(row_edits(6, ".KSK", 17))
for y in range(7, 18):
    WAVE.update(row_edits(y, "KKK", 18))
WAVE.update({(12, 9): "M", (12, 12): "M"})
WAVE = frame(WAVE)

FRAMES = {"idle": frame({}), "talk": TALK, "listen": LISTEN, "wave": WAVE}


def render(rows, scale, size, bw=False):
    w, h = len(rows[0]), len(rows)
    img = Image.new("RGBA", size, (0, 0, 0, 0))
    ox = (size[0] - w * scale) // 2
    oy = size[1] - h * scale  # stand on the bottom edge
    for y, r in enumerate(rows):
        for x, c in enumerate(r):
            col = PAL[c]
            if col is None:
                continue
            if bw:  # black and white watches: skin/whites white, the rest black
                col = (255, 255, 255) if sum(col) >= 400 or c in "SeW" else (0, 0, 0)
            for dy in range(scale):
                for dx in range(scale):
                    img.putpixel((ox + x * scale + dx, oy + y * scale + dy), col + (255,))
    return img


def main():
    out = "resources/images"
    for name, rows in FRAMES.items():
        assert all(len(r) == 22 for r in rows) and len(rows) == 27, name
        render(rows, 3, (67, 82)).save(f"{out}/sprite_{name}.png")
        render(rows, 4, (101, 122)).save(f"{out}/sprite_{name}_big.png")
        render(rows, 3, (67, 82), bw=True).save(f"{out}/sprite_{name}~bw.png")
    head = [r[2:20] for r in frame({})[1:16]]  # 18x15 head and shoulders
    icon = render(head, 1, (25, 25))
    icon.save(f"{out}/menu_icon.png")
    render(head, 1, (25, 25), bw=True).save(f"{out}/menu_icon~bw.png")
    # Preview on the watch's red, at the big size.
    os.makedirs("docs", exist_ok=True)
    sheet = Image.new("RGBA", (4 * 121, 142), (255, 0, 0, 255))
    for i, name in enumerate(FRAMES):
        sheet.alpha_composite(render(FRAMES[name], 4, (101, 122)), (10 + i * 121, 10))
    sheet.save("docs/mascot-preview.png")
    print("wrote", len(FRAMES) * 3 + 2, "images and docs/mascot-preview.png")


if __name__ == "__main__":
    main()
