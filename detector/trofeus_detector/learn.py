"""Learning by marking: when a selo is unlocked by hand, find the text that appeared on screen just before
and turn it into a text rule (region + phrase). No image of the game is stored in the rule, so it can be
shared with other people in pack.json.
"""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass
from typing import Callable

import cv2
import numpy as np

from .rules import OcrLine, normalize_text

# Frames are kept small and compressed: ~13 s at 3 fps fits in a few MB.
BUFFER_SIZE = (960, 540)
BUFFER_SECONDS = 13.0
# Text must show up within this many seconds before the manual unlock…
RECENT_S = 9.0
# …and must not be on screen in frames older than this (otherwise it is HUD, not the event).
BASELINE_BEFORE_S = 9.0
MAX_FRAMES_TO_READ = 14
PAD = 30  # pack pixels of margin around the found text


class FrameBuffer:
    """Recent frames from the capture card, timestamped with wall-clock time."""

    def __init__(self, seconds: float = BUFFER_SECONDS, clock: Callable[[], float] = time.time):
        self.seconds = seconds
        self.clock = clock
        self._frames: deque[tuple[float, bytes]] = deque()

    def add(self, frame: np.ndarray) -> None:
        small = cv2.resize(frame, BUFFER_SIZE, interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok:
            return
        now = self.clock()
        self._frames.append((now, buf.tobytes()))
        while self._frames and now - self._frames[0][0] > self.seconds:
            self._frames.popleft()

    def snapshot(self) -> list[tuple[float, np.ndarray]]:
        out = []
        for t, data in list(self._frames):
            img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            if img is not None:
                out.append((t, img))
        return out

    def __len__(self) -> int:
        return len(self._frames)


@dataclass
class TextProposal:
    text: str
    region: list[int]  # [x, y, w, h] in pack pixels
    seen: int
    score: float


def _useful(norm: str) -> bool:
    letters = sum(c.isalpha() for c in norm)
    return len(norm) >= 4 and letters >= 3 and letters >= len(norm.replace(" ", "")) * 0.5


def propose_text_rule(
    frames: list[tuple[float, np.ndarray]],
    unlocked_at: float,
    read_lines: Callable[[np.ndarray], list[OcrLine]],
    pack_res: tuple[int, int],
) -> TextProposal | None:
    """Picks the phrase that appeared shortly before `unlocked_at` and was absent earlier in the window."""
    window = [(t, f) for t, f in frames if unlocked_at - BUFFER_SECONDS - 1 <= t <= unlocked_at + 1.5]
    if not window:
        return None
    recent = [(t, f) for t, f in window if t >= unlocked_at - RECENT_S]
    baseline = [(t, f) for t, f in window if t < unlocked_at - BASELINE_BEFORE_S]
    # Read at most MAX_FRAMES_TO_READ recent frames (evenly spread) and up to 3 baseline frames.
    step = max(1, len(recent) // MAX_FRAMES_TO_READ)
    recent = recent[::step][-MAX_FRAMES_TO_READ:]
    baseline = baseline[:3]

    h, w = window[0][1].shape[:2]
    sx, sy = pack_res[0] / w, pack_res[1] / h

    seen: dict[str, dict] = {}
    for _t, frame in recent:
        found_here = set()
        for (x, y, bw, bh), text, conf in read_lines(frame):
            norm = normalize_text(text)
            if not _useful(norm) or norm in found_here:
                continue
            found_here.add(norm)
            e = seen.setdefault(norm, {"count": 0, "texts": {}, "box": [x, y, x + bw, y + bh], "conf": 0.0})
            e["count"] += 1
            e["texts"][text.strip()] = e["texts"].get(text.strip(), 0) + 1
            e["conf"] = max(e["conf"], conf)
            b = e["box"]
            e["box"] = [min(b[0], x), min(b[1], y), max(b[2], x + bw), max(b[3], y + bh)]

    before = set()
    for _t, frame in baseline:
        for _box, text, _conf in read_lines(frame):
            before.add(normalize_text(text))

    best: TextProposal | None = None
    min_seen = 2 if len(recent) >= 3 else 1
    for norm, e in seen.items():
        if e["count"] < min_seen or norm in before:
            continue
        score = e["count"] / max(1, len(recent)) + min(len(norm), 30) / 60 + e["conf"] * 0.2
        if best is None or score > best.score:
            x0, y0, x1, y1 = e["box"]
            px0 = max(0, int(x0 * sx) - PAD)
            py0 = max(0, int(y0 * sy) - PAD)
            px1 = min(pack_res[0], int(x1 * sx) + PAD)
            py1 = min(pack_res[1], int(y1 * sy) + PAD)
            display = max(e["texts"].items(), key=lambda kv: kv[1])[0]
            best = TextProposal(display, [px0, py0, px1 - px0, py1 - py0], e["count"], round(score, 3))
    return best
