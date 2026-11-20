"""Evaluation of the AI on timed frames: truth file, scoring, the synthetic benchmark and the replay loop."""

from __future__ import annotations

import json

import numpy as np
import pytest

from trofeus_detector.bench import BENCH, make_bench
from trofeus_detector.evaluate import (
    Hit,
    Truth,
    format_table,
    load_truth,
    parse_time,
    run_pipeline,
    score,
    summarize,
)

from .conftest import selo


def test_parse_time_accepts_seconds_and_clock_formats():
    assert parse_time(75) == 75.0
    assert parse_time("75.5") == 75.5
    assert parse_time("1:15.5") == 75.5
    assert parse_time("1:02:03") == 3723.0
    with pytest.raises(ValueError):
        parse_time("1:2:3:4")


def test_load_truth_sorts_events_and_reads_the_options(tmp_path):
    f = tmp_path / "t.json"
    f.write_text(json.dumps({"game": "la", "tolerance": 7, "events": [{"t": "2:00", "selo": "b"}, {"t": 30, "selo": "a"}]}), "utf-8")
    t = load_truth(f)
    assert t.events == [(30.0, "a"), (120.0, "b")] and t.tolerance == 7.0 and t.game == "la"


def test_score_counts_hits_misses_and_false_alarms_inside_the_window():
    truth = Truth([(30.0, "a"), (100.0, "b"), (200.0, "c")], tolerance=10.0)
    hits = [
        Hit(33.0, "a", "ai", 0.9),  # right selo, 3 s after: counts
        Hit(150.0, "b", "ai", 0.9),  # right selo but far too late: a miss AND a false alarm
        Hit(60.0, "z", "ai", 0.9),  # never expected: a false alarm
        Hit(199.0, "c", "keywords", 0.9),  # 1 s early: still counts
    ]
    sc = score(truth, hits)
    assert (sc["tp"], sc["fp"], sc["fn"]) == (2, 2, 1)
    assert sc["precision"] == 0.5 and sc["recall"] == pytest.approx(2 / 3)
    assert [m["selo"] for m in sc["missed"]] == ["b"]
    assert sorted(f["selo"] for f in sc["false_positives"]) == ["b", "z"]
    assert sc["median_delay_s"] == pytest.approx(1.0)  # delays +3 and -1: the median of the two


def test_score_with_nothing_found_or_nothing_expected():
    assert score(Truth([(10.0, "a")]), [])["recall"] == 0.0
    sc = score(Truth([]), [Hit(5.0, "a", "ai", 0.9)])
    assert sc["precision"] == 0.0 and sc["recall"] is None


def test_the_benchmark_is_deterministic_and_its_truth_matches_the_frames():
    la = [selo(i, {"type": "manual"}) for i in ("espada-na-praia", "gancho", "primeiro-instrumento", "pena-voadora", "x")]
    f1, t1 = make_bench("la", la, fps=1.0, seed=3)
    f2, t2 = make_bench("la", la, fps=1.0, seed=3)
    assert t1.events == t2.events and len(f1) == len(f2)
    assert np.array_equal(f1[10][1], f2[10][1])
    assert sorted(s for _, s in t1.events) == sorted(["espada-na-praia", "gancho", "primeiro-instrumento", "pena-voadora"])
    assert all(0 <= t <= f1[-1][0] for t, _ in t1.events)
    assert f1[0][1].shape == (720, 1280, 3)
    assert set(BENCH) == {"la", "smo"}


def test_replay_loop_records_ai_hits_on_the_video_clock_and_scores_them():
    sel = [selo("gancho", {"type": "manual"}), selo("outro", {"type": "manual"})]
    sel[0]["name"], sel[0]["description"] = "Gancho", "Obtenha o gancho"
    frames, truth = make_bench("la", [selo(i, {"type": "manual"}) for i in ("gancho", "espada-na-praia")], fps=1.0, seed=1)
    when = dict((s, t) for t, s in truth.events)
    calls = []

    def ask(jpeg, system, prompt, schema=None):
        calls.append(jpeg is None)
        return json.dumps({"events": [{"selo": "Gancho", "confidence": 0.95, "quote": "you got the hookshot"}]})

    stats = run_pipeline(frames, sel, "Jogo", ask, None, interval=8.0)
    assert stats.calls == len(calls) and stats.calls > 3 and stats.video_seconds == pytest.approx(frames[-1][0])
    assert [h.selo_id for h in stats.hits] == ["gancho"]  # once: it is unlocked after the first hit
    row = summarize("fake", stats, score(truth, stats.hits))
    assert row["model"] == "fake" and row["calls"] == stats.calls and "gancho" in str(row["details"])
    assert row["tp"] + row["fp"] == 1
    assert "fake" in format_table([row])
    assert when["gancho"] >= 0
