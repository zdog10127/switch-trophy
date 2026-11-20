from pathlib import Path

import numpy as np
import pytest

from trofeus_detector.packs import find_pack, with_defaults
from trofeus_detector.rules import (
    CounterEvaluator,
    TemplateEvaluator,
    build_evaluator,
    parse_number,
    scale_region,
)

from .conftest import PACK_RES, TEMPLATE_RULE, make_frame, selo


def test_scale_region_from_pack_to_analysis_resolution():
    assert scale_region([60, 820, 360, 220], PACK_RES, (720, 1280, 3)) == (40, 547, 280, 693)
    # clamped to the frame
    assert scale_region([1800, 1000, 500, 500], PACK_RES, (720, 1280, 3)) == (1200, 667, 1280, 720)


def test_template_finds_the_reference_only_when_present(pack_dir):
    pack = find_pack(pack_dir([selo("evento", TEMPLATE_RULE)]), "teste")
    ev = TemplateEvaluator(with_defaults(TEMPLATE_RULE), pack.dir, pack.resolution)
    hit = ev.evaluate(make_frame(True))
    miss = ev.evaluate(make_frame(False))
    assert hit.score > 0.9, hit.detail
    assert miss.score == 0.0, miss.detail


def test_template_ignores_the_event_outside_its_region(pack_dir):
    rule = {**TEMPLATE_RULE, "region": [1200, 100, 400, 300]}
    pack = find_pack(pack_dir([selo("evento", rule)]), "teste")
    ev = TemplateEvaluator(with_defaults(rule), pack.dir, pack.resolution)
    assert ev.evaluate(make_frame(True)).score == 0.0


def test_missing_reference_is_reported(tmp_path: Path):
    with pytest.raises(FileNotFoundError, match="calibrador"):
        TemplateEvaluator(with_defaults(TEMPLATE_RULE), tmp_path, PACK_RES)


def test_parse_number_handles_ocr_noise():
    assert parse_number("Luas 120") == 120
    assert parse_number("1.234 moedas") == 1234
    assert parse_number("x 9 9") == 99
    assert parse_number("sem número") is None


class FakeOcr:
    def __init__(self, text: str, conf: float):
        self.text, self.conf = text, conf

    def read(self, image):
        return self.text, self.conf


def test_counter_matches_gte_and_eq():
    frame = np.zeros((720, 1280, 3), np.uint8)
    rule = {"type": "counter", "region": [0, 0, 300, 100], "gte": 100}
    assert CounterEvaluator(rule, PACK_RES, FakeOcr("120", 0.95)).evaluate(frame).score == 0.95
    assert CounterEvaluator(rule, PACK_RES, FakeOcr("99", 0.95)).evaluate(frame).score == 0.0
    eq = {"type": "counter", "region": [0, 0, 300, 100], "eq": 24}
    assert CounterEvaluator(eq, PACK_RES, FakeOcr("24/24", 0.9)).evaluate(frame).score == 0.9


def test_build_evaluator_skips_manual_and_flags_later_phases(tmp_path: Path):
    assert build_evaluator(with_defaults({"type": "manual"}), tmp_path, PACK_RES, None) is None
    with pytest.raises(NotImplementedError, match="Fase 5"):
        build_evaluator(
            with_defaults({"type": "sequence", "steps": [{"type": "manual"}, {"type": "manual"}], "withinSec": 2}),
            tmp_path,
            PACK_RES,
            None,
        )
    with pytest.raises(RuntimeError, match="OCR"):
        build_evaluator(with_defaults({"type": "ocr", "region": [0, 0, 1, 1], "texts": ["oi"]}), tmp_path, PACK_RES, None)
    with pytest.raises(RuntimeError, match="OCR"):
        build_evaluator({"type": "counter", "region": [0, 0, 1, 1], "gte": 1}, tmp_path, PACK_RES, None)


def test_all_shipped_packs_load_and_validate():
    packs = Path(__file__).resolve().parents[2] / "packs"
    ids = ["acnh", "dkb", "mkw", "mdr", "sm64", "smo", "botw", "la", "oot", "ss", "totk", "lm3", "mk8d", "kfl", "hw", "pkswsh"]
    for gid in ids:
        pack = find_pack(packs, gid)
        assert pack is not None and len(pack.selos) >= 24, gid  # 24 base selos plus the story ones
        assert all(s["rule"]["stableFrames"] == 2 for s in pack.selos)


def test_real_ocr_reads_a_counter():
    pytest.importorskip("rapidocr_onnxruntime")
    import cv2

    from trofeus_detector.rules import RapidOcrReader

    frame = np.full((720, 1280, 3), 25, np.uint8)
    cv2.putText(frame, "x 120", (40, 90), cv2.FONT_HERSHEY_SIMPLEX, 2.2, (255, 255, 255), 5)
    rule = {"type": "counter", "region": [0, 0, 600, 200], "gte": 100}
    ev = CounterEvaluator(rule, PACK_RES, RapidOcrReader()).evaluate(frame)
    assert ev.score > 0.5, ev.detail
    assert "120" in ev.detail


def test_obs_library_logs_are_silenced():
    """obsws_python logs the password on connect; it must never reach the detector log."""
    import io
    import logging

    from trofeus_detector.__main__ import configure_logging

    out = io.StringIO()
    handler = configure_logging(out)
    try:
        logging.getLogger("obsws_python.baseclient.ObsClient").info("password='segredo'")
        logging.getLogger("trofeus.runner").info("mensagem nossa")
    finally:
        logging.getLogger().removeHandler(handler)
    assert "segredo" not in out.getvalue()
    assert "mensagem nossa" in out.getvalue()
