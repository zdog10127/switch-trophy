"""Learning a template from the screen when a selo is marked by hand (no OCR needed)."""

import json
from datetime import datetime, timezone

import cv2
import numpy as np

from trofeus_detector.learn import FrameBuffer, propose_image_rule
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


# ---------- learning from the image (no new text, or no OCR) ----------


def test_image_learner_keeps_the_part_of_the_screen_that_appeared():
    t = [0.0]
    buf = FrameBuffer(clock=lambda: t[0])
    for i in range(30):
        buf.add(gameplay(i, banner="LUA OBTIDA!" if i >= 18 else None))
        t[0] += 1 / 3
    prop = propose_image_rule(buf.snapshot(), t[0], PACK_RES)
    assert prop is not None
    x, y, w, h = prop.ref_box  # the banner is at x 340-940, y 520-610 of 1280x720 -> pack 1920x1080
    assert 450 <= x <= 560 and 740 <= y <= 820 and 800 <= w <= 1000 and 100 <= h <= 200, prop.ref_box
    rx, ry, rw, rh = prop.region
    assert rx <= x and ry <= y and rx + rw >= x + w and ry + rh >= y + h
    assert prop.frame.shape[:2] == (PACK_RES[1], PACK_RES[0])


def test_image_learner_gives_up_when_nothing_changed():
    t = [0.0]
    buf = FrameBuffer(clock=lambda: t[0])
    for i in range(30):
        buf.add(gameplay(i))
        t[0] += 1 / 3
    assert propose_image_rule(buf.snapshot(), t[0], PACK_RES) is None


def test_mark_by_hand_without_text_learns_the_image_and_unlocks_by_itself_next_time(pack_dir):
    packs = pack_dir([selo("lua", {"type": "manual"}), selo("outro", {"type": "manual"})])
    server, obs = FakeServer(), FakeObs()
    mono, wall = [0.0], [5000.0]
    runner = Runner(
        server, packs, lambda cfg: obs, ocr_factory=lambda: None,  # no OCR: only the image can teach
        clock=lambda: mono[0], wall_clock=lambda: wall[0], learn_inline=True,
    )  # fmt: skip

    def ticks(frames):
        for f in frames:
            obs.frames = [f]
            runner.tick()
            mono[0] += 1 / 3
            wall[0] += 1 / 3

    ticks([gameplay(i) for i in range(18)] + [gameplay(i, banner="LUA OBTIDA!") for i in range(18, 30)])
    unlocked_at = datetime.fromtimestamp(wall[0], timezone.utc).isoformat().replace("+00:00", "Z")
    server.learn_items = [{"id": 8, "gameId": "teste", "seloId": "lua", "unlockedAt": unlocked_at}]
    mono[0] += 2.1
    ticks([gameplay(40)])

    assert server.learn_results and server.learn_results[0]["ok"] is True, server.learn_results
    assert server.learn_results[0]["text"] == "imagem da tela"
    rule = json.loads((packs / "teste" / "pack.json").read_text("utf-8"))["selos"][0]["rule"]
    assert rule["type"] == "template" and rule["confirm"] is False and rule["learned"]["from"] == "imagem"
    assert "fingerprint" in rule  # shareable without the crop
    assert (packs / "teste" / "refs" / "lua.png").exists()  # the crop stays on this PC (git-ignored)

    # Replaying (album reset, selo undone): the same screen unlocks it by itself, with no AI.
    mono[0] += 2.1
    ticks([gameplay(60 + i, banner="LUA OBTIDA!") for i in range(4)])
    assert [u[0] for u in server.unlocks] == ["lua"]
