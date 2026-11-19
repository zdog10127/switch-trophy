"""Pixel-art generator for Troféus Switch selos, crowns and emblems.

Original art only: it rasterises the project's own vector glyphs/emblems (scripts/pixel/vector-source.json,
extracted from design/medal.js) onto a pixel grid and shades them with the techniques of the
Games Dev pixel library (blood-moon-hunter/tools/lib.lua): light from the top-left, 4-tone ramps with
2x2 Bayer dithering, a light rim on top-left edges, a dark selective outline and an offset shadow.

Output: packages/ui/src/pixel-data.js — character maps only. Colours are applied at render time from
each game's theme (packages/ui/src/pixel.js), so one map serves every theme.

Run (from the repo root, with the detector venv which has numpy + OpenCV):
    detector/.venv/Scripts/python.exe -I scripts/pixel/gen_pixel.py
"""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = json.loads((ROOT / "scripts" / "pixel" / "vector-source.json").read_text("utf-8"))
OUT = ROOT / "packages" / "ui" / "src" / "pixel-data.js"

G = 40  # medal grid (cells); the vector medal is a 120-unit box, so 1 cell = 3 units
UNIT = 120 / G
SS = 8  # supersampling for rasterisation
GLYPH = 20  # glyph grid inside the medal
BAYER = np.array([[0, 2], [3, 1]], dtype=np.float32)

# ---------------------------------------------------------------- SVG path → polylines


def _tokens(d: str):
    for m in re.finditer(r"[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?", d):
        yield m.group(0)


def _arc(p0, rx, ry, phi, large, sweep, p1, n=16):
    (x1, y1), (x2, y2) = p0, p1
    if rx == 0 or ry == 0:
        return [p1]
    phi = math.radians(phi)
    cp, sp = math.cos(phi), math.sin(phi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cp * dx + sp * dy, -sp * dx + cp * dy
    rx, ry = abs(rx), abs(ry)
    lam = (x1p**2) / rx**2 + (y1p**2) / ry**2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx**2 * ry**2 - rx**2 * y1p**2 - ry**2 * x1p**2
    den = rx**2 * y1p**2 + ry**2 * x1p**2
    co = math.sqrt(max(0, num / den)) if den else 0
    if large == sweep:
        co = -co
    cxp, cyp = co * rx * y1p / ry, -co * ry * x1p / rx
    cx = cp * cxp - sp * cyp + (x1 + x2) / 2
    cy = sp * cxp + cp * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    pts = []
    for i in range(1, n + 1):
        t = t1 + dt * i / n
        x, y = rx * math.cos(t), ry * math.sin(t)
        pts.append((cp * x - sp * y + cx, sp * x + cp * y + cy))
    return pts


def parse_path(d: str):
    """Returns a list of (points, closed) subpaths."""
    toks = list(_tokens(d))
    i, cmd = 0, None
    cur = (0.0, 0.0)
    start = cur
    last_ctrl = None
    subs, pts = [], []

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    def bez(p0, c1, c2, p1, n=12):
        out = []
        for k in range(1, n + 1):
            t = k / n
            mt = 1 - t
            out.append(
                (
                    mt**3 * p0[0] + 3 * mt * mt * t * c1[0] + 3 * mt * t * t * c2[0] + t**3 * p1[0],
                    mt**3 * p0[1] + 3 * mt * mt * t * c1[1] + 3 * mt * t * t * c2[1] + t**3 * p1[1],
                )
            )
        return out

    while i < len(toks):
        t = toks[i]
        if re.match(r"[A-Za-z]", t):
            cmd = t
            i += 1
            if cmd in "Zz":
                if pts:
                    subs.append((pts, True))
                pts = []
                cur = start
                last_ctrl = None
                continue
        rel = cmd.islower()
        c = cmd.upper()
        ox, oy = (cur if rel else (0, 0))
        if c == "M":
            if pts:
                subs.append((pts, False))
            cur = (num() + ox, num() + oy)
            start = cur
            pts = [cur]
            cmd = "l" if rel else "L"
            last_ctrl = None
        elif c == "L":
            cur = (num() + ox, num() + oy)
            pts.append(cur)
            last_ctrl = None
        elif c == "H":
            cur = (num() + (cur[0] if rel else 0), cur[1])
            pts.append(cur)
            last_ctrl = None
        elif c == "V":
            cur = (cur[0], num() + (cur[1] if rel else 0))
            pts.append(cur)
            last_ctrl = None
        elif c == "C":
            c1 = (num() + ox, num() + oy)
            c2 = (num() + ox, num() + oy)
            p1 = (num() + ox, num() + oy)
            pts += bez(cur, c1, c2, p1)
            cur, last_ctrl = p1, c2
        elif c == "S":
            c1 = (2 * cur[0] - last_ctrl[0], 2 * cur[1] - last_ctrl[1]) if last_ctrl else cur
            c2 = (num() + ox, num() + oy)
            p1 = (num() + ox, num() + oy)
            pts += bez(cur, c1, c2, p1)
            cur, last_ctrl = p1, c2
        elif c == "Q":
            q = (num() + ox, num() + oy)
            p1 = (num() + ox, num() + oy)
            c1 = (cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1]))
            c2 = (p1[0] + 2 / 3 * (q[0] - p1[0]), p1[1] + 2 / 3 * (q[1] - p1[1]))
            pts += bez(cur, c1, c2, p1)
            cur, last_ctrl = p1, q
        elif c == "T":
            q = (2 * cur[0] - last_ctrl[0], 2 * cur[1] - last_ctrl[1]) if last_ctrl else cur
            p1 = (num() + ox, num() + oy)
            c1 = (cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1]))
            c2 = (p1[0] + 2 / 3 * (q[0] - p1[0]), p1[1] + 2 / 3 * (q[1] - p1[1]))
            pts += bez(cur, c1, c2, p1)
            cur, last_ctrl = p1, q
        elif c == "A":
            rx, ry, ph, la, sw = num(), num(), num(), num(), num()
            p1 = (num() + ox, num() + oy)
            pts += _arc(cur, rx, ry, ph, int(la), int(sw), p1)
            cur = p1
            last_ctrl = None
        else:
            raise ValueError(f"comando de path não suportado: {cmd}")
    if pts:
        subs.append((pts, False))
    return subs


