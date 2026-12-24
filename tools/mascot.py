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

# Thinking: hand on her chin, mouth to one side, eyes glancing up. Two frames, eyes up-right and
# up-left, so she looks around while the thought cloud fills.
def think(right):
    e = {}
    for x in (7, 8, 13, 14):  # eyes move up a row
        e[(10, x)] = "S"
    lx, rx = (8, 14) if right else (7, 13)
    for ex in (7, 13):
        e[(8, ex)] = "E"; e[(8, ex + 1)] = "E"
        e[(9, ex)] = "E"; e[(9, ex + 1)] = "E"
    e[(8, lx)] = "e"; e[(8, rx)] = "e"
    e.update({(12, 10): "S", (12, 11): "S", (12, 12): "M"})  # a small, sideways mouth
    # Her right hand (viewer's left) as a fist under her chin, a grey sleeve down to the shoulder.
    e.update(row_edits(13, "KSSK", 4))
    e.update(row_edits(14, "KSSSK", 4))
    e.update(row_edits(15, "KSsSK", 4))
    e.update(row_edits(16, "KCCK", 4))
    for y in range(17, 20):
        e.update(row_edits(y, "KCCK", 4))
    e.update({(19, 5): "C", (20, 5): "K"})  # that hand is no longer by her side
    return frame(e)


THINK_A, THINK_B = think(True), think(False)

# The thought cloud, with one to three dots filled in. Its puffs trail down-left to her head.
CLOUD = [
    "......KKKKKKKKK.....",
    "....KKWWWWWWWWWKK...",
    "...KWWWWWWWWWWWWWK..",
    "..KWWWWWWWWWWWWWWWK.",
    "..KWWWWWWWWWWWWWWWK.",
    "..KWWWWWWWWWWWWWWWK.",
    "..KWWWWWWWWWWWWWWWK.",
    "...KWWWWWWWWWWWWWK..",
    "....KKWWWWWWWWWKK...",
    "......KKKKKKKKK.....",
    "....................",
    "...KKK..............",
    "...KWK..............",
    "...KKK..............",
    ".KK.................",
    ".KK.................",
]


def cloud(dots):
    rows = [list(r) for r in CLOUD]
    for i in range(dots):
        for y in (5, 6):
            for x in (5 + 4 * i, 6 + 4 * i):
                rows[y][x] = "K"
    return ["".join(r) for r in rows]


FRAMES = {"idle": frame({}), "talk": TALK, "listen": LISTEN, "wave": WAVE,
          "think_a": THINK_A, "think_b": THINK_B}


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


RED = (255, 0, 0)
UPSTREAM = "414aa67"  # Bucky 1.5.1, the source of the menu icons

# Notes, as white line art: a page with a folded corner and three lines.
NOTES_ICON = [
    ".........................",
    ".........................",
    ".....WWWWWWWWWWWW........",
    ".....W..........WW.......",
    ".....W..........W.W......",
    ".....W..........W..W.....",
    ".....W..........WWWWW....",
    ".....W..............W....",
    ".....W..WWWWWWWWW...W....",
    ".....W..............W....",
    ".....W..............W....",
    ".....W..WWWWWWWWWW..W....",
    ".....W..............W....",
    ".....W..............W....",
    ".....W..WWWWWWWWWW..W....",
    ".....W..............W....",
    ".....W..............W....",
    ".....W..WWWWWW......W....",
    ".....W..............W....",
    ".....W..............W....",
    ".....WWWWWWWWWWWWWWWW....",
    ".........................",
    ".........................",
    ".........................",
    ".........................",
]


# Chats, as white line art: two overlapping speech bubbles.
CHATS_ICON = [
    ".........................",
    ".........................",
    ".........................",
    ".........................",
    ".........................",
    "..WWWWWWWWWWWW...........",
    ".W............W..........",
    ".W............W..........",
    ".W..W..W..W...W..........",
    ".W............WWWWWWW....",
    ".W............W......W...",
    "..WWWW.WWWWWWW.......W...",
    "....W.W.....W........W...",
    "....WW......W..W.W.W.W...",
    "....W.......W........W...",
    "............W........W...",
    ".............WWWW.WWW....",
    ".................W.W.....",
    "..................WW.....",
    "...................W.....",
    ".........................",
    ".........................",
    ".........................",
    ".........................",
    ".........................",
]


