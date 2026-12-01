"""Full-screen keywords: finds selos by the words the game prints anywhere on screen, without a crop.

Every `interval` seconds the whole frame (at most 720p) goes through the local OCR, in a thread of its own.
For each selo still locked that has `keywords`, at least `minKeywordsMatch` different keywords must be on
screen, and one of these must hold, so a boss named in a dialogue before the fight does not count:

- a completion term is on the same frame ("defeated", "derrotado", "obtained", "100%", ...); or
- the keyword shows on a transition/result screen (big banner text, or a nearly empty screen) in 2
  readings in a row.

A selo fires once per cooldown. One that was undone after firing is muted until the detector restarts.
"""

from __future__ import annotations

import logging
import re
import threading
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

import cv2
import numpy as np

from .rules import OcrLine, OcrReader, normalize_text
from .screens import analyze

log = logging.getLogger("trofeus.keywords")

DEFAULT_INTERVAL_S = 1.5
MAX_HEIGHT = 720  # downscale before OCR to keep the CPU low
COOLDOWN_S = 60.0
STABLE = 2  # readings in a row for the transition-screen path
KEYWORD_SIMILARITY = 0.86  # multi-word keywords tolerate OCR errors
EXACT_UP_TO = 6  # single words this short (normalised) must match exactly, as a whole word
BANNER_HEIGHT = 0.045  # a text line this tall (share of the frame height) is a banner/result title
FEW_LINES = 3  # a screen with this few lines of text is a transition screen
MIN_LINE_CONF = 0.5

DEFAULT_COMPLETION_TERMS = (
    "defeated", "derrotado", "derrotada", "cleared", "concluido", "concluida", "complete", "completed",
    "obtained", "obtido", "obtida", "you got", "voce obteve", "100%", "new record", "novo recorde",
    "victory", "vitoria", "unlocked", "desbloqueado", "acquired", "adquirido",
)  # fmt: skip


def _fold(text: str) -> str:
    """Lower-case and no accents, punctuation kept (for terms like "100%")."""
    t = unicodedata.normalize("NFD", text)
    return "".join(c for c in t if unicodedata.category(c) != "Mn").lower()


