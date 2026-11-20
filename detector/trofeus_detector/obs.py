"""OBS access through obs-websocket v5, and the capture-card-only source guard (docs/DETECCAO.md)."""

from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Any, Callable, Protocol

import cv2
import numpy as np

# Only real capture devices are accepted. Anything else (video files, browser, window or
# screen capture, game capture...) pauses detection.
# "browser_device" is the card opened by the hub itself (frames.py), never a virtual camera.
ACCEPTED_KINDS = {"dshow_input", "av_capture_input", "v4l2_input", "browser_device"}

# Settings key that identifies the physical device, per input kind.
DEVICE_KEYS = {
    "dshow_input": "video_device_id",
    "av_capture_input": "device",
    "v4l2_input": "device_id",
    "browser_device": "device",
}

ANALYSIS_SIZE = (1280, 720)


class ObsError(Exception):
    """OBS is unreachable, rejected the password, or a request failed."""


class ObsApi(Protocol):
    def input_kind(self, name: str) -> str | None: ...
    def input_settings(self, name: str) -> dict[str, Any]: ...
    def screenshot(self, name: str, width: int, height: int) -> np.ndarray: ...
    def on_scene_change(self, fn: Callable[[], None]) -> None: ...
    def close(self) -> None: ...


def decode_image(data: str) -> np.ndarray:
    """Decodes "data:image/jpg;base64,..." (or bare base64) into a BGR image."""
    b64 = data.split(",", 1)[1] if data.startswith("data:") else data
    buf = np.frombuffer(base64.b64decode(b64), dtype=np.uint8)
    img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if img is None:
        raise ObsError("OBS devolveu uma imagem inválida")
    return img


class ObsClient:
    """Thin wrapper over obsws_python so the rest of the code never imports it directly."""

    def __init__(self, host: str, port: int, password: str, timeout: float = 3.0):
        import obsws_python as obs  # imported lazily: tests use a fake client

        self._obs = obs
        self._host, self._port, self._password = host, port, password
        try:
            self._req = obs.ReqClient(host=host, port=port, password=password, timeout=timeout)
        except Exception as e:  # noqa: BLE001 - library raises many unrelated types
            raise ObsError(_describe(e)) from e
        self._events: Any = None

    def input_kind(self, name: str) -> str | None:
        try:
            inputs = self._req.get_input_list().inputs
        except Exception as e:  # noqa: BLE001
            raise ObsError(_describe(e)) from e
        for i in inputs:
            if i.get("inputName") == name:
                return i.get("inputKind") or i.get("unversionedInputKind")
        return None

    def input_settings(self, name: str) -> dict[str, Any]:
        try:
            return dict(self._req.get_input_settings(name).input_settings or {})
        except Exception as e:  # noqa: BLE001
            raise ObsError(_describe(e)) from e

    def screenshot(self, name: str, width: int, height: int) -> np.ndarray:
        try:
            r = self._req.get_source_screenshot(name, "jpg", width, height, 80)
        except Exception as e:  # noqa: BLE001
            raise ObsError(_describe(e)) from e
        return decode_image(r.image_data)

    def save_replay(self, wait_s: float = 6.0) -> str:
        """SaveReplayBuffer and the file OBS wrote (docs/DETECCAO.md, "Clipe do selo").

        Runs on its own connection: it is called from a worker thread while the main loop keeps taking
        screenshots, and one obs-websocket client must not be shared between threads.
        """
        import time

        try:
            req = self._obs.ReqClient(host=self._host, port=self._port, password=self._password, timeout=3.0)
        except Exception as e:  # noqa: BLE001
            raise ObsError(_describe(e)) from e
        try:
            try:
                active = bool(req.get_replay_buffer_status().output_active)
            except Exception as e:  # noqa: BLE001
                raise ObsError(_describe(e)) from e
            if not active:
                raise ObsError("O Replay Buffer está desligado no OBS (Controles → Iniciar Replay Buffer)")

            def last() -> str | None:
                try:
                    return req.get_last_replay_buffer_replay().saved_replay_path or None
                except Exception:  # noqa: BLE001 - OBS answers an error before the first save
                    return None

            before = last()
            try:
                req.save_replay_buffer()
            except Exception as e:  # noqa: BLE001
                raise ObsError(_describe(e)) from e
            deadline = time.monotonic() + wait_s
            while time.monotonic() < deadline:  # the file is written asynchronously
                path = last()
                if path and path != before:
                    return path
                time.sleep(0.25)
            raise ObsError("O OBS não disse onde salvou o replay")
        finally:
            try:
                req.disconnect()
            except Exception:  # noqa: BLE001
                pass

    def on_scene_change(self, fn: Callable[[], None]) -> None:
        try:
            self._events = self._obs.EventClient(host=self._host, port=self._port, password=self._password)

            def on_current_program_scene_changed(_data: Any) -> None:
                fn()

            self._events.callback.register(on_current_program_scene_changed)
        except Exception:  # noqa: BLE001 - scene events are a bonus; the 30 s check still runs
            self._events = None

    def close(self) -> None:
        for c in (self._events, self._req):
            try:
                if c is not None:
                    c.disconnect()
            except Exception:  # noqa: BLE001
                pass


def _describe(e: Exception) -> str:
    text = str(e) or e.__class__.__name__
    low = text.lower()
    if "refused" in low or "10061" in low:
        return "OBS não respondeu. Ele está aberto e com o obs-websocket ligado (Ferramentas → Configurações do WebSocket)?"
    if "auth" in low or "password" in low or "4009" in low:
        return "Senha do obs-websocket incorreta"
    if "timed out" in low or "timeout" in low:
        return "OBS demorou para responder"
    if "600" in low and "not found" in low:
        return "Fonte não encontrada no OBS"
    return text


@dataclass
class GuardResult:
    ok: bool
    state: str  # "running" | "invalid_source" | "paused"
    message: str
    kind: str | None = None
    device: str | None = None


class SourceGuard:
    """Checks that the configured OBS input really is a capture card before frames are used."""

    def __init__(self, obs: ObsApi, source: str):
        self.obs = obs
        self.source = source
        self.device: str | None = None
        self.device_changed = False

    def check(self) -> GuardResult:
        if not self.source:
            return GuardResult(False, "paused", "Escolha a fonte da placa de captura na tela Detector do hub")
        kind = self.obs.input_kind(self.source)
        if kind is None:
            return GuardResult(False, "invalid_source", f'Fonte "{self.source}" não existe no OBS')
        if kind == "virtual_camera":
            return GuardResult(
                False,
                "invalid_source",
                "Fonte inválida: o hub está mandando uma câmera virtual, não a placa. Escolha a placa de captura na tela Detector.",
                kind=kind,
            )
        if kind not in ACCEPTED_KINDS:
            return GuardResult(
                False,
                "invalid_source",
                f'Fonte inválida: "{self.source}" é do tipo {kind}. Só dispositivo de captura de vídeo é aceito.',
                kind=kind,
            )
        settings = self.obs.input_settings(self.source)
        device = str(settings.get(DEVICE_KEYS[kind], "") or "") or None
        self.device_changed = self.device is not None and device != self.device
        self.device = device
        msg = "Lendo a placa de captura"
        if self.device_changed:
            msg = "Atenção: o dispositivo da fonte mudou desde a última checagem"
        return GuardResult(True, "running", msg, kind=kind, device=device)
