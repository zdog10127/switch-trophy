"""Listing the texts of a recording: grouped, timed, blank screens skipped."""

import numpy as np

from trofeus_detector.video_texts import clock, format_texts, read_video_texts


class ScriptOcr:
    """Returns the lines scripted for the frame's brightness (the frame index)."""

    def __init__(self, script):
        self.script = script

    def read_lines(self, image):
        return self.script.get(int(image[0, 0, 0]), [])

    def read(self, image):
        return "", 0.0


def frames(n, blank=()):
    for i in range(n):
        f = np.random.default_rng(i).integers(0, 255, (720, 1280, 3), dtype=np.uint8)
        f[0, 0] = i
        if i in blank:
            f = np.zeros_like(f)
        yield float(i), f


def line(text, h=20):
    return ((10, 10, 200, h), text, 0.95)


def test_groups_lines_and_counts_appearances():
    finish = [line("FINISH!", h=80)]
    script = {i: finish for i in (3, 4, 20)} | {i: [line("Lap 1/3"), line("Mushroom Cup")] for i in (1, 2, 10)}
    items = read_video_texts(frames(25), ScriptOcr(script))
    by = {s.key: s for s in items}
    assert by["finish"].times == [3.0, 20.0] and by["finish"].big  # 3 and 4 are one appearance
    assert by["mushroom cup"].times == [1.0, 10.0] and not by["mushroom cup"].big
    assert "lap 1 3" in by  # has letters
    assert [s.key for s in items][0] in ("lap 1 3", "mushroom cup")  # sorted by first appearance
    out = list(format_texts(items, search="cup"))
    assert len(out) == 2 and "Mushroom Cup" in out[0] and "0:01, 0:10" in out[0]


def test_skips_blank_screens_and_text_without_letters():
    script = {0: [line("LOADING TEXT")], 1: [line("12:34")]}
    items = read_video_texts(frames(3, blank={0}), ScriptOcr(script))
    assert items == []


def test_clock():
    assert clock(5) == "0:05" and clock(125) == "2:05" and clock(3725) == "1:02:05"
