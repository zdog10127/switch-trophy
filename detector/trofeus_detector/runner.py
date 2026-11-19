"""Main loop: OBS frames → source guard → rules → POST unlock or candidate."""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .client import ServerClient, ServerError
from .engine import Engine
from .identify import GameIdentifier, Identified
from .obs import ANALYSIS_SIZE, ObsApi, ObsError, SourceGuard
from .packs import find_pack
from .calibrate import CalibrationError, save_text_rule
from .learn import FrameBuffer, propose_text_rule
from .rules import OcrReader

log = logging.getLogger("trofeus.runner")

GUARD_EVERY_S = 30.0
SESSION_EVERY_S = 2.0
UNLOCKED_EVERY_S = 10.0
HEARTBEAT_EVERY_S = 10.0
RECONNECT_S = 5.0


@dataclass
class Status:
    state: str
    message: str
    kind: str | None = None
    device: str | None = None


class Runner:
    """One detector session. `tick()` does a single iteration so tests can drive it frame by frame."""

    def __init__(
        self,
        server: ServerClient,
        packs_dir: Path,
        connect_obs: Callable[[dict], ObsApi],
        ocr_factory: Callable[[], OcrReader | None] = lambda: None,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], float] = time.time,
        learn_inline: bool = False,
    ):
        self.server = server
        self.packs_dir = packs_dir
        self.connect_obs = connect_obs
        self.ocr_factory = ocr_factory
        self._ocr: OcrReader | None = None
        self._ocr_tried = False
        self.clock = clock
        self.config = server.config()
        self.fps = max(1, min(6, int(self.config.get("fps", 3))))
        self.obs: ObsApi | None = None
        self.guard: SourceGuard | None = None
        self.guard_ok = False
        self._guard_status = Status("paused", "Checando a fonte do OBS…")
        self.recheck = threading.Event()
        self.game_id: str | None = None
        self.engine: Engine | None = None
        self._pack_mtime = 0.0
        self.unlocked: set[str] = set()
        self._next = {"guard": 0.0, "session": 0.0, "unlocked": 0.0, "heartbeat": 0.0, "reconnect": 0.0}
        self._last_status: Status | None = None
        # learning by marking (docs/DETECCAO.md)
        self.learn_enabled = bool(self.config.get("learn", True))
        self.buffer = FrameBuffer(clock=wall_clock)
        self.learn_inline = learn_inline
        self._learner: threading.Thread | None = None
        self._learn_reader: OcrReader | None = None
        self._learn_reader_tried = False
        # identify the game from its menu (docs/DETECCAO.md, "Identificar o jogo")
        self.identifier: GameIdentifier | None = None
        if self.config.get("autoGame", True):
            self.identifier = GameIdentifier(packs_dir, ocr_factory, clock=clock, inline=learn_inline)

    # ---- status ----
    def _report(self, st: Status, force: bool = False) -> None:
        now = self.clock()
        changed = self._last_status != st
        if not (changed or force or now >= self._next["heartbeat"]):
            return
        self._next["heartbeat"] = now + HEARTBEAT_EVERY_S
        if changed:
            log.info("[%s] %s", st.state, st.message)
        self._last_status = st
        try:
            self.server.report(st.state, st.message, sourceKind=st.kind, device=st.device, fps=self.fps)
        except ServerError as e:
            log.warning("não deu para avisar o servidor: %s", e)

    # ---- OBS ----
    def _ensure_obs(self) -> bool:
        if self.obs is not None:
            return True
        now = self.clock()
        if now < self._next["reconnect"]:
            return False
        self._next["reconnect"] = now + RECONNECT_S
        try:
            self.obs = self.connect_obs(self.config)
        except ObsError as e:
            self._report(Status("obs_disconnected", str(e)))
            return False
        self.guard = SourceGuard(self.obs, self.config.get("source", ""))
        self.obs.on_scene_change(self.recheck.set)
        self._next["guard"] = 0.0
        log.info("conectado ao OBS em %s:%s", self.config.get("obsHost"), self.config.get("obsPort"))
        return True

    def _drop_obs(self, reason: str) -> None:
        if self.obs is not None:
            self.obs.close()
        self.obs, self.guard, self.guard_ok = None, None, False
        self._report(Status("obs_disconnected", reason))

    def _check_source(self) -> None:
        assert self.guard is not None
        now = self.clock()
        if not (self.recheck.is_set() or now >= self._next["guard"]):
            return
        self.recheck.clear()
        self._next["guard"] = now + GUARD_EVERY_S
        r = self.guard.check()
        self.guard_ok = r.ok
        self._guard_status = Status(r.state, r.message, r.kind, r.device)

    # ---- game ----
    def _ocr_reader(self) -> OcrReader | None:
        if not self._ocr_tried:
            self._ocr_tried = True
            try:
                self._ocr = self.ocr_factory()
            except Exception as e:  # noqa: BLE001
                log.warning("OCR indisponível: %s", e)
        return self._ocr

    def _sync_game(self) -> None:
        now = self.clock()
        if now >= self._next["session"]:
            self._next["session"] = now + SESSION_EVERY_S
            gid = self.server.session()
            changed_on_disk = self.engine is not None and self._mtime(self.engine.pack) != self._pack_mtime
            if changed_on_disk:
                log.info("pack alterado no disco (calibrador): recarregando regras")
            if gid != self.game_id or changed_on_disk:
                self.game_id = gid
                self.engine = None
                self._next["unlocked"] = 0.0
                if gid:
                    pack = find_pack(self.packs_dir, gid)
                    if pack is None:
                        log.warning("pack %s não encontrado em %s", gid, self.packs_dir)
                    else:
                        needs_ocr = any(s["rule"]["type"] in ("counter", "ocr") for s in pack.selos)
                        self.engine = Engine(pack, self._ocr_reader() if needs_ocr else None, clock=self.clock)
                        self._pack_mtime = self._mtime(pack)
                        for p in self.engine.problems:
                            log.warning("regra ignorada: %s", p)
                        log.info("jogo ativo: %s (%d selos automáticos)", pack.title, self.engine.automatic)
            if self.learn_enabled:
                self._poll_learn()
        if self.game_id and now >= self._next["unlocked"]:
            self._next["unlocked"] = now + UNLOCKED_EVERY_S
            self.unlocked = self.server.unlocked(self.game_id)

    def _identify(self, frame) -> None:
        if self.identifier is None:
            return
        hit: Identified | None = self.identifier.observe(frame)
        if hit is None or hit.game_id == self.game_id:
            return
        try:
            r = self.server.detected(hit.game_id, hit.how, hit.score, hit.detail)
        except ServerError as e:
            log.warning("não deu para avisar que o jogo é %s: %s", hit.title, e)
            return
        if r.get("switched"):
            log.info("jogo identificado: %s (%s, %.2f, %s)", hit.title, hit.how, hit.score, hit.detail)
            self._next["session"] = 0.0  # pick the new pack up on the next tick
        else:
            log.info("vi o menu de %s, mas o jogo não foi trocado: %s", hit.title, r.get("reason", ""))

    # ---- learning by marking ----
    def _poll_learn(self) -> None:
        if self._learner is not None and self._learner.is_alive():
            return
        for item in self.server.learn_queue():
            if item.get("gameId") != self.game_id or self.engine is None:
                self._learn_result(item, False, reason="o selo é de outro jogo que não o ativo")
                continue
            if self.learn_inline:
                self._learn(item)
            else:
                self._learner = threading.Thread(target=self._learn, args=(item,), daemon=True)
                self._learner.start()
            return  # one at a time

    def _reader_for_learning(self) -> OcrReader | None:
        # A separate OCR instance: the learner runs in its own thread.
        if not self._learn_reader_tried:
            self._learn_reader_tried = True
            try:
                self._learn_reader = self.ocr_factory()
            except Exception as e:  # noqa: BLE001
                log.warning("OCR indisponível para aprender: %s", e)
        return self._learn_reader

    def _learn(self, item: dict) -> None:
        from datetime import datetime

        reader = self._reader_for_learning()
        engine = self.engine
        if reader is None or not hasattr(reader, "read_lines") or engine is None:
            self._learn_result(item, False, reason="OCR indisponível: rode pnpm detector:setup")
            return
        try:
            at = datetime.fromisoformat(str(item["unlockedAt"]).replace("Z", "+00:00")).timestamp()
        except (KeyError, ValueError):
            self._learn_result(item, False, reason="horário inválido")
            return
        frames = self.buffer.snapshot()
        if len(frames) < 3:
            self._learn_result(item, False, reason="o detector ainda não tinha imagens desse momento")
            return
        try:
            prop = propose_text_rule(frames, at, reader.read_lines, engine.pack.resolution)  # type: ignore[attr-defined]
        except Exception as e:  # noqa: BLE001
            log.warning("aprendizado falhou: %s", e)
            self._learn_result(item, False, reason="erro ao ler a tela")
            return
        if prop is None:
            self._learn_result(item, False, reason="não achei um texto novo na tela perto desse momento")
            return
        try:
            rule = save_text_rule(
                self.packs_dir, item["gameId"], item["seloId"], tuple(prop.region), [prop.text],
                learned=True, only_if_manual=True,
            )  # fmt: skip
        except CalibrationError as e:
            self._learn_result(item, False, reason=str(e))
            return
        if rule is None:
            self._learn_result(item, False, reason="o selo já tem uma regra feita à mão")
            return
        log.info('aprendi o selo %s pelo texto "%s" em %s', item["seloId"], prop.text, prop.region)
        self._learn_result(item, True, text=prop.text, region=prop.region)

    def _learn_result(self, item: dict, ok: bool, **extra) -> None:
        try:
            self.server.learn_result(item["id"], ok, **extra)
        except ServerError as e:
            log.warning("não deu para avisar o servidor do aprendizado: %s", e)

    @staticmethod
    def _mtime(pack) -> float:
        try:
            return (pack.dir / "pack.json").stat().st_mtime
        except OSError:
            return 0.0

    # ---- one iteration ----
    def tick(self) -> None:
        try:
            self._sync_game()
        except ServerError as e:
            log.warning("servidor: %s", e)
            return
        if not self._ensure_obs():
            return
        try:
            self._check_source()
            if not self.guard_ok:
                # Wrong source: no frames are read and nothing unlocks. Manual keeps working.
                self._report(self._guard_status)
                return
            if not self.game_id and self.identifier is None:
                self._report(Status("no_game", "Escolha o jogo ativo no hub ou no painel", self._guard_status.kind, self._guard_status.device))
                return
            frame = self.obs.screenshot(self.guard.source, *ANALYSIS_SIZE)  # type: ignore[union-attr]
        except ObsError as e:
            self._drop_obs(str(e))
            return
        self._identify(frame)
        if not self.game_id:
            msg = "Abra o jogo ou o menu do Switch: eu reconheço o jogo sozinho (ou escolha no hub)"
            self._report(Status("no_game", msg, self._guard_status.kind, self._guard_status.device))
            return
        if self.learn_enabled:
            self.buffer.add(frame)
        if self.engine is None or self.engine.automatic == 0:
            msg = (
                "Nenhuma regra automática ainda: cole selos à mão e eu aprendo o que aparece na tela"
                if self.learn_enabled
                else "Nenhuma regra automática neste jogo: só manual por enquanto"
            )
            self._report(Status("running", msg, self._guard_status.kind, self._guard_status.device))
            return
        self._report(self._guard_status)

        for d in self.engine.step(frame, self.unlocked):
            try:
                if d.kind == "unlock":
                    self.server.unlock(self.game_id, d.selo_id, d.confidence, frame)
                    self.unlocked.add(d.selo_id)
                    log.info("selo %s desbloqueado (%.2f, %s)", d.selo_id, d.confidence, d.detail)
                else:
                    self.server.candidate(self.game_id, d.selo_id, d.confidence, frame)
                    log.info("candidato %s enviado ao painel (%.2f, %s)", d.selo_id, d.confidence, d.detail)
            except ServerError as e:
                if e.status == 409:  # unlocked meanwhile (e.g. manually)
                    self.unlocked.add(d.selo_id)
                else:
                    log.warning("não deu para enviar %s: %s", d.selo_id, e)

    def run_forever(self, stop: threading.Event) -> None:
        period = 1.0 / self.fps
        while not stop.is_set():
            started = time.monotonic()
            self.tick()
            stop.wait(max(0.0, period - (time.monotonic() - started)))
        if self.obs is not None:
            self.obs.close()
