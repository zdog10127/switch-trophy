"""Lists the texts a game really prints on screen, read from the user's own recording (all local).

Used to write keywords from what the game shows instead of from memory:

    pnpm textos:video <gravacao.mp4> [--every 1] [--search "cup"]

Each distinct line (normalised) becomes one entry with every time it showed up. Lines that come back within
`gap` seconds count as the same appearance. "letreiro" marks text tall enough to be a banner/result title,
which is what the keyword watcher trusts most (keywords.py).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable, Iterator

import numpy as np

from .keywords import BANNER_HEIGHT, KeywordWatcher
from .rules import OcrReader, normalize_text
from .screens import is_blank

MIN_CHARS = 3


@dataclass
class SeenText:
    text: str  # as read the first time
    key: str  # normalised
    times: list[float] = field(default_factory=list)  # start of each appearance (s)
    big: bool = False
    _last: float = float("-inf")

    @property
    def first(self) -> float:
        return self.times[0]


def read_video_texts(
    frames: Iterable[tuple[float, np.ndarray]], reader: OcrReader, every: float = 1.0, gap: float = 3.0
) -> list[SeenText]:
    """Reads one frame every `every` seconds; blank screens are skipped. Sorted by the first appearance."""
    watcher = KeywordWatcher([], lambda: reader)
    seen: dict[str, SeenText] = {}
    next_t = 0.0
    for t, frame in frames:
        if t < next_t or is_blank(frame):
            continue
        next_t = t + every
        reading = watcher.read(frame)
        for (_, _, _, h), text, _ in reading.lines:
            key = normalize_text(text)
            if sum(c.isalpha() for c in key) < MIN_CHARS:
                continue
            s = seen.setdefault(key, SeenText(text.strip(), key))
            if t - s._last > gap:
                s.times.append(round(t, 1))
            s._last = t
            s.big = s.big or h >= BANNER_HEIGHT * reading.height
    return sorted(seen.values(), key=lambda s: s.first)


def clock(t: float) -> str:
    m, s = divmod(int(t), 60)
    return f"{m // 60}:{m % 60:02d}:{s:02d}" if m >= 60 else f"{m}:{s:02d}"


def format_texts(items: list[SeenText], search: str = "") -> Iterator[str]:
    want = normalize_text(search)
    shown = [s for s in items if not want or want in s.key]
    for s in shown:
        when = ", ".join(clock(t) for t in s.times[:6]) + (" ..." if len(s.times) > 6 else "")
        tag = "letreiro" if s.big else "        "
        yield f"{clock(s.first):>7}  {len(s.times):>3}x  {tag}  {s.text}   [{when}]"
    yield f"\n{len(shown)} texto(s) diferentes" + (f' com "{search}"' if search else "") + "."