def keyword_score(keyword: str, text: str) -> float:
    """How well `keyword` shows in `text` (0..1). Short single words need an exact whole-word hit."""
    from difflib import SequenceMatcher

    k, t = normalize_text(keyword), normalize_text(text)
    if not k or not t:
        return 0.0
    if re.search(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", t):
        return 1.0
    if " " not in k and len(k) <= EXACT_UP_TO:
        return 0.0
    words, n = t.split(), len(k.split())
    best = 0.0
    for size in {max(1, n - 1), n, n + 1}:
        for i in range(0, max(1, len(words) - size + 1)):
            best = max(best, SequenceMatcher(None, k, " ".join(words[i : i + size])).ratio())
    return best if best >= KEYWORD_SIMILARITY else 0.0


def has_term(terms: Iterable[str], text: str) -> str | None:
    """The first completion term present in `text`, or None."""
    folded, norm = _fold(text), normalize_text(text)
    for term in terms:
        if re.search(r"[^a-z0-9 ]", _fold(term)):  # "100%": compare with punctuation kept
            if _fold(term).replace(" ", "") in folded.replace(" ", ""):
                return term
            continue
        n = normalize_text(term)
        if n and re.search(rf"(?<![a-z0-9]){re.escape(n)}(?![a-z0-9])", norm):
            return term
    return None


@dataclass
class KeywordHit:
    selo_id: str
    confidence: float
    detail: str


@dataclass
class Reading:
    """One full-screen OCR pass."""

    lines: list[OcrLine]
    height: int

    @property
    def text(self) -> str:
        return " | ".join(t for _, t, _ in self.lines)


@dataclass
class _Selo:
    id: str
    keywords: list[str]
    need: int
    requires: tuple[str, ...] = ()
    streak: int = 0
    last_fire: float = float("-inf")


@dataclass
class KeywordWatcher:
    """Feed it frames with `observe`; it returns the selos whose keywords were confirmed on screen."""

    selos: list[dict[str, Any]]
    ocr_factory: Callable[[], OcrReader | None]
    terms: tuple[str, ...] = DEFAULT_COMPLETION_TERMS
    interval: float = DEFAULT_INTERVAL_S
    clock: Callable[[], float] = time.monotonic
    inline: bool = False
    cooldown: float = COOLDOWN_S
    always_read: bool = False  # keep reading the screen even with no keywords (counters and the AI use the text)
    on_reading: Callable[[Reading], None] | None = None  # called with every finished reading
    _runs: list[_Selo] = field(default_factory=list)
    _next: float = 0.0
    _ocr: OcrReader | None = None
    _ocr_tried: bool = False
    _thread: threading.Thread | None = None
    _pending: Reading | None = None
    _band: str | None = None
    fired: set[str] = field(default_factory=set)
    muted: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        for s in self.selos:
            kws = [k for k in s.get("keywords") or [] if normalize_text(k) or "%" in k]
            if kws:
                need = max(1, min(int(s.get("minKeywordsMatch", 1) or 1), len(kws)))
                req = () if s.get("counter") else tuple(s.get("requires") or ())
                self._runs.append(_Selo(s["id"], kws, need, req))
        self.terms = tuple(t for t in self.terms if t.strip())

    @property
    def count(self) -> int:
        return len(self._runs)

    # ---- OCR ----
    def _reader(self) -> OcrReader | None:
        if not self._ocr_tried:
            self._ocr_tried = True
            try:
                self._ocr = self.ocr_factory()
            except Exception as e:  # noqa: BLE001
                log.warning("OCR indisponível para as palavras-chave: %s", e)
        return self._ocr

    def read(self, frame: np.ndarray) -> Reading:
        """Downscales to at most 720p and reads every text line with its box."""
        h = frame.shape[0]
        if h > MAX_HEIGHT:
            s = MAX_HEIGHT / h
            frame = cv2.resize(frame, (round(frame.shape[1] * s), MAX_HEIGHT), interpolation=cv2.INTER_AREA)
        ocr = self._reader()
        if ocr is None or not hasattr(ocr, "read_lines"):
            return Reading([], frame.shape[0])
        lines = [ln for ln in ocr.read_lines(frame) if ln[2] >= MIN_LINE_CONF]  # type: ignore[attr-defined]
        return Reading(lines, frame.shape[0])

    def _read_async(self, frame: np.ndarray) -> None:
        try:
            self._pending = self.read(frame)
        except Exception as e:  # noqa: BLE001
            log.warning("leitura da tela inteira falhou: %s", e)

    # ---- decision ----
    def judge(
        self, reading: Reading, locked: Callable[[str], bool], unlocked: set[str] | None = None
    ) -> list[KeywordHit]:
        """Applies the debounce to one reading (public so tests can drive it without OCR)."""
        now = self.clock()
        out: list[KeywordHit] = []
        if not reading.lines:
            for r in self._runs:
                r.streak = 0
            return out
        full = reading.text
        term = has_term(self.terms, full)
        few = len(reading.lines) <= FEW_LINES
        big = [t for (_, _, _, bh), t, _ in reading.lines if bh >= BANNER_HEIGHT * reading.height]
        conf = min(c for _, _, c in reading.lines)
        for r in self._runs:
            if not locked(r.id) or r.id in self.muted or (unlocked is not None and not all(q in unlocked for q in r.requires)):
                r.streak = 0
                continue
            scores = {k: keyword_score(k, full) for k in r.keywords}
            matched = [k for k, s in scores.items() if s > 0]
            if len(matched) < r.need:
                r.streak = 0
                continue
            on_banner = any(keyword_score(k, t) > 0 for k in matched for t in big)
            transition = few or on_banner
            r.streak = r.streak + 1 if transition else 0
            if term is None and r.streak < STABLE:
                continue
            if now - r.last_fire < self.cooldown:
                continue
            r.last_fire = now
            r.streak = 0
            sim = min(scores[k] for k in matched)
            why = f'termo "{term}"' if term else ("letreiro" if on_banner else "tela de transição") + f" {STABLE}×"
            out.append(KeywordHit(r.id, round(max(0.0, min(1.0, conf * sim)), 4), f"palavras {matched[: r.need]} + {why}"))
        return out

    def observe(self, frame: np.ndarray, unlocked: set[str]) -> list[KeywordHit]:
        """Starts a reading when it is time and judges the last finished one."""
        # a selo that fired and is locked again was undone: do not fire it again this run
        for sid in list(self.fired):
            if sid not in unlocked:
                self.muted.add(sid)
                self.fired.discard(sid)
                log.info("selo %s foi desfeito depois das palavras-chave: não disparo mais nesta sessão", sid)
        hits: list[KeywordHit] = []
        if self._pending is not None:
            reading, self._pending = self._pending, None
            hits = self.judge(reading, lambda sid: sid not in unlocked, unlocked)
            if self.on_reading is not None:
                self.on_reading(reading)
        now = self.clock()
        busy = self._thread is not None and self._thread.is_alive()
        state = analyze(frame)  # screens.py: skip blank screens, read at once when a text band appears
        if state.blank:
            return hits
        if state.band and state.band != self._band:
            self._next = now
        self._band = state.band
        if (self._runs or self.always_read) and now >= self._next and not busy:
            self._next = now + self.interval
            if self.inline:
                self._read_async(frame)
            else:
                self._thread = threading.Thread(target=self._read_async, args=(frame.copy(),), daemon=True)
                self._thread.start()
        return hits

    def confirm(self, selo_id: str) -> None:
        """Called once the server took the unlock, so an undo later can mute the selo."""
        self.fired.add(selo_id)