# Voice note, as white line art: a microphone capsule on a stand.
VOICE_ICON = [
    ".........................",
    ".........................",
    "..........WWWWW..........",
    ".........W.....W.........",
    "........W.......W........",
    "........W.......W........",
    "........W.......W........",
    "........W.......W........",
    "........W.......W........",
    "........W.......W........",
    "........W.......W........",
    ".....W..W.......W..W.....",
    ".....W...W.....W...W.....",
    ".....W....WWWWW....W.....",
    "......W...........W......",
    ".......W.........W.......",
    "........WW.....WW........",
    "..........WWWWW..........",
    "............W............",
    "............W............",
    "............W............",
    "........WWWWWWWWW........",
    ".........................",
    ".........................",
    ".........................",
]


def backed(rows, scale, size, bw=False):
    """rows drawn at scale on a rounded red square (white on black-and-white watches)."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    r = max(2, size // 8)
    fill = (255, 255, 255, 255) if bw else RED + (255,)
    for y in range(size):
        for x in range(size):
            dx = max(r - x, x - (size - 1 - r), 0)
            dy = max(r - y, y - (size - 1 - r), 0)
            if dx * dx + dy * dy <= r * r:
                img.putpixel((x, y), fill)
    w, h = len(rows[0]) * scale, len(rows) * scale
    img.alpha_composite(render(rows, scale, (w, h), bw=bw), ((size - w) // 2, size - h))
    return img


def inverted(path):
    """An upstream icon with its colours flipped (black line art on white becomes white on black)."""
    import io
    import subprocess
    data = subprocess.check_output(["git", "show", f"{UPSTREAM}:resources/{path}"])
    img = Image.open(io.BytesIO(data)).convert("RGBA")
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a:
                px[x, y] = (255 - r, 255 - g, 255 - b, a)
    return img


def main():
    out = "resources/images"
    for name, rows in FRAMES.items():
        assert all(len(r) == 22 for r in rows) and len(rows) == 27, name
        render(rows, 3, (67, 82)).save(f"{out}/sprite_{name}.png")
        render(rows, 4, (101, 122)).save(f"{out}/sprite_{name}_big.png")
        render(rows, 3, (67, 82), bw=True).save(f"{out}/sprite_{name}~bw.png")
    for n in (1, 2, 3):
        rows = cloud(n)
        render(rows, 2, (40, 32)).save(f"{out}/cloud_{n}.png")
        render(rows, 3, (60, 48)).save(f"{out}/cloud_{n}_big.png")
        render(rows, 2, (40, 32), bw=True).save(f"{out}/cloud_{n}~bw.png")
    head = [r[2:20] for r in frame({})[1:16]]  # 18x15 head and shoulders
    # Launcher and store icons: her head on a red rounded square, so it shows on dark screens.
    backed(head, 1, 25).save(f"{out}/menu_icon.png")
    backed(head, 1, 25, bw=True).save(f"{out}/menu_icon~bw.png")
    # The Hermes chat screen's header: her head, no backing (it sits on the red header).
    render(head, 2, (36, 30)).save(f"{out}/chat_head.png")
    render(head, 2, (36, 30), bw=True).save(f"{out}/chat_head~bw.png")
    os.makedirs("store", exist_ok=True)
    backed(head, 7, 144).save("store/icon-144.png")
    backed(head, 2, 48).save("store/icon-48.png")
    # Down-menu icons as white line art for Bedroq's dark lists: Bucky's three, inverted from
    # the upstream originals, plus Notes.
    for name in ("menu_alarms", "menu_timers", "menu_reminders"):
        for suffix in ("", "~bw"):
            inverted(f"images/{name}{suffix}.png").save(f"{out}/{name}{suffix}.png")
    notes = render(NOTES_ICON, 1, (25, 25))
    notes.save(f"{out}/menu_notes.png")
    notes.save(f"{out}/menu_notes~bw.png")
    chats = render(CHATS_ICON, 1, (25, 25))
    chats.save(f"{out}/menu_chats.png")
    chats.save(f"{out}/menu_chats~bw.png")
    voice = render(VOICE_ICON, 1, (25, 25))
    voice.save(f"{out}/menu_voice.png")
    voice.save(f"{out}/menu_voice~bw.png")
    # Preview on the watch's red, at the big size.
    os.makedirs("docs", exist_ok=True)
    sheet = Image.new("RGBA", (len(FRAMES) * 121 + 70, 142), (255, 0, 0, 255))
    sheet.alpha_composite(render(cloud(3), 3, (60, 48)), (len(FRAMES) * 121, 10))
    for i, name in enumerate(FRAMES):
        sheet.alpha_composite(render(FRAMES[name], 4, (101, 122)), (10 + i * 121, 10))
    sheet.save("docs/mascot-preview.png")
    print("wrote", len(FRAMES) * 3 + 2, "images and docs/mascot-preview.png")


if __name__ == "__main__":
    main()
