#!/usr/bin/env python3
"""Bedroq's mascot: an original pixel-art girl, drawn on a 24x30 grid. Long black hair, a dashed white
headband, one eye bandaged and the other dark red, a buttoned black dress with a white hem.

Writes every image she is in (sprites, chat head, icons), the thought cloud, the menu icons and
docs/mascot-preview.png. Run from the repo root:  uv run --with pillow tools/mascot.py
Colours are Pebble's 64-colour palette (each channel 0, 85, 170 or 255), so nothing shifts on the watch.
"""
import os
from PIL import Image, ImageDraw

PAL = {
    ".": None,               # transparent
    "K": (0, 0, 0),          # hair, outlines, shoes
    "h": (85, 85, 85),       # strands of hair
    "S": (255, 255, 255),    # skin
    "s": (255, 170, 170),    # skin shade, blush
    "B": (170, 170, 170),    # bandage
    "b": (255, 255, 255),    # bandage, lit
    "E": (170, 0, 0),        # eye
    "e": (255, 85, 85),      # eye glint
    "M": (85, 0, 0),         # mouth
    "W": (255, 255, 255),    # headband, collar, hem, socks
    "C": (85, 85, 85),       # dress
    "g": (170, 170, 170),    # buttons
}
W, H = 24, 30

BASE = [
    "........KKKKKKKK........",
    "......KKKKhKKhKKKK......",
    ".....KKhKKKhhKKKhKK.....",
    "....KKhKKhKKKKhKKhKK....",
    "....KKKKhKKKKKKhKKKK....",
    "...KKKKKKKKKKKKKKKKKK...",
    "...KKhWWKWWKKWWKWWhKK...",
    "...KhKKKKKKKKKKKKKKhK...",
    "...KhKKhKKhKKhKKhKKhK...",
    "...KhKKKhKKhKKKhKKKhK...",
    "...KhKBBBBBBSKKKKSKhK...",
    "...KhKbbBbbbSKEEKSKhK...",
    "...KhKBBBBBBSKEeKSKhK...",
    "...KhKSbbBbBBSEESSKhK...",
    "...KhKSSSSSSSBBSSSKhK...",
    "...KhKsSSSSMMSSSSsKhK...",
    "...KhKKSSSSSSSSSSKKhK...",
    "...KKhKKKsSSSSsKKKhKK...",
    "...KKhKKKWWSSWWKKKhKK...",
    "...KKhKCCCWKKWCCCKhKK...",
    "...KKKKCCCgKKgCCCKKKK...",
    "...KhKSKCCCKKCCCKSKhK...",
    "....KKSKCCgKKgCCKSKK....",
    "....KKSKCCCKKCCCKSKK....",
    ".....KSKCKCCCCKCKSK.....",
    "......KKCKCCCCKCKK......",
    "......KWWWWWWWWWWK......",
    "........KSSKKSSK........",
    "........KWWKKWWK........",
    "........KKKKKKKK........",
]


def frame(edits=None, base=None):
    rows = [list(r) for r in (base or BASE)]
    for (y, x), c in (edits or {}).items():
        rows[y][x] = c
    return ["".join(r) for r in rows]


def row(y, x0, text):
    """Edits that write text at (y, x0); spaces leave what is there."""
    return {(y, x0 + i): c for i, c in enumerate(text) if c != " "}


def edits(*parts):
    out = {}
    for p in parts:
        out.update(p)
    return out


# Her eye sits at x 13-16, y 10-13.
def eye(*rows4):
    return edits(*(row(10 + i, 13, r) for i, r in enumerate(rows4)))


SHUT = eye("KSSK", "SSSS", "KKKK", "SSSS")
HAPPY = eye("SKKS", "KSSK", "SSSS", "ssSS")
OPEN_MOUTH = edits(row(15, 11, "MM"), row(16, 11, "MM"))
SMILE = edits(row(14, 10, "M"), row(14, 13, "M"), row(15, 11, "MM"))

# No right arm by her side (viewer's right), for poses that move it.
NO_RIGHT = edits(*(row(y, 17, "K") for y in range(21, 25)))
NO_LEFT = edits(*(row(y, 6, "K") for y in range(21, 25)))


def raised(side):
    """An arm up and out from behind her hair, hand open. side: 1 viewer's right, -1 left."""
    art = ["KK.KK", "KSKSK", "KSSSK", ".KSSK", "KSSK.", "KSK..", "KCK..", "KK..."]
    e = {}
    for i, r in enumerate(art):
        for k, c in enumerate(r):
            if c != ".":
                x = 19 + k if side > 0 else 4 - k
                e[(8 + i, x)] = c
    return e


