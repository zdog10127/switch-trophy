"""Which game is running? Recognises the Switch HOME menu / title screen and the game's own menu.

Two signals, both declared in the pack's `identify` field (the engine still knows no game):
- texts: names written on screen (the HOME menu writes the highlighted game's name; title screens often do too),
  read with the local OCR every few seconds;
- marks: crops of the game's own menu taught in the calibrator (ref on this PC, fingerprint when shared).

A game counts as identified after it is seen in two checks in a row, and only when no other pack matches as well.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import numpy as np

from .packs import _schema, with_defaults
from .rules import Evaluator, OcrReader, build_evaluator, fuzzy_contains, normalize_text

log = logging.getLogger("trofeus.identify")

MARKS_EVERY_S = 1.0  # image marks are cheap
TEXT_EVERY_S = 3.0  # full-frame OCR is not
RELOAD_EVERY_S = 10.0
TEXT_MATCH = 0.86  # similarity of a name to what was read
MIN_TEXT = 6  # shorter names (normalised) are too easy to read by chance
STABLE = 2  # consecutive checks that must agree

# Unknown games (docs/DETECCAO.md, "Pack automático"): a title-like line on a screen with little text
# (the HOME menu writes the highlighted game's name; title screens often show it big) that no pack knows.
UNKNOWN_STABLE = 3  # text checks in a row with the same line (~9 s)
UNKNOWN_MAX_LINES = 8
UNKNOWN_MIN_HEIGHT = 0.02  # share of the frame height
UNKNOWN_MIN_LETTERS = 8
# Words of the Switch's own screens and of menus that are never a game name.
UI_WORDS = {
    "press", "start", "continue", "continuar", "options", "opcoes", "settings", "configuracoes", "loading",
    "carregando", "news", "noticias", "eshop", "album", "controllers", "controles", "sleep", "suspender",
    "user", "usuario", "save", "salvar", "new game", "novo jogo", "load", "quit", "sair", "back", "voltar",
    "menu", "pause", "pausa", "nintendo switch online", "system settings", "configuracoes do console",
}  # fmt: skip


@dataclass
class Identified:
    game_id: str
    title: str
    how: str  # "texto" | "imagem"
    score: float
    detail: str = ""


@dataclass
class _Game:
    id: str
    title: str
    texts: list[str]
    marks: list[Evaluator] = field(default_factory=list)


def _texts(data: dict[str, Any]) -> list[str]:
    raw = (data.get("identify") or {}).get("texts") or [data["title"]]
    return [t for t in raw if len(normalize_text(t)) >= MIN_TEXT]


def load_games(packs_dir: Path) -> tuple[list[_Game], list[str]]:
    """Every pack with its identification signals. Broken marks are reported, not fatal."""
    import jsonschema

    schema = _schema(packs_dir)
    games: list[_Game] = []
    problems: list[str] = []
    for f in sorted(packs_dir.glob("*/pack.json")):
        try:
            data = json.loads(f.read_text("utf-8"))
            if schema is not None:
                jsonschema.validate(data, schema)
        except (OSError, ValueError, jsonschema.ValidationError) as e:
            problems.append(f"{f.parent.name}: {getattr(e, 'message', e)}")
            continue
        res = (int(data["resolution"][0]), int(data["resolution"][1]))
        g = _Game(data["id"], data["title"], _texts(data))
        for i, m in enumerate((data.get("identify") or {}).get("marks") or []):
            rule = with_defaults({"type": "template", **{k: m[k] for k in ("ref", "region", "fingerprint") if k in m}})
            try:
                ev = build_evaluator(rule, f.parent, res, None)
            except Exception as e:  # noqa: BLE001
                problems.append(f"{data['id']} marca {i + 1}: {e}")
                continue
            if ev is not None:
                g.marks.append(ev)
        games.append(g)
    return games, problems


def title_candidate(lines: list, frame_height: int) -> str | None:
    """The line most likely to be a game's name on a menu/title screen, or None."""
    if not lines or len(lines) > UNKNOWN_MAX_LINES:
        return None
    best: tuple[int, str] | None = None
    for (_, _, _, h), text, conf in lines:
        n = normalize_text(text)
        letters = sum(c.isalpha() for c in n)
        if conf < 0.8 or h < UNKNOWN_MIN_HEIGHT * frame_height or letters < UNKNOWN_MIN_LETTERS:
            continue
        if len(n.split()) < 2 or letters < 0.7 * len(n.replace(" ", "")):
            continue  # one word, or mostly digits (clock, battery, counters)
        if n in UI_WORDS or any(w in UI_WORDS for w in (n.split()[0], n)):
            continue
        if best is None or h > best[0]:
            best = (h, text.strip())
    return best[1] if best else None