# ---------------------------------------------------------------- rasterisation


def _xf(pts, scale, ox, oy):
    return np.array([[(x * scale + ox) * SS, (y * scale + oy) * SS] for x, y in pts], dtype=np.float64)


def raster_fill(d: str, grid: int, scale: float, ox=0.0, oy=0.0) -> np.ndarray:
    img = np.zeros((grid * SS, grid * SS), np.uint8)
    for pts, _closed in parse_path(d):
        if len(pts) >= 3:
            cv2.fillPoly(img, [np.round(_xf(pts, scale, ox, oy)).astype(np.int32)], 255, lineType=cv2.LINE_8)
    return cv2.resize(img, (grid, grid), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def raster_stroke(d: str, grid: int, scale: float, width: float, ox=0.0, oy=0.0) -> np.ndarray:
    img = np.zeros((grid * SS, grid * SS), np.uint8)
    w = max(1, int(round(width * scale * SS)))
    for pts, closed in parse_path(d):
        p = np.round(_xf(pts, scale, ox, oy)).astype(np.int32)
        if len(p) == 1:
            cv2.circle(img, tuple(p[0]), w // 2, 255, -1)
            continue
        cv2.polylines(img, [p], closed, 255, w, lineType=cv2.LINE_8)
        for q in p:
            cv2.circle(img, tuple(q), w // 2, 255, -1)
    return cv2.resize(img, (grid, grid), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def raster_circle(cx, cy, r, grid, scale, ox=0.0, oy=0.0):
    img = np.zeros((grid * SS, grid * SS), np.uint8)
    cv2.circle(img, (int((cx * scale + ox) * SS), int((cy * scale + oy) * SS)), int(r * scale * SS), 255, -1)
    return cv2.resize(img, (grid, grid), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def dilate(mask: np.ndarray, r: int) -> np.ndarray:
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    return cv2.dilate(mask.astype(np.uint8), k).astype(bool)


def neighbours(mask: np.ndarray, dx: int, dy: int) -> np.ndarray:
    """True where the cell at (x+dx, y+dy) is inside `mask` (outside the grid counts as False)."""
    out = np.zeros_like(mask)
    h, w = mask.shape
    ys = slice(max(0, -dy), h - max(0, dy))
    xs = slice(max(0, -dx), w - max(0, dx))
    yt = slice(max(0, dy), h - max(0, -dy))
    xt = slice(max(0, dx), w - max(0, -dx))
    out[ys, xs] = mask[yt, xt]
    return out


def light_levels(mask: np.ndarray, levels: int, bias: float = 0.0) -> np.ndarray:
    """Top-left light over the mask's bounding box, quantised to `levels` with 2x2 Bayer dithering."""
    ys, xs = np.nonzero(mask)
    out = np.zeros(mask.shape, np.int8)
    if len(xs) == 0:
        return out
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    span = max(1, (x1 - x0) + (y1 - y0))
    for y, x in zip(ys, xs):
        l = ((x - x0) + (y - y0)) / span  # 0 = top-left (light), 1 = bottom-right (dark)
        l = min(1, max(0, l * 0.9 + bias))
        f = l * (levels - 1)
        i = int(f)
        th = (BAYER[y % 2, x % 2] + 0.5) / 4
        if f - i > th:
            i += 1
        out[y, x] = min(levels - 1, i)
    return out


def sticker(body: np.ndarray, cut_r: int = 2):
    """Cut ring (theme 'cut' colour), dark outline and drop shadow around a shape."""
    cut = dilate(body, cut_r) & ~body
    whole = body | cut
    outline = dilate(whole, 1) & ~whole
    solid = whole | outline
    shadow = neighbours(solid, -1, -2) & ~solid
    return cut, outline, shadow


def to_rows(grid: np.ndarray) -> list[str]:
    return ["".join(row) for row in grid]


# ---------------------------------------------------------------- medal bodies


def shape_masks():
    rot = math.radians(-10)

    def poly(fn, n):
        pts = [fn(i / n * 2 * math.pi) for i in range(n)]
        return "M" + "L".join(f"{x:.2f} {y:.2f}" for x, y in pts) + "Z"

    def rara(t):
        ct, st = math.cos(t), math.sin(t)
        x = 45 * math.copysign(abs(ct) ** 0.5, ct)
        y = 45 * math.copysign(abs(st) ** 0.5, st)
        return (60 + x * math.cos(rot) - y * math.sin(rot), 60 + x * math.sin(rot) + y * math.cos(rot))

    def lend(t):
        r = 44 + 5.5 * math.cos(10 * t)
        return (60 + r * math.cos(t - math.pi / 2), 60 + r * math.sin(t - math.pi / 2))

    paths = {
        "comum": "M60 14a46 46 0 1 1 0 92a46 46 0 1 1 0-92Z",
        "rara": poly(rara, 96),
        "lendaria": poly(lend, 160),
        "coroa": "M14 34L25 60L37 26L48 56L60 18L72 56L83 26L95 60L106 34L100 80L98 98Q60 108 22 98L20 80Z",
    }
    return {k: raster_fill(d, G, 1 / UNIT) > 0.5 for k, d in paths.items()}


def medal_maps(body: np.ndarray):
    """'on' map (obtained) and 'off' map (locked sketch) for a medal body."""
    cut, outline, shadow = sticker(body, 2)
    lv = light_levels(body, 4)
    rim = body & ~neighbours(body, -1, -1)  # top-left edge
    edge = body & ~neighbours(body, 1, 1)  # bottom-right edge
    on = np.full(body.shape, ".", dtype="<U1")
    on[shadow] = "s"
    on[outline] = "k"
    on[cut] = "c"
    for i in range(4):
        on[body & (lv == i)] = str(i)
    on[edge] = "e"
    on[rim] = "r"
    # gloss: a small diagonal highlight in the top-left quarter (like the vector gloss)
    ys, xs = np.nonzero(body)
    cx, cy = xs.mean(), ys.mean()
    for y, x in zip(ys, xs):
        u, v = (x - cx) / max(1, xs.max() - cx), (y - cy) / max(1, ys.max() - cy)
        if -0.74 < u + v < -0.64 and u < -0.15 and v < -0.15:
            on[y, x] = "h"

    off = np.full(body.shape, ".", dtype="<U1")
    border = body & ~(neighbours(body, 1, 0) & neighbours(body, -1, 0) & neighbours(body, 0, 1) & neighbours(body, 0, -1))
    ys, xs = np.nonzero(border)
    for y, x in zip(ys, xs):
        if (x + y) % 3 != 0:
            off[y, x] = "d"
    return to_rows(on), to_rows(off)


# ---------------------------------------------------------------- glyphs


def glyph_map(name: str) -> list[str]:
    g = SRC["glyphs"][name]
    detail = SRC["details"].get(name, "")
    scale = GLYPH / 24
    stroke = raster_stroke(g["stroke"], GLYPH, scale, 1.15)
    fill = raster_fill(g["fill"], GLYPH, scale) if g.get("fill") else np.zeros((GLYPH, GLYPH), np.float32)
    det = raster_stroke(detail, GLYPH, scale, 0.9) if detail else np.zeros((GLYPH, GLYPH), np.float32)
    O = stroke > 0.5
    # drop isolated stroke pixels (8-neighbourhood)
    k = np.ones((3, 3), np.uint8)
    n = cv2.filter2D(O.astype(np.uint8), -1, k, borderType=cv2.BORDER_CONSTANT) - O.astype(np.uint8)
    O &= n > 0
    F = (fill > 0.5) & ~O
    D = (det > 0.45) & ~O & F
    out = np.full((GLYPH, GLYPH), ".", dtype="<U1")
    out[F] = "F"
    out[D] = "D"
    out[O] = "O"
    return to_rows(out)


# ---------------------------------------------------------------- emblems and crown

PART_CODES = {
    # fill: (levels, codes from light to dark)
    "gold": "ABCD",
    "velvet": "EF",
    "accent": "GH",
    "leaf": "IJ",
    "white": "KL",
    "dark": "MM",
    "band": "CD",
}


def emblem_cells(parts, lines=(), dots=(), scale=1.0, ox=0.0, oy=0.0, crown_badge=True):
    """parts: [(d or ('circle', cx, cy, r), fill)] in a source box mapped by scale/offset (120-unit space)."""
    cell = 1 / UNIT
    grid = np.full((G, G), ".", dtype="<U1")
    union = np.zeros((G, G), bool)
    for d, fill in parts:
        if isinstance(d, tuple):
            m = raster_circle(d[1], d[2], d[3], G, scale * cell, ox * cell, oy * cell) > 0.5
        else:
            m = raster_fill(d, G, scale * cell, ox * cell, oy * cell) > 0.5
        codes = PART_CODES[fill]
        lv = light_levels(m, len(codes), bias=0.12 if fill == "band" else 0.0)
        for i, ch in enumerate(codes):
            grid[m & (lv == i)] = ch
        union |= m
    for ln in lines:
        m = raster_stroke(ln["d"], G, scale * cell, 4.0, ox * cell, oy * cell) > 0.45
        grid[m & union] = "P" if ln.get("light") else "N"
    for dot in dots:
        m = raster_circle(dot["x"], dot["y"], max(dot["r"], 3.2), G, scale * cell, ox * cell, oy * cell) > 0.45
        grid[m & union] = "N"
    if crown_badge:
        crown_d = "M14 34L25 60L37 26L48 56L60 18L72 56L83 26L95 60L106 34L100 80L98 98Q60 108 22 98L20 80Z"
        m = raster_fill(crown_d, G, 0.29 * cell, 43 * cell, 1 * cell) > 0.4
        lv = light_levels(m, 4)
        for i, ch in enumerate("ABCD"):
            grid[m & (lv == i)] = ch
        union |= m
    # light rim on top-left edges of the whole object
    # thin parts (1 px) keep their colour: only shapes at least 2 px thick get the rim
    rim = union & ~neighbours(union, -1, -1) & neighbours(union, 1, 1) & neighbours(union, 2, 2) & np.isin(grid, list("ABCEGIK"))
    grid[rim] = "R"
    cut, outline, shadow = sticker(union, 2)
    grid[shadow] = "s"
    grid[outline] = "k"
    grid[cut] = "c"

    off = np.full((G, G), ".", dtype="<U1")
    border = union & ~(neighbours(union, 1, 0) & neighbours(union, -1, 0) & neighbours(union, 0, 1) & neighbours(union, 0, -1))
    ys, xs = np.nonzero(border)
    for y, x in zip(ys, xs):
        if (x + y) % 3 != 0:
            off[y, x] = "d"
    return to_rows(grid), to_rows(off)


def star_path(cx, cy, outer, inner):
    pts = []
    for i in range(10):
        r = inner if i % 2 else outer
        a = -math.pi / 2 + i * math.pi / 5
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return "M" + "L".join(f"{x:.2f} {y:.2f}" for x, y in pts) + "Z"


def emblem(name: str):
    e = SRC["emblems"][name]
    parts = [(p["d"], p["fill"]) for p in e["parts"]]
    if e.get("star"):
        st = e["star"]
        parts = [
            (star_path(st["cx"], st["cy"], st["outer"], st["inner"]), "gold"),
            (star_path(st["cx"], st["cy"], st["outer"] * 0.42, st["inner2"]), "accent"),
        ] + parts
    return emblem_cells(parts, e.get("lines", []), e.get("dots", []), scale=0.76, ox=22, oy=38)


def crown():
    parts = [
        ("M26 66 Q60 54 94 66 L95 60 L83 26 L72 56 L60 18 L48 56 L37 26 L25 60 Z", "velvet"),
        ("M14 34 L25 60 L37 26 L48 56 L60 18 L60 85 Q40 84 20 80 Z", "gold"),
        ("M60 18 L72 56 L83 26 L95 60 L106 34 L100 80 Q80 84 60 85 Z", "band"),
        ("M25 60 L37 26 L48 56 Z M48 56 L60 18 L72 56 Z M72 56 L83 26 L95 60 Z", "velvet"),
        ("M20 78 Q60 88 100 78 L98 98 Q60 108 22 98 Z", "band"),
    ] + [(("circle", x, y, 9), "gold") for x, y in ((14, 34), (37, 26), (60, 18), (83, 26), (106, 34))] + [
        (("circle", 40, 90, 4.6), "white"),
        (("circle", 60, 92, 5.4), "accent"),
        (("circle", 80, 90, 4.6), "white"),
    ]
    return emblem_cells(parts, scale=1.0, crown_badge=False)


# ---------------------------------------------------------------- main


def main() -> int:
    shapes = shape_masks()
    data = {
        "size": G,
        "glyphSize": GLYPH,
        "shapes": {k: dict(zip(("on", "off"), medal_maps(m))) for k, m in shapes.items()},
        "glyphs": {name: glyph_map(name) for name in SRC["glyphs"]},
        "emblems": {name: dict(zip(("on", "off"), emblem(name))) for name in SRC["emblems"]},
        "crown": dict(zip(("on", "off"), crown())),
    }
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    OUT.write_text(
        "// Generated by scripts/pixel/gen_pixel.py — original pixel art from the project's own vector art.\n"
        "// Do not edit by hand: change the generator (or the vector source) and run it again.\n"
        f"export const PIXEL = {body};\n",
        "utf-8",
    )
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB): "
          f"{len(data['glyphs'])} glyphs, {len(data['emblems'])} emblems")
    return 0


if __name__ == "__main__":
    sys.exit(main())