FRAMES = {
    "idle": frame(),
    "blink": frame(SHUT),
    "talk": frame(OPEN_MOUTH),
    "wave": frame(edits(NO_RIGHT, SMILE, raised(1))),
    # A hand cupped by her ear, looking that way.
    "listen": frame(edits(NO_RIGHT, eye("KKKK", "KSEE", "KSeE", "SSEE"),
                          row(9, 19, "KKK"), row(10, 18, "KSSSK"), row(11, 18, "KSSSK"), row(12, 19, "KSSK"), row(13, 19, "KSK"),
                          row(14, 19, "KSK"), row(15, 19, "KCK"), row(16, 19, "KK"))),
    # Chin on her fist, looking up one way and then the other while the thought cloud fills.
    "think_a": frame(edits(NO_LEFT, eye("KEeK", "KEEK", "SSSS", "SSSS"), row(15, 11, "SSM"),
                           row(16, 7, "KSSK"), row(17, 7, "KSsK"), row(18, 7, "KSSK"), row(19, 7, "KSK"), row(20, 7, "KSK"))),
    "think_b": frame(edits(NO_LEFT, eye("eEKK", "EEKK", "SSSS", "SSSS"), row(15, 11, "SSM"),
                           row(16, 7, "KSSK"), row(17, 7, "KSsK"), row(18, 7, "KSSK"), row(19, 7, "KSK"), row(20, 7, "KSK"))),
    # Both arms up: it worked.
    "cheer": frame(edits(NO_LEFT, NO_RIGHT, HAPPY, SMILE, raised(1), raised(-1))),
    # It didn't.
    "sad": frame(edits(eye("SKKK", "SSSS", "KEEK", "SEES"), row(15, 11, "SS"), row(16, 10, "MMMM"), row(17, 10, "SSSS"))),
}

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



SMALL, BIG = (W * 3, H * 3), (W * 4, H * 4)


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
                col = (255, 255, 255) if  c in "SbWs" else (0, 0, 0)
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


def line_icons(out):
    """Plain white line icons for the lists, and the tick on a ringing reminder."""
    def icon(name, size, draw, bw=True):
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw(ImageDraw.Draw(img))
        img.save(f"{out}/{name}.png")
        if bw:
            img.save(f"{out}/{name}~bw.png")
    white = (255, 255, 255, 255)

    def tasks(d):
        for y in (4, 14):
            d.rectangle((3, y, 9, y + 6), outline=white)
            d.line((13, y + 3, 21, y + 3), fill=white)
        d.line((4, 7, 6, 9, 11, 3), fill=white, width=2)

    def brain(d):  # Reasoning: a bulb
        d.ellipse((6, 3, 18, 15), outline=white)
        d.line((9, 15, 9, 18, 15, 18, 15, 15), fill=white)
        d.line((10, 21, 14, 21), fill=white)
        d.line((10, 9, 12, 11, 14, 9), fill=white)

    def confirm(d):  # Confirm voice: a speech bubble with a tick
        d.rounded_rectangle((3, 4, 21, 16), 3, outline=white)
        d.line((7, 17, 7, 21, 11, 17), fill=white)
        d.line((8, 10, 11, 13, 16, 7), fill=white, width=2)

    icon("menu_tasks", 25, tasks)
    icon("menu_reasoning", 25, brain)
    icon("menu_confirm", 25, confirm)
    size = Image.open(f"{out}/icon_dismiss.png").size[0]
    icon("icon_done", size, lambda d: d.line((size // 6, size // 2, size * 5 // 12, size * 3 // 4, size * 5 // 6, size // 4), fill=white, width=3), bw=False)


def main():
    out = "resources/images"
    for name, rows in FRAMES.items():
        assert all(len(r) == W for r in rows) and len(rows) == H, name
        render(rows, 3, SMALL).save(f"{out}/sprite_{name}.png")
        render(rows, 4, BIG).save(f"{out}/sprite_{name}_big.png")
        render(rows, 3, SMALL, bw=True).save(f"{out}/sprite_{name}~bw.png")
    for n in (1, 2, 3):
        rows = cloud(n)
        render(rows, 2, (40, 32)).save(f"{out}/cloud_{n}.png")
        render(rows, 3, (60, 48)).save(f"{out}/cloud_{n}_big.png")
        render(rows, 2, (40, 32), bw=True).save(f"{out}/cloud_{n}~bw.png")
    head = [r[3:21] for r in FRAMES["idle"][3:18]]  # 18x15, her face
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
    line_icons(out)
    # Preview on the watch's red, at the big size.
    os.makedirs("docs", exist_ok=True)
    sheet = Image.new("RGBA", (len(FRAMES) * 121 + 70, 142), (255, 0, 0, 255))
    sheet.alpha_composite(render(cloud(3), 3, (60, 48)), (len(FRAMES) * 121, 10))
    for i, name in enumerate(FRAMES):
        sheet.alpha_composite(render(FRAMES[name], 4, BIG), (10 + i * 121, 10))
    sheet.save("docs/mascot-preview.png")

    print("wrote", len(FRAMES) * 3 + 2, "images and docs/mascot-preview.png")


if __name__ == "__main__":
    main()
