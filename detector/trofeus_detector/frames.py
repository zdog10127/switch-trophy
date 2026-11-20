"""Frames of the capture card read by the hub in the browser (docs/DETECCAO.md, "Captura no hub").

The hub opens the card with getUserMedia and posts JPEGs to the local server; this source takes the newest
one. It speaks the same small interface as the OBS client, so the runner, the source guard, the calibrator
and the learner need no other change. OBS is only used, if configured, to save the Replay Buffer.
"""

from __future__ import annotations

import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

import cv2
import numpy as np

from .obs import ObsError

# Name used for the source in the guard and the logs when frames come from the hub.
BROWSER_SOURCE = "placa no hub"
# Virtual cameras show whatever another program sends (even a video file): never a capture card.
VIRTUAL = re.compile(r"virtual|obs|droidcam|snap camera|xsplit|manycam|\bndi\b|vcam|splitcam", re.I)
CACHE_S = 0.3  # one fetch serves the guard and the screenshot of the same tick


class NoFrames(ObsError):
    """The hub is not sending the card (closed, card busy in another program, unplugged)."""

    state = "no_frames"


def uses_browser(config: dict[str, Any]) -> bool:
    return config.get("frameSource", "browser") != "obs"


def source_name(config: dict[str, Any]) -> str:
    return BROWSER_SOURCE if uses_browser(config) else str(config.get("source", ""))


def _fetch_latest(server_url: str, timeout: float = 2.0) -> tuple[bytes, str] | None:
    req = urllib.request.Request(f"{server_url.rstrip('/')}/api/frames/latest")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if r.status == 204:
                return None
            label = urllib.parse.unquote(r.headers.get("x-device-label", ""))
            return r.read(), label
    except urllib.error.HTTPError as e:
        raise ObsError(f"servidor local respondeu {e.code} ao pedir a imagem da placa") from e
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise ObsError(f"servidor local indisponível: {e}") from e


class BrowserFrameSource:
    """Same interface as ObsClient, fed by the hub instead of OBS screenshots."""

    def __init__(
        self,
        server_url: str,
        config: dict[str, Any] | None = None,
        password: Callable[[], str] = lambda: "",
        fetch: Callable[[], tuple[bytes, str] | None] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.config = config or {}
        self._password = password
        self._fetch = fetch or (lambda: _fetch_latest(server_url))
        self._clock = clock
        self._cache: tuple[float, np.ndarray, str] | None = None

    def _latest(self) -> tuple[np.ndarray, str]:
        now = self._clock()
        if self._cache and now - self._cache[0] < CACHE_S:
            return self._cache[1], self._cache[2]
        got = self._fetch()
        if got is None:
            raise NoFrames(
                "O hub não está mandando a imagem da placa. Abra o hub, escolha a placa na tela Detector e "
                "deixe ele aberto (se a placa estiver em uso no OBS, tire a fonte dela de lá)."
            )
        jpeg, label = got
        img = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise NoFrames("O hub mandou uma imagem inválida")
        self._cache = (now, img, label)
        return img, label

    # ---- ObsApi ----
    def input_kind(self, name: str) -> str | None:
        _, label = self._latest()
        return "virtual_camera" if not label or VIRTUAL.search(label) else "browser_device"

    def input_settings(self, name: str) -> dict[str, Any]:
        _, label = self._latest()
        return {"device": label}

    def screenshot(self, name: str, width: int, height: int) -> np.ndarray:
        img, _ = self._latest()
        if img.shape[1] == width and img.shape[0] == height:
            return img.copy()
        interp = cv2.INTER_AREA if img.shape[1] > width else cv2.INTER_CUBIC
        return cv2.resize(img, (width, height), interpolation=interp)

    def on_scene_change(self, fn: Callable[[], None]) -> None:
        pass  # no OBS scenes here; the guard rechecks every 30 s

    def close(self) -> None:
        pass

    def save_replay(self, wait_s: float = 6.0) -> str:
        """The Replay Buffer still lives in OBS: a short connection only for that, when OBS is set up."""
        from .obs import ObsClient

        host = self.config.get("obsHost") or "127.0.0.1"
        client = ObsClient(host, int(self.config.get("obsPort", 4455)), self._password())
        try:
            return client.save_replay(wait_s)
        finally:
            client.close()
