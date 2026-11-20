"""Offline evaluation of the AI watcher on a recording (docs/DETECCAO.md, "Avaliar a IA").

Plays a video (or any list of timed frames) through the same pieces the detector uses (full-screen OCR, the AI's text
look, its image look) on a simulated clock, collects when each selo would have been awarded, and compares that with a
file of what really happened ("truth"). The result is precision, recall and delay per model, so a model or a prompt is
chosen by measuring, not by feel.

Truth file (JSON):
    {"game": "zelda-links-awakening",            # optional, can come from --pack
     "tolerance": 12,                              # seconds after the event in which a hit still counts (default 12)
     "events": [{"t": "1:23.5", "selo": "gancho"}, {"t": 301, "selo": "espada-na-praia"}]}
`t` is the moment the goal is completed, in seconds from the start of the video or "m:ss" / "h:mm:ss".
Every selo not listed is expected NOT to be awarded: an award of it is a false positive.
"""

from __future__ import annotations

import json
import re
import statistics
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator

import cv2
import numpy as np

from .ai_judge import AiJudge, make_verifier
from .keywords import BANNER_HEIGHT, KeywordWatcher

DEFAULT_TOLERANCE_S = 12.0
EARLY_S = 2.0  # a hit this much before the event still counts (the screen shows it a moment before the mark)


# ---- truth ----

def parse_time(v: Any) -> float:
    """Seconds from a number, "75.5", "1:15.5" or "1:02:03"."""
    if isinstance(v, (int, float)):
        return float(v)
    parts = str(v).strip().split(":")
    if not 1 <= len(parts) <= 3:
        raise ValueError(f"tempo inválido: {v!r}")
    secs = 0.0
    for p in parts:
        secs = secs * 60 + float(p)
    return secs


@dataclass
class Truth:
    events: list[tuple[float, str]]
    tolerance: float = DEFAULT_TOLERANCE_S
    game: str | None = None


def load_truth(path: Path) -> Truth:
    data = json.loads(Path(path).read_text("utf-8"))
    events = [(parse_time(e["t"]), str(e["selo"])) for e in data.get("events", [])]
    return Truth(sorted(events), float(data.get("tolerance", DEFAULT_TOLERANCE_S)), data.get("game"))


# ---- frames ----

def video_frames(path: Path, fps: float = 3.0, width: int = 1280) -> Iterator[tuple[float, np.ndarray]]:
    """(seconds, frame) at about `fps` frames per second, shrunk to `width` (what the OBS analysis size is)."""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise ValueError(f"não consegui abrir o vídeo: {path}")
    native = cap.get(cv2.CAP_PROP_FPS) or 30.0
    step = max(1, round(native / fps))
    i = 0
    try:
        while True:
            ok = cap.grab()
            if not ok:
                break
            if i % step == 0:
                ok, frame = cap.retrieve()
                if not ok:
                    break
                h, w = frame.shape[:2]
                if w > width:
                    frame = cv2.resize(frame, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)
                yield i / native, frame
            i += 1
    finally:
        cap.release()


# ---- running the pipeline ----

@dataclass
class Hit:
    t: float
    selo_id: str
    via: str
    confidence: float
    quote: str = ""


@dataclass
class RunStats:
    hits: list[Hit] = field(default_factory=list)
    calls: int = 0  # model calls (text and image)
    call_seconds: list[float] = field(default_factory=list)
    wall_seconds: float = 0.0
    frames: int = 0
    video_seconds: float = 0.0


def run_pipeline(
    frames: Iterable[tuple[float, np.ndarray]],
    selos: list[dict[str, Any]],
    title: str,
    ask: Callable[..., str],
    ocr_factory: Callable[[], Any] | None,
    interval: float = 8.0,
    keywords: bool = False,
    on_progress: Callable[[float], None] | None = None,
) -> RunStats:
    """The AI watcher (and, if asked, the keyword watcher) over timed frames, on a clock that follows the video."""
    stats = RunStats()
    now = [0.0]

    def timed_ask(jpeg, system, prompt, schema=None):
        started = time.monotonic()
        try:
            return ask(jpeg, system, prompt, schema)
        finally:
            stats.calls += 1
            stats.call_seconds.append(time.monotonic() - started)

    ai = AiJudge(
        selos, title, timed_ask, interval=interval, clock=lambda: now[0], inline=True,
        verify=make_verifier(ocr_factory) if ocr_factory else None,
    )  # fmt: skip

    def on_reading(reading) -> None:  # same as Runner._on_reading
        lines = [t for _, t, c in reading.lines if c >= 0.5]
        big = {t for (_, _, _, bh), t, c in reading.lines if c >= 0.5 and bh >= BANNER_HEIGHT * reading.height}
        ai.feed_text(lines, big)

    kw = None
    if ocr_factory is not None:
        kw = KeywordWatcher(
            selos if keywords else [], ocr_factory, clock=lambda: now[0], inline=True,
            always_read=True, on_reading=on_reading,
        )  # fmt: skip
    unlocked: set[str] = set()
    started = time.monotonic()
    for t, frame in frames:
        now[0] = t
        stats.frames += 1
        stats.video_seconds = t
        if kw is not None:
            for h in kw.observe(frame, unlocked):
                if h.selo_id not in unlocked:
                    unlocked.add(h.selo_id)
                    stats.hits.append(Hit(t, h.selo_id, "keywords", h.confidence, h.detail))
                    kw.confirm(h.selo_id)
        for h in ai.observe(frame, unlocked):
            if h.selo_id not in unlocked:
                unlocked.add(h.selo_id)
                stats.hits.append(Hit(t, h.selo_id, "ai", h.confidence, h.quote))
                ai.confirm(h.selo_id)
        if on_progress and stats.frames % 30 == 0:
            on_progress(t)
    stats.wall_seconds = time.monotonic() - started
    return stats


