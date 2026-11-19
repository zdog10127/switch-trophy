"""Robust matching (item 3) and shareable fingerprints (item 4)."""

import json

import cv2
import numpy as np
import pytest

from trofeus_detector.calibrate import evaluate_rule, fingerprint_pack, save_rule
from trofeus_detector.packs import find_pack, with_defaults
from trofeus_detector.rules import FingerprintEvaluator, TemplateEvaluator, build_evaluator, scale_region
from trofeus_detector.runner import Runner
from trofeus_detector.vision import (
    FINGERPRINT_FLOOR,
    FINGERPRINT_STRONG,
    FingerprintMatcher,
    RobustMatcher,
    make_fingerprint,
)

from .conftest import PACK_RES, REF_POS, FakeObs, FakeServer, make_ref, selo

REF_BOX = (REF_POS[0], REF_POS[1], 180, 90)
REGION = [60, 820, 360, 220]


def scene(seed: int, event: bool = True) -> np.ndarray:
    """A busy 1920x1080 'game' screen: random shapes and HUD text, plus the event badge."""
    rng = np.random.default_rng(seed)
    f = np.zeros((1080, 1920, 3), np.uint8)
    f[:] = rng.integers(20, 200, 3)
    for _ in range(120):
        c = tuple(int(v) for v in rng.integers(0, 255, 3))
        p = tuple(int(v) for v in rng.integers(0, 1900, 2))
        if rng.random() < 0.5:
            q = (p[0] + int(rng.integers(10, 200)), p[1] + int(rng.integers(10, 200)))
            cv2.rectangle(f, p, q, c, -1)
        else:
            cv2.circle(f, p, int(rng.integers(5, 80)), c, -1)
    for _ in range(30):
        pos = tuple(int(v) for v in rng.integers(0, 1800, 2))
        cv2.putText(f, "HP 12 x", pos, cv2.FONT_HERSHEY_SIMPLEX, 1, (255, 255, 255), 2)
    if event:
        x, y = REF_POS
        f[y : y + 90, x : x + 180] = make_ref()
    return f


def other_card(f: np.ndarray, how: str) -> np.ndarray:
    """What another capture card / colour setting might deliver for the same picture."""
    if how == "brilho":
        return np.clip(f.astype(np.float32) * 1.25 + 25, 0, 255).astype(np.uint8)
    if how == "gama":
        return cv2.LUT(f, np.array([((i / 255) ** 0.7) * 255 for i in range(256)], np.uint8))
    if how == "cor":
        c = f.astype(np.float32)
        c[..., 0] *= 0.8
        c[..., 2] = c[..., 2] * 1.1 + 10
        return np.clip(c, 0, 255).astype(np.uint8)
    if how == "zoom":  # card crops ~3% on each side and scales back up
        h, w = f.shape[:2]
        z = cv2.resize(f, None, fx=1.06, fy=1.06)
        return z[int(h * 0.03) : int(h * 0.03) + h, int(w * 0.03) : int(w * 0.03) + w]
    if how == "jpeg":
        _, b = cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 35])
        return cv2.imdecode(b, cv2.IMREAD_COLOR)
    return f


VARIANTS = ["igual", "brilho", "gama", "cor", "zoom", "jpeg"]


def small(f: np.ndarray) -> np.ndarray:
    return cv2.resize(f, (1280, 720), interpolation=cv2.INTER_AREA)


@pytest.fixture(scope="module")
def ref_small():
    ref = scene(1)[REF_POS[1] : REF_POS[1] + 90, REF_POS[0] : REF_POS[0] + 180]
    return cv2.resize(ref, (120, 60), interpolation=cv2.INTER_AREA)


def area_of(frame_small: np.ndarray) -> np.ndarray:
    x0, y0, x1, y1 = scale_region(REGION, PACK_RES, frame_small.shape)
    return frame_small[y0:y1, x0:x1]


# ---------- item 3: robust template matching ----------


@pytest.mark.parametrize("how", VARIANTS)
def test_robust_match_survives_another_capture_card(ref_small, how):
    m = RobustMatcher(ref_small)
    score, method = m.match(area_of(small(other_card(scene(2), how))), 0.88)
    assert score >= 0.88, (how, score, method)


def test_zoom_breaks_plain_matching_but_not_the_robust_one(ref_small):
    area = area_of(small(other_card(scene(3), "zoom")))
    plain = float(cv2.minMaxLoc(cv2.matchTemplate(area, ref_small, cv2.TM_CCOEFF_NORMED))[1])
    score, method = RobustMatcher(ref_small).match(area, 0.88)
    assert plain < 0.7 and score >= 0.88 and method.startswith("escala")


@pytest.mark.parametrize("seed", [2, 3, 4, 5])
@pytest.mark.parametrize("how", VARIANTS)
def test_robust_match_has_no_false_positives(ref_small, seed, how):
    score, method = RobustMatcher(ref_small).match(area_of(small(other_card(scene(seed, event=False), how))), 0.88)
    assert score < 0.6, (seed, how, score, method)


def test_flat_areas_do_not_fake_an_edge_match(ref_small):
    flat = np.full((147, 240, 3), 90, np.uint8)
    flat[:, 120:] = 160  # one hard edge, otherwise flat
    assert RobustMatcher(ref_small).match(flat, 0.88)[0] < 0.6