def best_text_match(games: list[_Game], read: str) -> tuple[_Game, float, str] | None:
    """The game whose name is on screen. Longer (more specific) names win; a tie means "not sure"."""
    if len(normalize_text(read)) < MIN_TEXT:
        return None
    hits: list[tuple[float, int, _Game, str]] = []
    for g in games:
        best: tuple[float, int, str] | None = None
        for t in g.texts:
            sim = fuzzy_contains(t, read)
            if sim >= TEXT_MATCH:
                cand = (round(sim, 3), len(normalize_text(t)), t)
                if best is None or cand[:2] > best[:2]:
                    best = cand
        if best is not None:
            hits.append((best[0], best[1], g, best[2]))
    if not hits:
        return None
    hits.sort(key=lambda h: (h[0], h[1]), reverse=True)
    top = hits[0]
    if len(hits) > 1 and (hits[1][0], hits[1][1]) == (top[0], top[1]):
        return None
    return top[2], top[0], top[3]


class GameIdentifier:
    """Feed it frames with `observe`; it answers when a game is identified (at most once per change)."""

    def __init__(
        self,
        packs_dir: Path,
        ocr_factory: Callable[[], OcrReader | None] = lambda: None,
        clock: Callable[[], float] = time.monotonic,
        inline: bool = False,
    ):
        self.packs_dir = packs_dir
        self.ocr_factory = ocr_factory
        self.clock = clock
        self.inline = inline
        self.games: list[_Game] = []
        self._mtimes: dict[Path, float] = {}
        self._next = {"marks": 0.0, "text": 0.0, "reload": 0.0}
        self._ocr: OcrReader | None = None
        self._ocr_tried = False
        self._reader: threading.Thread | None = None
        self._text_result: tuple[_Game, float, str] | None = None
        self._text_pending = False
        self._streak: tuple[str, str, int] | None = None  # (game id, how, count)
        self.last: str | None = None  # game reported for the current sighting
        self._absent = 0  # text checks in a row with nothing recognised
        self._unknown: tuple[str, int] | None = None  # (normalised line, checks in a row)
        self._unknown_text: str | None = None
        self._unknown_pending = False
        self.reported_unknown: set[str] = set()
        self._load()

    # ---- packs ----
    def _snapshot(self) -> dict[Path, float]:
        out = {}
        for f in self.packs_dir.glob("*/pack.json"):
            try:
                out[f] = f.stat().st_mtime
            except OSError:
                continue
        return out

    def _load(self) -> None:
        self._mtimes = self._snapshot()
        self.games, problems = load_games(self.packs_dir)
        for p in problems:
            log.warning("identificação: %s", p)

    @property
    def has_marks(self) -> bool:
        return any(g.marks for g in self.games)

    # ---- OCR ----
    def _reader_ocr(self) -> OcrReader | None:
        if not self._ocr_tried:
            self._ocr_tried = True
            try:
                self._ocr = self.ocr_factory()
            except Exception as e:  # noqa: BLE001
                log.warning("OCR indisponível para identificar o jogo: %s", e)
        return self._ocr

    def _read_text(self, frame: np.ndarray) -> None:
        ocr = self._reader_ocr()
        result = None
        unknown = None
        if ocr is not None:
            try:
                if hasattr(ocr, "read_lines"):
                    lines = ocr.read_lines(frame)  # type: ignore[attr-defined]
                    text = " | ".join(t for _, t, c in lines if c >= 0.5)
                else:
                    lines, text = [], ocr.read(frame)[0]
                result = best_text_match(self.games, text)
                if result is None:
                    unknown = title_candidate(lines, frame.shape[0])
            except Exception as e:  # noqa: BLE001
                log.warning("leitura do menu falhou: %s", e)
        self._text_result = result
        self._unknown_text = unknown
        self._unknown_pending = True
        self._text_pending = True

    # ---- one frame ----
    def _marks(self, frame: np.ndarray) -> tuple[_Game, float] | None:
        hits: list[tuple[float, _Game]] = []
        for g in self.games:
            for ev in g.marks:
                try:
                    r = ev.evaluate(frame)
                except Exception:  # noqa: BLE001
                    continue
                if r.score >= ev.strong_at:
                    hits.append((r.score, g))
                    break
        if not hits:
            return None
        hits.sort(key=lambda h: h[0], reverse=True)
        if len(hits) > 1 and hits[1][0] >= hits[0][0] - 0.02 and hits[1][1].id != hits[0][1].id:
            return None  # two games' menus look alike here: not sure
        return hits[0][1], hits[0][0]

    def _vote(self, game: _Game, how: str, score: float, detail: str) -> Identified | None:
        if self._streak and self._streak[0] == game.id:
            self._streak = (game.id, how, self._streak[2] + 1)
        else:
            self._streak = (game.id, how, 1)
        if self._streak[2] < STABLE:
            return None
        return Identified(game.id, game.title, how, round(score, 3), detail)

    def _track_unknown(self, text: str | None) -> None:
        n = normalize_text(text) if text else None
        if n is None:
            self._unknown = None
        elif self._unknown and self._unknown[0] == n:
            self._unknown = (n, self._unknown[1] + 1)
        else:
            self._unknown = (n, 1)
        if text and self._unknown and self._unknown[1] >= UNKNOWN_STABLE and n not in self.reported_unknown:
            self.reported_unknown.add(n)  # once per title per run
            self.unknown_title = text

    unknown_title: str | None = None

    def take_unknown(self) -> str | None:
        """A title with no pack seen on a menu-like screen in UNKNOWN_STABLE checks in a row (once each)."""
        t, self.unknown_title = self.unknown_title, None
        return t

    def observe(self, frame: np.ndarray) -> Identified | None:
        now = self.clock()
        if now >= self._next["reload"]:
            self._next["reload"] = now + RELOAD_EVERY_S
            if self._snapshot() != self._mtimes:
                self._load()
        found: Identified | None = None

        if self.has_marks and now >= self._next["marks"]:
            self._next["marks"] = now + MARKS_EVERY_S
            m = self._marks(frame)
            if m is not None:
                self._absent = 0
                found = self._vote(m[0], "imagem", m[1], "marca do menu")

        if self._unknown_pending:
            self._unknown_pending = False
            self._track_unknown(self._unknown_text)
        if found is None and self._text_pending:
            self._text_pending = False
            t = self._text_result
            if t is not None:
                self._absent = 0
                found = self._vote(t[0], "texto", t[1], f'leu "{t[2]}"')
            elif found is None:
                self._absent += 1
                if self._streak and self._streak[1] == "texto":
                    self._streak = None
                if self._absent >= STABLE:
                    # the menu left the screen: seeing it again later counts as a new sighting
                    self.last = None

        busy = self._reader is not None and self._reader.is_alive()
        if self.games and now >= self._next["text"] and not busy:
            self._next["text"] = now + TEXT_EVERY_S
            if self.inline:
                self._read_text(frame)
            else:
                self._reader = threading.Thread(target=self._read_text, args=(frame.copy(),), daemon=True)
                self._reader.start()

        if found is None or found.game_id == self.last:
            return None
        self.last = found.game_id
        return found
