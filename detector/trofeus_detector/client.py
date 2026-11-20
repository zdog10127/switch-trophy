"""Talks to the local server (packages/server). Standard library only."""

from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request
from typing import Any

import cv2
import numpy as np


class ServerError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def encode_frame(frame: np.ndarray, quality: int = 80) -> str:
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("não deu para codificar o frame")
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


class ServerClient:
    def __init__(self, base: str, timeout: float = 5.0):
        self.base = base.rstrip("/")
        self.timeout = timeout

    def _call(self, method: str, path: str, body: Any = None) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            f"{self.base}/api{path}",
            data=data,
            method=method,
            headers={"content-type": "application/json"} if data is not None else {},
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read()).get("error", e.reason)
            except Exception:  # noqa: BLE001
                msg = str(e.reason)
            raise ServerError(e.code, msg) from e
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            raise ServerError(0, f"servidor local indisponível: {e}") from e

    def config(self) -> dict[str, Any]:
        return self._call("GET", "/detector/config")

    def session(self) -> str | None:
        return self._call("GET", "/session").get("gameId")

    def detected(self, game_id: str, how: str, confidence: float, detail: str = "") -> dict[str, Any]:
        """Tells the server which game is on screen; it switches the active game if allowed."""
        return self._call(
            "POST", "/session/detected", {"gameId": game_id, "how": how, "confidence": confidence, "detail": detail[:120]}
        ) or {}

    def unlocked(self, game_id: str) -> set[str]:
        game = self._call("GET", f"/games/{game_id}")
        return {s["id"] for s in game["selos"] if s.get("unlock")}

    def report(self, state: str, message: str, **extra: Any) -> None:
        self._call("POST", "/detector/status", {"state": state, "message": message, **extra})

    def unlock(self, game_id: str, selo_id: str, confidence: float, frame: np.ndarray, via: str = "rule") -> None:
        self._call(
            "POST",
            "/unlocks",
            {
                "gameId": game_id, "seloId": selo_id, "source": "auto", "confidence": confidence,
                "proof": encode_frame(frame), "via": via,
            },
        )  # fmt: skip

    def ai_feedback(self, game_id: str) -> dict[str, int]:
        """Per selo: how many AI unlocks the player undid (the AI is stricter about those)."""
        return {k: int(v) for k, v in (self._call("GET", f"/detector/ai-feedback?gameId={game_id}") or {}).items()}

    def counter_add(self, game_id: str, selo_id: str, frame: np.ndarray | None = None) -> dict[str, Any]:
        """+1 on a selo's running total; the server unlocks it at the target (docs/DETECCAO.md, "Contadores")."""
        body: dict[str, Any] = {}
        if frame is not None:
            body["frame"] = encode_frame(frame)
        return self._call("POST", f"/counters/{game_id}/{selo_id}/add", body) or {}

    def unknown_title(self, title: str) -> dict[str, Any]:
        """A title with no pack showed on a menu: the server may create the pack (docs/DETECCAO.md)."""
        return self._call("POST", "/packs/unknown", {"title": title[:120]}) or {}

    def replay_queue(self) -> list[dict[str, Any]]:
        """Unlocks waiting for an OBS Replay Buffer clip."""
        return self._call("GET", "/detector/replay") or []

    def replay_result(self, unlock_id: int, ok: bool, **extra: Any) -> None:
        self._call("POST", f"/detector/replay/{unlock_id}", {"ok": ok, **extra})

    def learn_queue(self) -> list[dict[str, Any]]:
        """Selos unlocked by hand that the detector should try to learn."""
        return self._call("GET", "/detector/learn") or []

    def learn_result(self, item_id: int, ok: bool, **extra: Any) -> None:
        self._call("POST", f"/detector/learn/{item_id}", {"ok": ok, **extra})

    def candidate(self, game_id: str, selo_id: str, confidence: float, frame: np.ndarray) -> None:
        self._call(
            "POST",
            "/candidates",
            {"gameId": game_id, "seloId": selo_id, "confidence": confidence, "frame": encode_frame(frame)},
        )