def test_keypoint_fallback_alone_never_unlocks(ref_small):
    # big scale change (out of the scale steps) + rotation-free shift: only ORB can see it
    big = cv2.resize(ref_small, None, fx=1.3, fy=1.3)
    area = np.full((200, 300, 3), 60, np.uint8)
    area[40 : 40 + big.shape[0], 50 : 50 + big.shape[1]] = big
    score, method = RobustMatcher(ref_small).match(area, 0.88)
    assert score < 0.88
    if method.startswith("pontos"):
        assert score <= 0.88 - 0.02


# ---------- item 4: fingerprints ----------


@pytest.fixture(scope="module")
def fingerprint():
    ref = scene(1)[REF_POS[1] : REF_POS[1] + 90, REF_POS[0] : REF_POS[0] + 180]
    return make_fingerprint(ref, REF_BOX)


def test_fingerprint_holds_no_picture(fingerprint):
    assert set(fingerprint) == {"box", "hash", "colors"}
    assert len(fingerprint["hash"]) == 32 and len(fingerprint["colors"]) == 9


def test_flat_crop_has_no_fingerprint():
    with pytest.raises(ValueError):
        make_fingerprint(np.full((90, 180, 3), 40, np.uint8), REF_BOX)


@pytest.mark.parametrize("how", VARIANTS)
def test_fingerprint_recognises_the_element_on_another_card(fingerprint, how):
    score, _ = FingerprintMatcher(fingerprint, PACK_RES).match(small(other_card(scene(4), how)))
    assert score >= FINGERPRINT_STRONG, (how, score)


@pytest.mark.parametrize("seed", [2, 3, 4])
@pytest.mark.parametrize("how", VARIANTS)
def test_fingerprint_has_no_false_positives(fingerprint, seed, how):
    score, _ = FingerprintMatcher(fingerprint, PACK_RES).match(small(other_card(scene(seed, event=False), how)))
    assert score < FINGERPRINT_FLOOR, (seed, how, score)


def test_rule_without_the_crop_falls_back_to_the_fingerprint(pack_dir, fingerprint):
    packs = pack_dir([selo("a", {"type": "manual"})])
    d = packs / "teste"
    local = with_defaults({"type": "template", "ref": "refs/evento.png", "region": REGION, "fingerprint": fingerprint})
    shared = with_defaults({"type": "template", "region": REGION, "fingerprint": fingerprint})
    gone = with_defaults({**local, "ref": "refs/nao-tenho.png"})
    assert isinstance(build_evaluator(local, d, PACK_RES, None), TemplateEvaluator)
    assert isinstance(build_evaluator(shared, d, PACK_RES, None), FingerprintEvaluator)
    assert isinstance(build_evaluator(gone, d, PACK_RES, None), FingerprintEvaluator)
    ev = FingerprintEvaluator(shared, PACK_RES)
    assert ev.evaluate(small(scene(6))).score >= FINGERPRINT_STRONG
    assert ev.evaluate(small(scene(6, event=False))).score == 0.0


def test_calibrator_saves_the_fingerprint_and_reports_its_score(pack_dir, tmp_path):
    packs = pack_dir([selo("evento", {"type": "manual"})])
    f = tmp_path / "cap.png"
    cv2.imwrite(str(f), scene(7))
    region = (REF_POS[0] - 60, REF_POS[1] - 60, 300, 210)
    rule = save_rule(packs, "teste", "evento", f, REF_BOX, region, 0.9, False, 2, 30)
    assert rule["fingerprint"]["box"] == list(REF_BOX)
    r = evaluate_rule(scene(7), REF_BOX, region, PACK_RES, live=[scene(8), scene(8, event=False)])
    assert r["fingerprint"]["self"] >= FINGERPRINT_STRONG
    assert r["fingerprint"]["live"][0] >= FINGERPRINT_STRONG and r["fingerprint"]["live"][1] < FINGERPRINT_FLOOR


def test_old_image_rules_get_a_fingerprint(pack_dir):
    packs = pack_dir([selo("evento", {"type": "template", "ref": "refs/evento.png", "region": REGION})])
    assert fingerprint_pack(packs, "teste") == {"added": 1}
    rule = json.loads((packs / "teste" / "pack.json").read_text("utf-8"))["selos"][0]["rule"]
    assert len(rule["fingerprint"]["hash"]) == 32
    assert fingerprint_pack(packs, "teste") == {"added": 0}  # idempotent


def test_imported_image_rule_asks_the_panel(pack_dir, fingerprint):
    """Someone else's rule (no crop on this PC, confirm on) turns the event into a candidate."""
    rule = {"type": "template", "region": REGION, "fingerprint": fingerprint, "confirm": True, "stableFrames": 2,
            "learned": {"confirmations": 0, "rejections": 0, "from": "github:alguem"}}  # fmt: skip
    packs = pack_dir([selo("evento", rule)])
    assert find_pack(packs, "teste") is not None
    server, obs = FakeServer(), FakeObs()
    t = [0.0]
    runner = Runner(server, packs, lambda cfg: obs, clock=lambda: t[0])
    for i in range(3):
        obs.frames = [small(other_card(scene(10 + i), "gama"))]
        runner.tick()
        t[0] += 0.34
    assert [c[0] for c in server.candidates] == ["evento"]
    assert server.unlocks == []
