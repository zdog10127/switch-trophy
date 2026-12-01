"""Main loop: OBS frames → source guard → rules → POST unlock or candidate."""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .client import ServerClient, ServerError
from .engine import Decision, Engine
from .identify import GameIdentifier, Identified
from .obs import ANALYSIS_SIZE, ObsApi, ObsError, SourceGuard
from .packs import find_pack
from .calibrate import CalibrationError, save_learned_image_rule, save_text_rule
from .learn import FrameBuffer, propose_image_rule, propose_text_rule
from .keywords import BANNER_HEIGHT, DEFAULT_COMPLETION_TERMS, DEFAULT_INTERVAL_S, KeywordWatcher
from .counters import CounterWatcher
from .sequences import SeqHit, SequenceWatcher
from .ai_judge import DEFAULT_INTERVAL_S as AI_INTERVAL_S, AiJudge, make_ask, make_confirmer, make_verifier
from .frames import source_name
from .rules import OcrReader

log = logging.getLogger("trofeus.runner")

GUARD_EVERY_S = 30.0
SESSION_EVERY_S = 2.0
UNLOCKED_EVERY_S = 10.0
HEARTBEAT_EVERY_S = 10.0
RECONNECT_S = 5.0
# The pop-up is part of the OBS program output: wait for it before saving the Replay Buffer.
REPLAY_DELAY_S = 4.0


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
        # full-screen keywords (docs/DETECCAO.md, "Palavras-chave na tela inteira")
        self.keywords_enabled = bool(self.config.get("keywords", True))
        self.keywords: KeywordWatcher | None = None
        # AI watcher: a vision model judges the frames (docs/DETECCAO.md, "IA assiste")
        self.ai_enabled = bool(self.config.get("aiJudge", False))
        self.ai: AiJudge | None = None
        # running totals counted from the on-screen text (docs/DETECCAO.md, "Contadores")
        self.counters: CounterWatcher | None = None
        self.sequences: SequenceWatcher | None = None
        self._seq_hits: list[SeqHit] = []
        self._frame_now = None
        self._ai_warned = False
        # Replay Buffer clips (docs/DETECCAO.md, "Clipe do selo")
        self.replay_enabled = bool(self.config.get("autoSaveReplay", False))
        self._replays: list[dict] = []
        self._replayer: threading.Thread | None = None
        self.wall_clock = wall_clock
        self._unknown_thread: threading.Thread | None = None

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
            self._report(Status(getattr(e, "state", "obs_disconnected"), str(e)))
            return False
        self.guard = SourceGuard(self.obs, source_name(self.config))
        self.obs.on_scene_change(self.recheck.set)
        self._next["guard"] = 0.0
        if source_name(self.config) == self.config.get("source", ""):
            log.info("conectado ao OBS em %s:%s", self.config.get("obsHost"), self.config.get("obsPort"))
        else:
            log.info("lendo a placa pelo hub (o OBS fica só com o overlay)")
        return True

    def _drop_obs(self, reason: str, state: str = "obs_disconnected") -> None:
        if self.obs is not None:
            self.obs.close()
        self.obs, self.guard, self.guard_ok = None, None, False
        self._report(Status(state, reason))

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
                self.keywords = None
                self.ai = None
                self.counters = None
                self.sequences = None
                self._seq_hits = []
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
                        self._make_ai(pack)
                        self._make_counters(pack)
                        self._make_sequences(pack)
                        self._make_keywords(pack)
                        log.info("jogo ativo: %s (%d selos automáticos)", pack.title, self.engine.automatic)
            if self.learn_enabled:
                self._poll_learn()
            if self.replay_enabled:
                self._poll_replay()
        if self.game_id and now >= self._next["unlocked"]:
            self._next["unlocked"] = now + UNLOCKED_EVERY_S
            self.unlocked = self.server.unlocked(self.game_id)
            if self.ai is not None:
                try:
                    self.ai.negatives = self.server.ai_feedback(self.game_id)
                except ServerError:
                    pass  # an older server without the route: no lessons, nothing else changes

    def _make_keywords(self, pack) -> None:
        """The full-screen reading feeds three things: keywords, counters and the AI's text path."""
        has_kw = self.keywords_enabled and any(s.get("keywords") for s in pack.selos)
        shares_text = self.ai is not None or self.counters is not None or self.sequences is not None
        if not has_kw and not shares_text:
            return
        terms = tuple(self.config.get("completionTerms") or DEFAULT_COMPLETION_TERMS)
        interval = float(self.config.get("keywordInterval") or DEFAULT_INTERVAL_S)
        self.keywords = KeywordWatcher(
            pack.selos if has_kw else [], self.ocr_factory, terms=terms, interval=max(0.5, min(10.0, interval)),
            clock=self.clock, inline=self.learn_inline, always_read=shares_text, on_reading=self._on_reading,
        )  # fmt: skip
        log.info(
            "leitura da tela inteira: %d selos com palavras-chave, %s, a cada %.1f s",
            self.keywords.count,
            "alimenta contadores, sequências e IA" if shares_text else "só palavras-chave",
            self.keywords.interval,
        )

    def _make_counters(self, pack) -> None:
        w = CounterWatcher(pack.selos, clock=self.clock)
        if w.count:
            self.counters = w
            log.info("contadores: %d selo(s) contados pelo texto da tela", w.count)

    def _make_sequences(self, pack) -> None:
        w = SequenceWatcher(pack.selos, pack.resolution, clock=self.clock)
        for p in w.problems:
            log.warning("sequência ignorada: %s", p)
        if w.count:
            self.sequences = w
            log.info("sequências: %d selo(s) por textos em ordem", w.count)

    def _on_reading(self, reading) -> None:
        """A full-screen reading finished: counters tick, sequences advance and the AI gets the new text."""
        lines = [t for _, t, c in reading.lines if c >= 0.5]
        if self.ai is not None:
            big = {t for (_, _, _, bh), t, c in reading.lines if c >= 0.5 and bh >= BANNER_HEIGHT * reading.height}
            self.ai.feed_text(lines, big)
        if self.counters is not None:
            for sid in self.counters.feed(reading.text, self.unlocked):
                self._counter_tick(sid)
        if self.sequences is not None:
            self._seq_hits += self.sequences.feed(reading.lines, reading.height, self.unlocked)

    def _counter_tick(self, selo_id: str) -> None:
        if not self.game_id:
            return
        try:
            r = self.server.counter_add(self.game_id, selo_id, self._frame_now)
        except ServerError as e:
            log.warning("contador de %s: %s", selo_id, e)
            return
        log.info("contador de %s: %s/%s", selo_id, r.get("count"), r.get("target"))
        if r.get("reached") or r.get("alreadyUnlocked"):
            self.unlocked.add(selo_id)

    def _make_ai(self, pack) -> None:
        if not self.ai_enabled:
            return
        provider = str(self.config.get("aiProvider") or "anthropic")
        ask, info = make_ask(provider, str(self.config.get("aiModel") or ""))
        if ask is None:
            if not self._ai_warned:
                self._ai_warned = True
                log.warning("IA assiste ligada, mas indisponível: %s", info)
            return
        interval = float(self.config.get("aiInterval") or AI_INTERVAL_S)
        self.ai = AiJudge(
            pack.selos, pack.title, ask, interval=max(3.0, min(120.0, interval)), clock=self.clock, inline=self.learn_inline,
            verify=make_verifier(self.ocr_factory),
        )  # fmt: skip
        if self.config.get("aiConfirm", False):
            key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
            if key:
                self.ai.confirm_hit = make_confirmer(key)
                log.info("IA assiste: a nuvem (Claude) confere cada selo antes de colar; só nesses momentos o quadro sai deste PC")
            else:
                log.warning("Confirmar na nuvem está ligado, mas falta ANTHROPIC_API_KEY: vale só a leitura local")
        where = "na nuvem (os quadros saem deste PC)" if provider == "anthropic" else "neste PC"
        log.info("IA assiste: %s, modelo %s, %d selos, a cada %.0f s %s", provider, info, self.ai.count, self.ai.interval, where)

    # ---- Replay Buffer ----
    def _poll_replay(self) -> None:
        try:
            self._replays.extend(self.server.replay_queue())
        except ServerError as e:
            log.warning("fila de clipes: %s", e)
        if not self._replays or (self._replayer is not None and self._replayer.is_alive()):
            return
        if self.obs is None or not hasattr(self.obs, "save_replay"):
            return  # not connected yet: keep the requests, the server drops them after a minute
        if self.learn_inline:
            self._save_replays()
        else:
            self._replayer = threading.Thread(target=self._save_replays, daemon=True)
            self._replayer.start()

    def _save_replays(self) -> None:
        from datetime import datetime

        while self._replays:
            item = self._replays.pop(0)
            try:
                at = datetime.fromisoformat(str(item["at"]).replace("Z", "+00:00")).timestamp()
            except (KeyError, ValueError):
                at = self.wall_clock()
            wait = at + REPLAY_DELAY_S - self.wall_clock()
            if wait > 0 and not self.learn_inline:
                time.sleep(wait)
            obs = self.obs
            try:
                if obs is None:
                    raise ObsError("OBS desconectado")
                path = obs.save_replay()  # type: ignore[attr-defined]
            except ObsError as e:
                log.warning("não deu para salvar o clipe do selo %s: %s", item.get("seloId"), e)
                self._replay_result(item, False, reason=str(e))
                continue
            log.info("clipe do selo %s salvo em %s", item.get("seloId"), path)
            self._replay_result(item, True, path=path)

    def _replay_result(self, item: dict, ok: bool, **extra) -> None:
        try:
            self.server.replay_result(int(item["unlockId"]), ok, **extra)
        except (ServerError, KeyError, ValueError) as e:
            log.warning("não deu para avisar o servidor do clipe: %s", e)

    # ---- unknown games ----
    def _report_unknown(self) -> None:
        if self.identifier is None or not self.config.get("autoPack", True):
            return
        title = self.identifier.take_unknown()
        if not title:
            return
        log.info('vi "%s" num menu e não tenho pack: avisando o servidor', title)

        def send() -> None:
            try:
                r = self.server.unknown_title(title)
            except ServerError as e:  # a model call can outlast the timeout; the server carries on
                log.info("pack automático de %s: %s", title, e)
                return
            if r.get("action") == "generated":
                log.info("pack automático criado: %s (%s)", r.get("title"), r.get("source"))
                self._next["session"] = 0.0

        if self.learn_inline:
            send()
        elif self._unknown_thread is None or not self._unknown_thread.is_alive():
            self._unknown_thread = threading.Thread(target=send, daemon=True)
            self._unknown_thread.start()

    def _identify(self, frame) -> None:
        if self.identifier is None:
            return
        hit: Identified | None = self.identifier.observe(frame)
        self._report_unknown()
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
        if engine is None:
            self._learn_result(item, False, reason="o selo é de outro jogo que não o ativo")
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
        prop = None
        if reader is not None and hasattr(reader, "read_lines"):  # text first; without OCR, straight to the image
            try:
                prop = propose_text_rule(frames, at, reader.read_lines, engine.pack.resolution)  # type: ignore[attr-defined]
            except Exception as e:  # noqa: BLE001
                log.warning("aprendizado pelo texto falhou: %s", e)
        if prop is None:
            self._learn_from_image(item, frames, at, engine.pack.resolution)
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

    def _learn_from_image(self, item: dict, frames, at: float, res) -> None:
        """No new text explains the moment: keep the part of the screen that appeared (docs/DETECCAO.md)."""
        try:
            img = propose_image_rule(frames, at, res)
        except Exception as e:  # noqa: BLE001
            log.warning("aprendizado por imagem falhou: %s", e)
            img = None
        if img is None:
            self._learn_result(item, False, reason="não achei um texto nem uma imagem nova na tela perto desse momento")
            return
        try:
            rule = save_learned_image_rule(self.packs_dir, item["gameId"], item["seloId"], img.frame, img.ref_box, img.region)
        except CalibrationError as e:
            self._learn_result(item, False, reason=str(e))
            return
        if rule is None:
            self._learn_result(item, False, reason="o selo já tem uma regra feita à mão")
            return
        log.info("aprendi o selo %s pela imagem: recorte %s (%.0f%% da tela mudou)", item["seloId"], img.ref_box, img.changed * 100)
        self._learn_result(item, True, text="imagem da tela", region=img.region)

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
            self._drop_obs(str(e), getattr(e, "state", "obs_disconnected"))
            return
        self._identify(frame)
        if not self.game_id:
            msg = "Abra o jogo ou o menu do Switch: eu reconheço o jogo sozinho (ou escolha no hub)"
            self._report(Status("no_game", msg, self._guard_status.kind, self._guard_status.device))
            return
        if self.learn_enabled:
            self.buffer.add(frame)
        self._frame_now = frame
        kw_hits = self.keywords.observe(frame, self.unlocked) if self.keywords is not None else []
        ai_hits = self.ai.observe(frame, self.unlocked) if self.ai is not None else []
        has_rules = self.engine is not None and self.engine.automatic > 0
        seq_hits, self._seq_hits = self._seq_hits, []
        if not has_rules and self.keywords is None and self.ai is None:
            msg = (
                "Nenhuma regra automática ainda: cole selos à mão e eu aprendo o que aparece na tela"
                if self.learn_enabled
                else "Nenhuma regra automática neste jogo: só manual por enquanto"
            )
            self._report(Status("running", msg, self._guard_status.kind, self._guard_status.device))
            return
        self._report(self._guard_status)

        decisions = self.engine.step(frame, self.unlocked) if has_rules and self.engine is not None else []
        decisions += [Decision(h.selo_id, "unlock", h.confidence, h.detail, via="keywords") for h in kw_hits]
        decisions += [Decision(h.selo_id, h.kind, h.confidence, h.detail, via="ai") for h in ai_hits]
        decisions += [Decision(h.selo_id, h.kind, h.confidence, h.detail, via="sequence") for h in seq_hits]
        for d in decisions:
            if d.selo_id in self.unlocked:
                continue  # a rule and the keywords can agree on the same frame
            try:
                if d.kind == "unlock":
                    self.server.unlock(self.game_id, d.selo_id, d.confidence, frame, via=d.via)
                    self.unlocked.add(d.selo_id)
                    if d.via == "keywords" and self.keywords is not None:
                        self.keywords.confirm(d.selo_id)
                    if d.via == "ai" and self.ai is not None:
                        self.ai.confirm(d.selo_id)
                    if d.via == "sequence" and self.sequences is not None:
                        self.sequences.confirm(d.selo_id)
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
