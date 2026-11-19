import json
from datetime import datetime, timezone

import cv2
import numpy as np
import pytest

from trofeus_detector.learn import FrameBuffer, propose_text_rule
from trofeus_detector.packs import find_pack, with_defaults
from trofeus_detector.rules import OcrEvaluator, fuzzy_contains, normalize_text
from trofeus_detector.runner import Runner

from .conftest import PACK_RES, FakeObs, FakeServer, selo


def gameplay(seed: int, banner: str | None = None, hud: str = "VIDA 3") -> np.ndarray:
    """A 1280x720 'gameplay' frame with a fixed HUD text and, optionally, an event banner."""
    rng = np.random.default_rng(seed)
    base = np.linspace(40, 150, 1280, dtype=np.float32)[None, :, None]
    f = np.repeat(np.repeat(base, 720, axis=0), 3, axis=2)
    f = (f + rng.normal(0, 8, f.shape)).clip(0, 255).astype(np.uint8)
    cv2.circle(f, (900, 300), 120, (60, 120, 50), -1)
    cv2.putText(f, hud, (30, 60), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (255, 255, 255), 3)
    if banner:
        cv2.rectangle(f, (340, 520), (940, 610), (25, 25, 25), -1)
        cv2.putText(f, banner, (370, 580), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (255, 255, 255), 3)
    return f


# ---------- tolerant text matching ----------


def test_normalize_and_fuzzy():
    assert normalize_text("Você Obteve: a Lua!") == "voce obteve a lua"
    assert fuzzy_contains("Você obteve a Lua", "VOCE OBTEVE A LUA x3") == 1.0
    assert fuzzy_contains("Você obteve a Lua", "voce obtove a lua") > 0.85  # OCR typo
    assert fuzzy_contains("Você obteve a Lua", "menu de pausa") < 0.6


class FakeOcr:
    def __init__(self, text, conf=0.95):
        self.text, self.conf, self.calls = text, conf, 0

    def read(self, image):
        self.calls += 1
        return self.text, self.conf


def test_text_rule_matches_tolerantly_and_reads_each_region_once_per_frame():
    rule = with_defaults({"type": "ocr", "region": [0, 0, 1920, 1080], "texts": ["Lua obtida", "Moon get"]})
    frame = gameplay(1)
    ocr = FakeOcr("LUA 0BTIDA!")
    ev = OcrEvaluator(rule, PACK_RES, ocr)
    assert ev.evaluate(frame).score > 0.7
    ev.evaluate(frame)
    assert ocr.calls == 1  # cached for the same frame
    assert OcrEvaluator(rule, PACK_RES, FakeOcr("menu")).evaluate(frame).score == 0.0


def test_flat_regions_skip_ocr():
    rule = with_defaults({"type": "ocr", "region": [0, 0, 200, 200], "texts": ["x y"]})
    ocr = FakeOcr("x y")
    flat = np.full((720, 1280, 3), 30, np.uint8)
    assert OcrEvaluator(rule, PACK_RES, ocr).evaluate(flat).score == 0.0
    assert ocr.calls == 0


# ---------- real OCR (local rapidocr) ----------

rapid = pytest.importorskip("rapidocr_onnxruntime")


@pytest.fixture(scope="module")
def reader():
    from trofeus_detector.rules import RapidOcrReader

    return RapidOcrReader()


def test_real_text_rule_on_screen(reader):
    rule = with_defaults({"type": "ocr", "region": [480, 760, 960, 180], "texts": ["Lua obtida"]})
    ev = OcrEvaluator(rule, PACK_RES, reader)
    assert ev.evaluate(gameplay(2, banner="LUA OBTIDA!")).score > 0.7
    assert ev.evaluate(gameplay(3)).score == 0.0


def test_learner_picks_the_new_banner_not_the_hud(reader):
    t = [1000.0]
    buf = FrameBuffer(clock=lambda: t[0])
    for i in range(30):  # 10 s at 3 fps; the banner appears in the last ~4 s
        buf.add(gameplay(i, banner="LUA OBTIDA!" if i >= 18 else None))
        t[0] += 1 / 3
    prop = propose_text_rule(buf.snapshot(), unlocked_at=t[0], read_lines=reader.read_lines, pack_res=PACK_RES)
    assert prop is not None
    assert "lua" in normalize_text(prop.text) and "vida" not in normalize_text(prop.text)
    x, y, w, h = prop.region
    assert 400 <= x <= 620 and 700 <= y <= 860 and w > 400  # around the banner, in 1920x1080 pixels


def test_learner_gives_up_when_nothing_new_appeared(reader):
    t = [0.0]
    buf = FrameBuffer(clock=lambda: t[0])
    for i in range(30):
        buf.add(gameplay(i))
        t[0] += 1 / 3
    assert propose_text_rule(buf.snapshot(), t[0], reader.read_lines, PACK_RES) is None


def test_mark_by_hand_then_detector_learns_and_asks_next_time(pack_dir, reader):
    packs = pack_dir([selo("lua", {"type": "manual"}), selo("outro", {"type": "manual"})])
    server, obs = FakeServer(), FakeObs()
    mono, wall = [0.0], [5000.0]
    runner = Runner(
        server, packs, lambda cfg: obs, ocr_factory=lambda: reader,
        clock=lambda: mono[0], wall_clock=lambda: wall[0], learn_inline=True,
    )  # fmt: skip

    def ticks(frames):
        for f in frames:
            obs.frames = [f]
            runner.tick()
            mono[0] += 1 / 3
            wall[0] += 1 / 3

    # Playing; the event banner shows up; the streamer marks the selo by hand a moment later.
    ticks([gameplay(i) for i in range(18)] + [gameplay(i, banner="LUA OBTIDA!") for i in range(18, 30)])
    unlocked_at = datetime.fromtimestamp(wall[0], timezone.utc).isoformat().replace("+00:00", "Z")
    server.learn_items = [{"id": 7, "gameId": "teste", "seloId": "lua", "unlockedAt": unlocked_at}]
    mono[0] += 2.1  # next session poll
    ticks([gameplay(40)])

    assert server.learn_results and server.learn_results[0]["ok"] is True, server.learn_results
    rule = json.loads((packs / "teste" / "pack.json").read_text("utf-8"))["selos"][0]["rule"]
    assert rule["type"] == "ocr" and rule["confirm"] is True and rule["learned"]["confirmations"] == 0
    assert "image" not in json.dumps(rule) and not (packs / "teste" / "refs" / "lua.png").exists()
    assert find_pack(packs, "teste").selos[1]["rule"]["type"] == "manual"  # other selos untouched

    # The pack changed on disk: the detector reloads it and, next time the banner shows, asks the panel.
    mono[0] += 2.1
    ticks([gameplay(50, banner="LUA OBTIDA!") for _ in range(4)])
    assert [c[0] for c in server.candidates] == ["lua"]
    assert server.unlocks == []
