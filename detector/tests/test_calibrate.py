import json
import os
import time

import cv2
import pytest

from trofeus_detector.calibrate import CalibrationError, capture, evaluate_rule, parse_box, save_rule
from trofeus_detector.engine import Engine
from trofeus_detector.packs import find_pack
from trofeus_detector.runner import Runner

from .conftest import PACK_RES, REF_POS, FakeObs, FakeServer, make_frame, selo

REF_BOX = (REF_POS[0], REF_POS[1], 180, 90)
REGION = (REF_POS[0] - 60, REF_POS[1] - 60, 300, 210)


def full_frame(with_event: bool, seed: int = 0):
    """make_frame returns 1280×720; the calibrator works at pack resolution."""
    return cv2.resize(make_frame(with_event, seed), PACK_RES, interpolation=cv2.INTER_CUBIC)


def test_parse_box():
    assert parse_box("1,2,3,4") == (1, 2, 3, 4)
    assert parse_box("10.4,20.6,30,40") == (10, 21, 30, 40)
    with pytest.raises(CalibrationError):
        parse_box("1,2,0,4")


def test_rule_scores_on_the_frame_and_on_live_frames():
    frame = full_frame(True)
    r = evaluate_rule(frame, REF_BOX, REGION, PACK_RES, live=[full_frame(True, 3), full_frame(False, 4)])
    assert r["self"] > 0.95
    assert r["live"][0] > 0.85
    assert r["live"][1] < 0.6


def test_region_must_contain_the_reference():
    with pytest.raises(CalibrationError, match="precisa conter"):
        evaluate_rule(full_frame(True), REF_BOX, (0, 0, 100, 100), PACK_RES)


def test_capture_refuses_non_capture_sources():
    with pytest.raises(CalibrationError, match="Fonte inválida"):
        capture(FakeObs("ffmpeg_source"), "Placa", PACK_RES)


def test_save_rule_writes_ref_and_pack_then_detection_works(pack_dir, tmp_path):
    packs = pack_dir([selo("evento", {"type": "manual"}), selo("outro", {"type": "manual"})])
    frame_file = tmp_path / "cap.png"
    cv2.imwrite(str(frame_file), full_frame(True))

    rule = save_rule(packs, "teste", "evento", frame_file, REF_BOX, REGION, 0.9, False, 2, 30)
    assert rule["type"] == "template" and rule["ref"] == "refs/evento.png"
    data = json.loads((packs / "teste" / "pack.json").read_text("utf-8"))
    assert data["selos"][0]["rule"]["region"] == list(REGION)
    assert data["selos"][1]["rule"] == {"type": "manual"}  # untouched
    assert (packs / "teste" / "refs" / "evento.png").exists()

    e = Engine(find_pack(packs, "teste"), clock=lambda: 0.0)
    assert e.automatic == 1
    e.step(make_frame(True, 1), set())
    (d,) = e.step(make_frame(True, 2), set())
    assert d.kind == "unlock" and d.selo_id == "evento"


def test_save_rule_rejects_unknown_selo(pack_dir, tmp_path):
    packs = pack_dir([selo("evento", {"type": "manual"})])
    f = tmp_path / "cap.png"
    cv2.imwrite(str(f), full_frame(True))
    with pytest.raises(CalibrationError, match="selo não encontrado"):
        save_rule(packs, "teste", "nao-existe", f, REF_BOX, REGION, 0.9, False, 2, 30)


def test_running_detector_picks_up_a_new_rule(pack_dir, tmp_path):
    packs = pack_dir([selo("evento", {"type": "manual"})])
    server, obs, t = FakeServer(), FakeObs(), [0.0]
    obs.frames = [make_frame(True)]
    runner = Runner(server, packs, lambda cfg: obs, clock=lambda: t[0])
    for _ in range(4):
        runner.tick()
        t[0] += 1 / 3
    assert server.unlocks == []

    f = tmp_path / "cap.png"
    cv2.imwrite(str(f), full_frame(True))
    save_rule(packs, "teste", "evento", f, REF_BOX, REGION, 0.88, False, 2, 30)
    pack_json = packs / "teste" / "pack.json"
    st = pack_json.stat()
    os.utime(pack_json, (st.st_atime, st.st_mtime + 5))  # make sure the mtime moves on fast filesystems

    for _ in range(10):
        runner.tick()
        t[0] += 1 / 3
        time.sleep(0)
    assert [u[0] for u in server.unlocks] == ["evento"]
