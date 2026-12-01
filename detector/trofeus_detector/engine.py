"""Decision engine: stableFrames, cooldownSec, confirm and the unlock-vs-candidate split (docs/DETECCAO.md)."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from .packs import Pack, prereqs_met
from .rules import Evaluator, OcrCache, OcrReader, build_evaluator

log = logging.getLogger("trofeus.engine")


@dataclass
class Decision:
    selo_id: str
    kind: str  # "unlock" | "candidate"
    confidence: float
    detail: str = ""
    via: str = "rule"  # "rule" | "keywords" | "ai" | "sequence"


@dataclass
class _SeloRun:
    evaluator: Evaluator
    stable: int
    cooldown: float
    confirm: bool
    streak: list[float] = field(default_factory=list)
    last_fire: float = float("-inf")


class Engine:
    def __init__(
        self,
        pack: Pack,
        ocr: OcrReader | None = None,
        clock: Callable[[], float] = time.monotonic,
        evaluators: dict[str, Evaluator] | None = None,
    ):
        self.pack = pack
        self.clock = clock
        self.problems: list[str] = []
        self.runs: dict[str, _SeloRun] = {}
        self.ocr_cache = OcrCache()
        self._selos = {s["id"]: s for s in pack.selos}
        for s in pack.selos:
            rule = s["rule"]
            try:
                ev = evaluators[s["id"]] if evaluators and s["id"] in evaluators else build_evaluator(
                    rule, pack.dir, pack.resolution, ocr, self.ocr_cache
                )
            except Exception as e:  # noqa: BLE001 - one broken rule must not stop the others
                self.problems.append(f'{s["id"]}: {e}')
                continue
            if ev is None:
                continue
            self.runs[s["id"]] = _SeloRun(ev, int(rule["stableFrames"]), float(rule["cooldownSec"]), bool(rule["confirm"]))

    @property
    def automatic(self) -> int:
        return len(self.runs)

    def step(self, frame: np.ndarray, unlocked: set[str]) -> list[Decision]:
        """Evaluates one frame. A selo already unlocked is never evaluated again."""
        now = self.clock()
        out: list[Decision] = []
        for selo_id, run in self.runs.items():
            if selo_id in unlocked or not prereqs_met(self._selos[selo_id], unlocked):
                run.streak.clear()  # unlocked, or the story has not got there yet
                continue
            try:
                ev = run.evaluator.evaluate(frame)
            except Exception as e:  # noqa: BLE001
                log.warning("regra %s falhou: %s", selo_id, e)
                run.streak.clear()
                continue
            if ev.score <= 0:
                run.streak.clear()
                continue
            run.streak.append(ev.score)
            del run.streak[: -run.stable]  # only the last stableFrames scores matter
            if len(run.streak) < run.stable:
                continue
            if now - run.last_fire < run.cooldown:
                continue
            conf = min(run.streak[-run.stable :])
            run.streak.clear()
            run.last_fire = now
            strong = conf >= run.evaluator.strong_at
            kind = "unlock" if strong and not run.confirm else "candidate"
            out.append(Decision(selo_id, kind, round(conf, 4), ev.detail))
        return out
