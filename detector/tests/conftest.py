from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np
import pytest

PACK_RES = (1920, 1080)
REF_POS = (120, 880)  # where the "event" appears, in pack pixels


def make_ref() -> np.ndarray:
    """A distinctive original badge (no game art) used as the template reference."""
    ref = np.full((90, 180, 3), (40, 40, 40), np.uint8)
    cv2.rectangle(ref, (4, 4), (175, 85), (255, 255, 255), 3)
    cv2.circle(ref, (45, 45), 28, (0, 200, 255), -1)
    cv2.putText(ref, "OK", (90, 62), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (255, 255, 255), 3)
    return ref


def make_frame(with_event: bool, seed: int = 0) -> np.ndarray:
    """A 1920×1080 'gameplay' frame scaled to 1280×720, like OBS screenshots."""
    rng = np.random.default_rng(seed)
    base = np.linspace(30, 160, PACK_RES[0], dtype=np.float32)[None, :, None]
    frame = np.repeat(np.repeat(base, PACK_RES[1], axis=0), 3, axis=2)
    frame = (frame + rng.normal(0, 12, frame.shape)).clip(0, 255).astype(np.uint8)
    cv2.circle(frame, (1400, 400), 180, (90, 140, 60), -1)
    if with_event:
        ref = make_ref()
        x, y = REF_POS
        frame[y : y + ref.shape[0], x : x + ref.shape[1]] = ref
    return cv2.resize(frame, (1280, 720), interpolation=cv2.INTER_AREA)


@pytest.fixture
def pack_dir(tmp_path: Path) -> Callable[..., Path]:
    """Writes packs/<id>/pack.json (+ refs/) with the given selos and returns the packs dir."""

    def build(selos: list[dict[str, Any]], game_id: str = "teste") -> Path:
        d = tmp_path / "packs" / game_id
        (d / "refs").mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(d / "refs" / "evento.png"), make_ref())
        pack = {
            "id": game_id,
            "title": "Jogo de Teste",
            "platform": "Switch",
            "version": 1,
            "theme": "campo",
            "resolution": list(PACK_RES),
            "crown": {"id": "coroa", "name": "Coroa"},
            "selos": selos,
        }
        (d / "pack.json").write_text(json.dumps(pack), "utf-8")
        return tmp_path / "packs"

    return build


def selo(sid: str, rule: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": sid,
        "name": sid.title(),
        "description": "teste",
        "rarity": "comum",
        "category": "historia",
        "glyph": "estrela",
        "rule": rule,
    }


TEMPLATE_RULE = {"type": "template", "ref": "refs/evento.png", "region": [60, 820, 360, 220]}


class FakeObs:
    def __init__(self, kind: str | None = "dshow_input", device: str = "usb-capture-1"):
        self.kind = kind
        self.device = device
        self.frames: list[np.ndarray] = []
        self.screenshots = 0
        self.fail: Exception | None = None
        self.scene_cb: Callable[[], None] | None = None
        self.replay_path: str | None = "C:/Videos/Replay 2026-11-19.mkv"
        self.replays = 0

    def save_replay(self, wait_s: float = 6.0) -> str:
        from trofeus_detector.obs import ObsError

        self.replays += 1
        if self.replay_path is None:
            raise ObsError("O Replay Buffer está desligado no OBS")
        return self.replay_path

    def input_kind(self, name: str) -> str | None:
        if self.fail:
            raise self.fail
        return self.kind

    def input_settings(self, name: str) -> dict[str, Any]:
        return {"video_device_id": self.device}

    def screenshot(self, name: str, width: int, height: int) -> np.ndarray:
        if self.fail:
            raise self.fail
        self.screenshots += 1
        return self.frames.pop(0) if len(self.frames) > 1 else self.frames[0]

    def on_scene_change(self, fn: Callable[[], None]) -> None:
        self.scene_cb = fn

    def close(self) -> None:
        pass


class FakeServer:
    def __init__(self, game_id: str | None = "teste", source: str = "Placa"):
        self.game_id = game_id
        self.cfg = {"obsHost": "127.0.0.1", "obsPort": 4455, "source": source, "fps": 3}
        self.reports: list[tuple[str, str]] = []
        self.unlocks: list[tuple[str, float]] = []
        self.candidates: list[tuple[str, float]] = []
        self.already: set[str] = set()
        self.learn_items: list[dict[str, Any]] = []
        self.learn_results: list[dict[str, Any]] = []
        self.detections: list[tuple[str, str]] = []
        self.auto_game = True
        self.vias: list[str] = []
        self.unknown: list[str] = []
        self.replay_items: list[dict[str, Any]] = []
        self.replay_results: list[dict[str, Any]] = []
        self.counts: dict[str, int] = {}
        self.targets: dict[str, int] = {}

    def ai_feedback(self, game_id: str) -> dict[str, int]:
        return dict(getattr(self, "feedback", {}))

    def counter_add(self, game_id: str, selo_id: str, frame: Any = None) -> dict[str, Any]:
        self.counts[selo_id] = self.counts.get(selo_id, 0) + 1
        target = self.targets.get(selo_id, 100)
        return {"count": self.counts[selo_id], "target": target, "reached": self.counts[selo_id] >= target}

    def config(self) -> dict[str, Any]:
        return self.cfg

    def session(self) -> str | None:
        return self.game_id

    def unlocked(self, game_id: str) -> set[str]:
        return set(self.already)

    def detected(self, game_id: str, how: str, confidence: float, detail: str = "") -> dict[str, Any]:
        self.detections.append((game_id, how))
        if not self.auto_game:
            return {"switched": False, "reason": "desligado"}
        self.game_id = game_id
        return {"switched": True}

    def report(self, state: str, message: str, **extra: Any) -> None:
        self.reports.append((state, message))

    def unlock(self, game_id: str, selo_id: str, confidence: float, frame: np.ndarray, via: str = "rule") -> None:
        self.unlocks.append((selo_id, confidence))
        self.vias.append(via)

    def unknown_title(self, title: str) -> dict[str, Any]:
        self.unknown.append(title)
        return {"action": "suggested"}

    def replay_queue(self) -> list[dict[str, Any]]:
        items, self.replay_items = self.replay_items, []
        return items

    def replay_result(self, unlock_id: int, ok: bool, **extra: Any) -> None:
        self.replay_results.append({"unlockId": unlock_id, "ok": ok, **extra})

    def learn_queue(self) -> list[dict[str, Any]]:
        items, self.learn_items = self.learn_items, []
        return items

    def learn_result(self, item_id: int, ok: bool, **extra: Any) -> None:
        self.learn_results.append({"id": item_id, "ok": ok, **extra})

    def candidate(self, game_id: str, selo_id: str, confidence: float, frame: np.ndarray) -> None:
        self.candidates.append((selo_id, confidence))