# ---- scoring ----

def score(truth: Truth, hits: list[Hit]) -> dict[str, Any]:
    """Matches hits to events: the same selo, from EARLY_S before to `tolerance` after the event."""
    used: set[int] = set()
    found, missed = [], []
    for t, selo in truth.events:
        best = None
        for i, h in enumerate(hits):
            if i in used or h.selo_id != selo:
                continue
            if t - EARLY_S <= h.t <= t + truth.tolerance and (best is None or h.t < hits[best].t):
                best = i
        if best is None:
            missed.append({"selo": selo, "t": t})
        else:
            used.add(best)
            found.append({"selo": selo, "t": t, "hit": hits[best].t, "delay": round(hits[best].t - t, 1), "via": hits[best].via})
    false_pos = [{"selo": h.selo_id, "t": h.t, "via": h.via, "quote": h.quote} for i, h in enumerate(hits) if i not in used]
    tp, fp, fn = len(found), len(false_pos), len(missed)
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    f1 = 2 * precision * recall / (precision + recall) if precision and recall else (0.0 if tp + fp and tp + fn else None)
    delays = [f["delay"] for f in found]
    return {
        "tp": tp, "fp": fp, "fn": fn,
        "precision": precision, "recall": recall, "f1": f1,
        "median_delay_s": statistics.median(delays) if delays else None,
        "found": found, "missed": missed, "false_positives": false_pos,
    }  # fmt: skip


def summarize(model: str, stats: RunStats, sc: dict[str, Any]) -> dict[str, Any]:
    calls = stats.call_seconds
    return {
        "model": model,
        **{k: sc[k] for k in ("tp", "fp", "fn", "precision", "recall", "f1", "median_delay_s")},
        "calls": stats.calls,
        "median_call_s": round(statistics.median(calls), 2) if calls else None,
        "wall_s": round(stats.wall_seconds, 1),
        "video_s": round(stats.video_seconds, 1),
        "details": {k: sc[k] for k in ("found", "missed", "false_positives")},
    }


def _pct(v: float | None) -> str:
    return "  -  " if v is None else f"{v * 100:4.0f}%"


def format_table(rows: list[dict[str, Any]]) -> str:
    """One line per model: how much it caught, how often it was wrong, how long it took."""
    head = f"{'modelo':28s} {'pegou':>7s} {'errou':>6s} {'precisão':>9s} {'recall':>7s} {'F1':>6s} {'atraso':>7s} {'chamadas':>9s} {'s/chamada':>10s}"
    out = [head, "-" * len(head)]
    for r in rows:
        total = r["tp"] + r["fn"]
        delay = "-" if r["median_delay_s"] is None else f"{r['median_delay_s']:.0f} s"
        call = "-" if r["median_call_s"] is None else f"{r['median_call_s']:.1f}"
        out.append(
            f"{r['model'][:28]:28s} {r['tp']:>3d}/{total:<3d} {r['fp']:>6d} {_pct(r['precision']):>9s} {_pct(r['recall']):>7s} "
            f"{_pct(r['f1']):>6s} {delay:>7s} {r['calls']:>9d} {call:>10s}"
        )
    return "\n".join(out)


def format_details(row: dict[str, Any]) -> str:
    d = row["details"]
    lines = [f"== {row['model']} =="]
    lines += [f"  pegou  {f['selo']} (esperado {f['t']:.0f} s, veio em {f['hit']:.0f} s, atraso {f['delay']:+.0f} s, {f['via']})" for f in d["found"]]
    lines += [f"  perdeu {m['selo']} (esperado em {m['t']:.0f} s)" for m in d["missed"]]
    lines += [f"  ERRO   {fp['selo']} em {fp['t']:.0f} s ({fp['via']}) {fp['quote']!r}" for fp in d["false_positives"]]
    return "\n".join(lines)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def result_json(rows: list[dict[str, Any]], meta: dict[str, Any]) -> str:
    return json.dumps({"meta": meta, "results": rows}, ensure_ascii=False, indent=1, default=asdict)
