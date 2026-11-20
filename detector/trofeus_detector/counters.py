"""Running totals: selos with a `counter` ("100 luas", "20 conchas") are counted by the detector itself.

Each time one of the selo's `events` (a phrase the game writes when the item is collected) shows up in a full-screen
reading, the count goes up by one, at most once per `gapSec` so a banner that stays on screen counts once. The total
lives on the server (SQLite), so it survives restarts; at the target the server unlocks the selo.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Callable

from .keywords import keyword_score


@dataclass
class _Run:
    selo_id: str
    events: list[str]
    gap: float
    last_seen: float = float("-inf")


@dataclass
class CounterWatcher:
    selos: list[dict[str, Any]]
    clock: Callable[[], float] = time.monotonic
    _runs: list[_Run] = field(default_factory=list)

    def __post_init__(self) -> None:
        for s in self.selos:
            c = s.get("counter")
            if c and c.get("events"):
                self._runs.append(_Run(s["id"], list(c["events"]), float(c.get("gapSec") or 6)))

    @property
    def count(self) -> int:
        return len(self._runs)

    def feed(self, text: str, unlocked: set[str]) -> list[str]:
        """Selo ids that earned +1 from this reading."""
        now = self.clock()
        out: list[str] = []
        for r in self._runs:
            if r.selo_id in unlocked:
                continue
            if any(keyword_score(e, text) > 0 for e in r.events):
                if now - r.last_seen > r.gap:
                    out.append(r.selo_id)
                r.last_seen = now  # still on screen: do not count it again
        return out
