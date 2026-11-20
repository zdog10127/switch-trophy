"""Capture card read by the hub (docs/DETECCAO.md, "Captura no hub"): frames come from the local server, not OBS."""

from __future__ import annotations

import cv2
import numpy as np

from trofeus_detector.frames import BROWSER_SOURCE, BrowserFrameSource, NoFrames, source_name, uses_browser
from trofeus_detector.obs import SourceGuard
from trofeus_detector.runner import Runner

from .conftest import TEMPLATE_RULE, FakeServer, make_frame, selo


def jpeg(frame: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
    assert ok
    return buf.tobytes()


class Hub:
    """What GET /api/frames/latest would answer: the newest JPEG and the device name, or nothing."""

    def __init__(self, label: str = "USB3.0 HD Video Capture") -> None:
        self.label = label
        self.frames: list[np.ndarray] = []
        self.calls = 0

    def __call__(self):
        self.calls += 1
        if not self.frames:
            return None
        f = self.frames.pop(0) if len(self.frames) > 1 else self.frames[0]
        return jpeg(f), self.label


def big(with_event: bool, seed: int = 0) -> np.ndarray:
    """The hub sends 1920x1080; the detector asks for 1280x720."""
    return cv2.resize(make_frame(with_event, seed), (1920, 1080), interpolation=cv2.INTER_CUBIC)


def test_browser_is_the_default_source():
    assert uses_browser({}) and source_name({}) == BROWSER_SOURCE
    assert not uses_browser({"frameSource": "obs"})
    assert source_name({"frameSource": "obs", "source": "Placa"}) == "Placa"


def test_guard_accepts_the_card_opened_by_the_hub():
    hub = Hub()
    hub.frames = [big(False)]
    r = SourceGuard(BrowserFrameSource("http://x", fetch=hub), BROWSER_SOURCE).check()
    assert r.ok and r.kind == "browser_device" and r.device == "USB3.0 HD Video Capture"


def test_guard_refuses_virtual_cameras():
    for label in ("OBS Virtual Camera", "DroidCam Source 3", "Snap Camera", ""):
        hub = Hub(label)
        hub.frames = [big(False)]
        r = SourceGuard(BrowserFrameSource("http://x", fetch=hub), BROWSER_SOURCE).check()
        assert not r.ok and r.state == "invalid_source" and "câmera virtual" in r.message, label


def test_screenshot_is_scaled_to_the_analysis_size_and_cached_per_tick():
    hub = Hub()
    hub.frames = [big(True)]
    t = [0.0]
    src = BrowserFrameSource("http://x", fetch=hub, clock=lambda: t[0])
    src.input_kind("x")
    img = src.screenshot("x", 1280, 720)
    assert img.shape == (720, 1280, 3)
    assert hub.calls == 1  # guard + screenshot of the same tick share one fetch
    t[0] += 1
    src.screenshot("x", 1280, 720)
    assert hub.calls == 2


def test_no_frames_raises_with_its_own_state():
    src = BrowserFrameSource("http://x", fetch=Hub())
    try:
        src.screenshot("x", 1280, 720)
    except NoFrames as e:
        assert e.state == "no_frames" and "hub" in str(e)
    else:
        raise AssertionError("esperava NoFrames")


def make_runner(packs, server, src, t):
    return Runner(server, packs, lambda cfg: src, clock=lambda: t[0])


def test_runner_unlocks_from_frames_sent_by_the_hub(pack_dir):
    """The whole detection works the same with frames from the hub: here a template rule fires."""
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, hub, t = FakeServer(), Hub(), [0.0]
    hub.frames = [big(False), big(True, 1), big(True, 2), big(True, 3)]
    runner = make_runner(packs, server, BrowserFrameSource("http://x", fetch=hub, clock=lambda: t[0]), t)
    for _ in range(8):
        runner.tick()
        t[0] += 1 / 3
    assert [u[0] for u in server.unlocks] == ["evento"]
    assert server.reports[-1][0] == "running"


def test_runner_reports_no_frames_when_the_hub_is_closed(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, t = FakeServer(), [0.0]
    runner = make_runner(packs, server, BrowserFrameSource("http://x", fetch=Hub(), clock=lambda: t[0]), t)
    for _ in range(3):
        runner.tick()
        t[0] += 1
    assert server.reports[-1][0] == "no_frames"
    assert server.unlocks == []


def test_runner_refuses_a_virtual_camera_from_the_hub(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, hub, t = FakeServer(), Hub("OBS Virtual Camera"), [0.0]
    hub.frames = [big(True, 1)]
    runner = make_runner(packs, server, BrowserFrameSource("http://x", fetch=hub, clock=lambda: t[0]), t)
    for _ in range(6):
        runner.tick()
        t[0] += 1 / 3
    assert server.unlocks == []
    assert server.reports[-1][0] == "invalid_source"
