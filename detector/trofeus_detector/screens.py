"""Cheap screen-state detectors, no AI (ideas from Pokémon Automation and the speedrun auto-splitters).

They do not say WHICH selo happened; they say when reading the screen is worth it:
- a blank screen (black or white: loading, fade) is skipped by the OCR and the AI;
- a text band that just appeared (a banner in the middle, a dialog box at the bottom) asks for a reading now.
All on a 320x180 grayscale copy: a few milliseconds per frame.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

SMALL = (320, 180)
BLANK_STD = 7.0  # almost no variation on the whole screen
BLANK_DARK, BLANK_LIGHT = 22.0, 233.0
ROW_EDGES = 0.06  # share of a row's pixels that are edges for the row to count as "text-like"
MIN_BAND_ROWS = 4  # 4 rows of 180 = a text line of at least ~2% of the height


@dataclass(frozen=True)
class ScreenState:
    blank: bool
    band: str | None  # "banner" (middle of the screen), "dialog" (lower part) or None

    @property
    def readable(self) -> bool:
        return not self.blank


def _gray(frame: np.ndarray) -> np.ndarray:
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
    return cv2.resize(g, SMALL, interpolation=cv2.INTER_AREA)


def is_blank(frame: np.ndarray) -> bool:
    """Black or white screen: loading, a fade, the console asleep."""
    g = _gray(frame)
    mean, std = float(g.mean()), float(g.std())
    return std < BLANK_STD and (mean < BLANK_DARK or mean > BLANK_LIGHT)


def text_band(frame: np.ndarray) -> str | None:
    """Where a block of text-like edges sits: "banner" in the middle third, "dialog" in the lower part."""
    g = _gray(frame)
    edges = cv2.Canny(g, 80, 160)
    rows = (edges > 0).mean(axis=1)  # share of edge pixels per row
    hot = rows >= ROW_EDGES
    best: tuple[int, int] | None = None
    start = None
    for y, on in enumerate([*hot, False]):
        if on and start is None:
            start = y
        elif not on and start is not None:
            if y - start >= MIN_BAND_ROWS and (best is None or y - start > best[1] - best[0]):
                best = (start, y)
            start = None
    if best is None:
        return None
    # a band that fills most of the screen is busy scenery, not text
    if best[1] - best[0] > SMALL[1] * 0.45:
        return None
    middle = (best[0] + best[1]) / 2 / SMALL[1]
    if 0.28 <= middle <= 0.68:
        return "banner"
    if middle > 0.68:
        return "dialog"
    return None


def analyze(frame: np.ndarray) -> ScreenState:
    blank = is_blank(frame)
    return ScreenState(blank, None if blank else text_band(frame))
