"""Screen detectors (no AI): blank screens and text bands, on the benchmark's drawn game frames."""

from __future__ import annotations

import numpy as np

from trofeus_detector.bench import Scene, render
from trofeus_detector.screens import analyze, is_blank, text_band

NOISE = np.random.default_rng(0).normal(0, 6, (720, 1280, 3)).astype(np.float32)


def test_black_and_white_screens_are_blank_and_gameplay_is_not():
    assert is_blank(np.zeros((720, 1280, 3), np.uint8))
    assert is_blank(np.full((720, 1280, 3), 250, np.uint8))
    assert not is_blank(render(Scene("hud", []), 1.0, NOISE, 1, 1))


def test_a_banner_and_a_dialog_box_are_told_apart():
    banner = render(Scene("banner", ["YOU GOT THE HOOKSHOT!"]), 1.0, NOISE, 3, 7)
    dialog = render(Scene("dialog", ["Marin: Link, did you find", "your sword yet?"]), 1.0, NOISE, 4, 9)
    plain = render(Scene("hud", []), 1.0, NOISE, 5, 11)
    assert text_band(banner) == "banner"
    assert text_band(dialog) == "dialog"
    assert text_band(plain) is None
    assert analyze(np.zeros((720, 1280, 3), np.uint8)).blank


def test_the_ai_skips_blank_screens_and_looks_when_a_banner_appears():
    import json

    from trofeus_detector.ai_judge import AiJudge

    calls = []

    def ask(jpeg, system, prompt, schema=None):
        calls.append(jpeg is not None)
        return json.dumps({"events": []})

    t = [0.0]
    sel = [{"id": "a", "name": "A", "description": "Pegue o gancho", "rule": {"type": "manual"}}]
    j = AiJudge(sel, "Jogo", ask, interval=60.0, clock=lambda: t[0], inline=True)
    plain = render(Scene("hud", []), 1.0, NOISE, 5, 11)
    j.observe(plain, set())  # first look
    assert len(calls) == 1
    for i in range(3):  # a loading screen: nothing is sent
        t[0] = 5.0 + i
        j.observe(np.zeros((720, 1280, 3), np.uint8), set())
    assert len(calls) == 1
    t[0] = 10.0
    j.observe(render(Scene("banner", ["YOU GOT THE HOOKSHOT!"]), 10.0, NOISE, 3, 7), set())
    t[0] = 10.5
    j.observe(render(Scene("banner", ["YOU GOT THE HOOKSHOT!"]), 10.5, NOISE, 3, 7), set())
    assert len(calls) == 2  # the banner was looked at long before the 60 s interval
