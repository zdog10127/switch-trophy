"""Rule evaluators. Each one looks at a single frame and returns a score in [0, 1] (0 = no match)."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import cv2
import numpy as np

from .vision import FINGERPRINT_FLOOR, FINGERPRINT_STRONG, FingerprintMatcher, RobustMatcher

log = logging.getLogger("trofeus.rules")

# Below this a template score is noise. Between this and the rule's confidence the hit becomes a
# candidate for the phone panel; at or above the rule's confidence it can unlock directly.
CANDIDATE_FLOOR = 0.6
# Counters have no confidence field in the pack: an OCR read at or above this is "strong".
COUNTER_STRONG = 0.8


def scale_region(region: list[int], pack_res: tuple[int, int], frame_shape: tuple[int, ...]) -> tuple[int, int, int, int]:
    """Converts [x, y, w, h] written in the pack resolution into pixel bounds on this frame, clamped."""
    fh, fw = frame_shape[:2]
    sx, sy = fw / pack_res[0], fh / pack_res[1]
    x, y, w, h = region
    x0, y0 = max(0, round(x * sx)), max(0, round(y * sy))
    x1, y1 = min(fw, round((x + w) * sx)), min(fh, round((y + h) * sy))
    return x0, y0, max(x0, x1), max(y0, y1)


@dataclass
class Evaluation:
    score: float
    detail: str = ""


class Evaluator(Protocol):
    strong_at: float

    def evaluate(self, frame: np.ndarray) -> Evaluation: ...


class TemplateEvaluator:
    """Robust match (colour, edges, nearby scales, ORB) of a user-made reference crop inside a region."""

    def __init__(self, rule: dict[str, Any], pack_dir: Path, pack_res: tuple[int, int]):
        self.region = rule["region"]
        self.pack_res = pack_res
        self.strong_at = float(rule["confidence"])
        path = (pack_dir / rule["ref"]).resolve()
        ref = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if ref is None:
            raise FileNotFoundError(f"referência não encontrada: {path} (gere com o calibrador)")
        self.ref = ref
        self._matchers: dict[tuple[int, int], RobustMatcher] = {}

    def _matcher_for(self, frame_shape: tuple[int, ...]) -> RobustMatcher:
        """The reference was cut at pack resolution; scale it like the frame was scaled."""
        key = (frame_shape[1], frame_shape[0])
        if key not in self._matchers:
            s = frame_shape[1] / self.pack_res[0]
            h, w = self.ref.shape[:2]
            size = (max(1, round(w * s)), max(1, round(h * s)))
            ref = self.ref if size == (w, h) else cv2.resize(self.ref, size, interpolation=cv2.INTER_AREA)
            self._matchers[key] = RobustMatcher(ref)
        return self._matchers[key]

    def evaluate(self, frame: np.ndarray) -> Evaluation:
        x0, y0, x1, y1 = scale_region(self.region, self.pack_res, frame.shape)
        crop = frame[y0:y1, x0:x1]
        m = self._matcher_for(frame.shape)
        if crop.shape[0] < m.ref.shape[0] or crop.shape[1] < m.ref.shape[1]:
            return Evaluation(0.0, "região menor que a referência")
        score, how = m.match(crop, self.strong_at)
        return Evaluation(score if score >= CANDIDATE_FLOOR else 0.0, f"match {score:.3f} ({how})")


class FingerprintEvaluator:
    """A shared image rule: no picture, only the fingerprint (hash + colours) of where the element shows."""

    def __init__(self, rule: dict[str, Any], pack_res: tuple[int, int]):
        self.matcher = FingerprintMatcher(rule["fingerprint"], pack_res)
        self.strong_at = FINGERPRINT_STRONG

    def evaluate(self, frame: np.ndarray) -> Evaluation:
        score, (dx, dy, s) = self.matcher.match(frame)
        if score < FINGERPRINT_FLOOR:
            return Evaluation(0.0, f"impressão {score:.3f}")
        return Evaluation(round(score, 4), f"impressão {score:.3f} (desvio {dx},{dy} escala {s:.2f})")


class OcrReader(Protocol):
    def read(self, image: np.ndarray) -> tuple[str, float]: ...


OcrLine = tuple[tuple[int, int, int, int], str, float]  # (x, y, w, h) on the given image, text, confidence


class RapidOcrReader:
    """Local OCR (rapidocr + onnxruntime). Nothing leaves the machine."""

    def __init__(self) -> None:
        from rapidocr_onnxruntime import RapidOCR  # optional dependency

        self._ocr = RapidOCR()

    def read(self, image: np.ndarray) -> tuple[str, float]:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        big = cv2.resize(gray, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        result, _ = self._ocr(big)
        if not result:
            return "", 0.0
        texts = [r[1] for r in result]
        confs = [float(r[2]) for r in result]
        return " ".join(texts), min(confs)

    def read_lines(self, image: np.ndarray) -> list[OcrLine]:
        """Every text line on the image with its bounding box (used by the learner)."""
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        result, _ = self._ocr(gray)
        out: list[OcrLine] = []
        for box, text, conf in result or []:
            xs = [pt[0] for pt in box]
            ys = [pt[1] for pt in box]
            x0, y0 = int(min(xs)), int(min(ys))
            out.append(((x0, y0, int(max(xs)) - x0, int(max(ys)) - y0), str(text), float(conf)))
        return out


# ---------------- text rules ----------------


def normalize_text(text: str) -> str:
    """Lower-case, no accents, letters/digits only, single spaces: what rules are compared against."""
    import unicodedata

    t = unicodedata.normalize("NFD", text)
    t = "".join(c for c in t if unicodedata.category(c) != "Mn").lower()
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return t.strip()


def fuzzy_contains(needle: str, haystack: str) -> float:
    """Similarity (0..1) of `needle` to the best-matching stretch of `haystack`, tolerating OCR errors."""
    from difflib import SequenceMatcher

    n, h = normalize_text(needle), normalize_text(haystack)
    if not n or not h:
        return 0.0
    if n in h:
        return 1.0
    words = h.split()
    k = len(n.split())
    best = 0.0
    for size in (k - 1, k, k + 1):
        if size < 1:
            continue
        for i in range(0, max(1, len(words) - size + 1)):
            chunk = " ".join(words[i : i + size])
            best = max(best, SequenceMatcher(None, n, chunk).ratio())
    return best


# A text rule matches when the phrase is at least this similar to what was read.
TEXT_SIMILARITY = 0.78


class OcrCache:
    """OCR result per (frame, region): several rules over the same area read it only once per frame."""

    def __init__(self) -> None:
        self._frame: object | None = None
        self._results: dict[tuple[int, int, int, int], tuple[str, float]] = {}

    def read(self, ocr: OcrReader, frame: np.ndarray, box: tuple[int, int, int, int]) -> tuple[str, float]:
        if frame is not self._frame:
            self._frame = frame
            self._results = {}
        if box not in self._results:
            x0, y0, x1, y1 = box
            crop = frame[y0:y1, x0:x1]
            # a flat area has no text: skip the (slow) OCR call
            if crop.size == 0 or float(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY).std()) < 6.0:
                self._results[box] = ("", 0.0)
            else:
                self._results[box] = ocr.read(crop)
        return self._results[box]


class OcrEvaluator:
    """Reads text in a region and matches it against expected phrases (tolerant) or a regex."""

    def __init__(self, rule: dict[str, Any], pack_res: tuple[int, int], ocr: OcrReader, cache: OcrCache | None = None):
        if not rule.get("texts") and not rule.get("pattern"):
            raise ValueError("regra ocr precisa de texts ou pattern")
        self.region = rule["region"]
        self.pack_res = pack_res
        self.texts = [t for t in rule.get("texts") or [] if normalize_text(t)]
        self.pattern = re.compile(rule["pattern"]) if rule.get("pattern") else None
        self.strong_at = float(rule.get("confidence", 0.8))
        self.ocr = ocr
        self.cache = cache or OcrCache()

    def evaluate(self, frame: np.ndarray) -> Evaluation:
        box = scale_region(self.region, self.pack_res, frame.shape)
        text, conf = self.cache.read(self.ocr, frame, box)
        if not text:
            return Evaluation(0.0, "sem texto")
        norm = normalize_text(text)
        if self.pattern is not None and self.pattern.search(norm):
            return Evaluation(conf, f'leu "{text[:40]}" (padrão)')
        sim = max((fuzzy_contains(t, text) for t in self.texts), default=0.0)
        if sim >= TEXT_SIMILARITY:
            return Evaluation(round(conf * sim, 4), f'leu "{text[:40]}" (semelhança {sim:.2f})')
        return Evaluation(0.0, f'leu "{text[:40]}"')


NUMBER = re.compile(r"\d[\d.,\s]*")


def parse_number(text: str) -> int | None:
    """First number in the text; '1.234' and '1 234' read as 1234 (OCR splits thousands)."""
    m = NUMBER.search(text)
    if not m:
        return None
    digits = re.sub(r"\D", "", m.group(0))
    return int(digits) if digits else None


class CounterEvaluator:
    """Reads a number in a region and matches when it reaches `gte` or equals `eq`."""

    def __init__(self, rule: dict[str, Any], pack_res: tuple[int, int], ocr: OcrReader):
        if rule.get("gte") is None and rule.get("eq") is None:
            raise ValueError("regra counter precisa de gte ou eq")
        self.region = rule["region"]
        self.pack_res = pack_res
        self.gte = rule.get("gte")
        self.eq = rule.get("eq")
        self.ocr = ocr
        self.strong_at = COUNTER_STRONG

    def evaluate(self, frame: np.ndarray) -> Evaluation:
        x0, y0, x1, y1 = scale_region(self.region, self.pack_res, frame.shape)
        crop = frame[y0:y1, x0:x1]
        if crop.size == 0:
            return Evaluation(0.0, "região vazia")
        text, conf = self.ocr.read(crop)
        value = parse_number(text)
        if value is None:
            return Evaluation(0.0, f'sem número em "{text}"')
        ok = (self.gte is not None and value >= self.gte) or (self.eq is not None and value == self.eq)
        return Evaluation(conf if ok else 0.0, f"leu {value} (conf {conf:.2f})")


def build_evaluator(
    rule: dict[str, Any],
    pack_dir: Path,
    pack_res: tuple[int, int],
    ocr: OcrReader | None,
    cache: OcrCache | None = None,
) -> Evaluator | None:
    """Returns None for rules the engine does not run per frame: manual, sequence (sequences.py runs those on the
    full-screen readings) and all (the server awards it when the listed selos are unlocked)."""
    kind = rule["type"]
    if kind in ("manual", "sequence", "all"):
        return None
    if kind == "template":
        # The reference crop lives only on the PC that calibrated it; elsewhere the fingerprint stands in.
        if rule.get("ref") and (pack_dir / rule["ref"]).is_file():
            return TemplateEvaluator(rule, pack_dir, pack_res)
        if rule.get("fingerprint"):
            return FingerprintEvaluator(rule, pack_res)
        return TemplateEvaluator(rule, pack_dir, pack_res)  # raises "referência não encontrada"
    if kind == "counter":
        if ocr is None:
            raise RuntimeError("OCR indisponível: instale com pnpm detector:setup")
        return CounterEvaluator(rule, pack_res, ocr)
    if kind == "ocr":
        if ocr is None:
            raise RuntimeError("OCR indisponível: instale com pnpm detector:setup")
        return OcrEvaluator(rule, pack_res, ocr, cache)
    raise NotImplementedError(f'regra "{kind}" ainda não suportada (Fase 5)')
