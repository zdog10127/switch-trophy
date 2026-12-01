"""`sequence` rules: two or more texts in order, within a time window ("viu A, depois B").

Example: a cup selo of a racing game. Step 1 is the cup name (it says which cup is being played), the last step is
the end-of-cup screen. The end screen alone does not say which cup it was, and the cup name alone also shows in the
menu, but together, in order, they do.

Runs on the full-screen readings that the keyword watcher already makes (no extra OCR). Each step is an `ocr` rule:
its `region` keeps only the lines whose centre is inside it, and it matches by `texts` (tolerant, at least
`confidence` similar; 1.0 means exact) or by `pattern` (regular expression over the normalised text).

`withinSec` is the longest wait between two steps; `gaps` (optional) sets it per step, e.g. a whole race between
"start" and "finish", but only a few seconds between "finish" and the position shown right after it.

Sequences that share a `group` compete: when the first step of one of them shows, the others of the group lose
their progress (the last cup seen in the menu is the one being played). A sequence fires once per cooldown; one that
was undone after firing is muted until the detector restarts, like the keyword watcher.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from .packs import prereqs_met
from .rules import TEXT_SIMILARITY, fuzzy_contains, normalize_text

log = logging.getLogger("trofeus.sequences")


@dataclass
class SeqHit:
    selo_id: str
    kind: str  # "unlock" or "candidate"
    confidence: float
    detail: str


@dataclass
class _Step:
    region: tuple[float, float, float, float]  # x, y, w, h in pack pixels
    texts: list[str]
    pattern: re.Pattern[str] | None
    similarity: float

    def match(self, lines: list[tuple[tuple[int, int, int, int], str, float]], scale: float) -> str | None:
        x, y, w, h = (v * scale for v in self.region)
        inside = [t for (lx, ly, lw, lh), t, _ in lines if x <= lx + lw / 2 <= x + w and y <= ly + lh / 2 <= y + h]
        if not inside:
            return None
        text = " | ".join(inside)
        if self.pattern is not None and self.pattern.search(normalize_text(text)):
            return text
        for t in self.texts:
            if fuzzy_contains(t, text) >= self.similarity:
                return t
        return None


@dataclass
class _Run:
    selo: dict[str, Any]
    steps: list[_Step]
    within: float
    gaps: list[float]  # max seconds before each step after the first (falls back to `within`)
    group: str | None
    cooldown: float
    confirm: bool
    progress: int = 0
    at: float = float("-inf")  # when the current progress was last confirmed
    seen: list[str] = field(default_factory=list)
    last_fire: float = float("-inf")

    @property
    def id(self) -> str:
        return self.selo["id"]


def build_step(rule: dict[str, Any]) -> _Step:
    if rule.get("type") != "ocr":
        raise ValueError(f'passo "{rule.get("type")}" não suportado numa sequência (use regras ocr)')
    if not rule.get("texts") and not rule.get("pattern"):
        raise ValueError("passo ocr precisa de texts ou pattern")
    return _Step(
        tuple(float(v) for v in rule["region"]),  # type: ignore[arg-type]
        list(rule.get("texts") or []),
        re.compile(rule["pattern"]) if rule.get("pattern") else None,
        max(TEXT_SIMILARITY, float(rule.get("confidence", 0.8))),
    )


@dataclass
class SequenceWatcher:
    selos: list[dict[str, Any]]
    pack_res: tuple[int, int]
    clock: Callable[[], float] = time.monotonic
    runs: list[_Run] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    fired: set[str] = field(default_factory=set)
    muted: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        for s in self.selos:
            r = s["rule"]
            if r.get("type") != "sequence":
                continue
            try:
                steps = [build_step(st) for st in r.get("steps") or []]
                if len(steps) < 2:
                    raise ValueError("sequência precisa de 2 passos ou mais")
            except (ValueError, re.error) as e:
                self.problems.append(f'{s["id"]}: {e}')
                continue
            within = float(r["withinSec"])
            gaps = [float(g) for g in (r.get("gaps") or [])][: len(steps) - 1]
            gaps += [within] * (len(steps) - 1 - len(gaps))
            self.runs.append(
                _Run(s, steps, within, gaps, r.get("group"), float(r.get("cooldownSec", 30)), bool(r.get("confirm")))
            )

    @property
    def count(self) -> int:
        return len(self.runs)

    def feed(self, lines: list[tuple[tuple[int, int, int, int], str, float]], height: int, unlocked: set[str]) -> list[SeqHit]:
        """One full-screen reading (lines with boxes, at `height` pixels tall). Returns the sequences that completed."""
        now = self.clock()
        for sid in list(self.fired):  # fired and locked again: the streamer undid it
            if sid not in unlocked:
                self.muted.add(sid)
                self.fired.discard(sid)
                log.info("selo %s foi desfeito depois da sequência: não disparo mais nesta sessão", sid)
        scale = height / self.pack_res[1]
        conf = min((c for _, _, c in lines), default=0.0)
        out: list[SeqHit] = []
        started: list[_Run] = []
        for r in self.runs:
            if r.id in unlocked or r.id in self.muted or not prereqs_met(r.selo, unlocked):
                r.progress = 0
                continue
            if r.progress and now - r.at > r.gaps[r.progress - 1]:
                r.progress, r.seen = 0, []
            if r.progress and (m := r.steps[r.progress].match(lines, scale)) is not None:
                r.progress += 1
                r.at = now
                r.seen.append(m)
                if r.progress == len(r.steps):
                    seen, r.progress, r.seen = r.seen, 0, []
                    if now - r.last_fire >= r.cooldown:
                        r.last_fire = now
                        out.append(SeqHit(r.id, "candidate" if r.confirm else "unlock", round(max(conf, 0.5), 4),
                                          "sequência: " + " → ".join(f'"{t}"' for t in seen)))  # fmt: skip
                continue
            # (re)start only before the second step: seeing the first step again refreshes its window, but must not
            # undo progress already made (the cup name shows at every track intro, between the wins of a perfect cup)
            if r.progress <= 1 and (m := r.steps[0].match(lines, scale)) is not None:
                r.progress, r.at, r.seen = 1, now, [m]
                started.append(r)
        for r in started:  # the newest first step wins inside its group
            if r.group:
                for other in self.runs:
                    if other is not r and other.group == r.group and other not in started:
                        other.progress, other.seen = 0, []
        return out

    def confirm(self, selo_id: str) -> None:
        """Called once the server took the unlock, so an undo later can mute the selo."""
        self.fired.add(selo_id)
