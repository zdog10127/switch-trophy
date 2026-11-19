"""Rule evaluators. Each one looks at a single frame and returns a score in [0, 1] (0 = no match)."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

import cv2
import numpy as np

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
    """OpenCV matchTemplate (TM_CCOEFF_NORMED) of a user-made reference crop inside a region."""

    def __init__(self, rule: dict[str, Any], pack_dir: Path, pack_res: tuple[int, int]):
        self.region = rule["region"]
        self.pack_res = pack_res
        self.strong_at = float(rule["confidence"])
        path = (pack_dir / rule["ref"]).resolve()
        ref = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if ref is None:
            raise FileNotFoundError(f"referência não encontrada: {path} (gere com o calibrador)")
        self.ref = ref
        self._scaled: dict[tuple[int, int], np.ndarray] = {}

    def _ref_for(self, frame_shape: tuple[int, ...]) -> np.ndarray:
        """The reference was cut at pack resolution; scale it like the frame was scaled."""
        key = (frame_shape[1], frame_shape[0])
        if key not in self._scaled:
            s = frame_shape[1] / self.pack_res[0]
            h, w = self.ref.shape[:2]
            size = (max(1, round(w * s)), max(1, round(h * s)))
            self._scaled[key] = self.ref if size == (w, h) else cv2.resize(self.ref, size, interpolation=cv2.INTER_AREA)
        return self._scaled[key]

    def evaluate(self, frame: np.ndarray) -> Evaluation:
        x0, y0, x1, y1 = scale_region(self.region, self.pack_res, frame.shape)
        crop = frame[y0:y1, x0:x1]
        ref = self._ref_for(frame.shape)
        if crop.shape[0] < ref.shape[0] or crop.shape[1] < ref.shape[1]:
            return Evaluation(0.0, "região menor que a referência")
        res = cv2.matchTemplate(crop, ref, cv2.TM_CCOEFF_NORMED)
        _, best, _, _ = cv2.minMaxLoc(res)
        score = float(best) if np.isfinite(best) else 0.0
        return Evaluation(score if score >= CANDIDATE_FLOOR else 0.0, f"match {score:.3f}")


class OcrReader(Protocol):
    def read(self, image: np.ndarray) -> tuple[str, float]: ...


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


def build_evaluator(rule: dict[str, Any], pack_dir: Path, pack_res: tuple[int, int], ocr: OcrReader | None) -> Evaluator | None:
    """Returns None for rules the detector does not run (manual, or types that arrive in Phase 5)."""
    kind = rule["type"]
    if kind == "manual":
        return None
    if kind == "template":
        return TemplateEvaluator(rule, pack_dir, pack_res)
    if kind == "counter":
        if ocr is None:
            raise RuntimeError("OCR indisponível: instale com pnpm detector:setup")
        return CounterEvaluator(rule, pack_res, ocr)
    raise NotImplementedError(f'regra "{kind}" ainda não suportada (Fase 5)')
