"""Full-screen keywords (docs/DETECCAO.md, "Palavras-chave na tela inteira"), Replay Buffer clips and unknown games."""

from __future__ import annotations

import numpy as np

from trofeus_detector.identify import GameIdentifier, title_candidate
from trofeus_detector.keywords import KeywordWatcher, Reading, has_term, keyword_score
from trofeus_detector.runner import Runner

from .conftest import FakeObs, FakeServer, make_frame, selo

H = 720


def line(text: str, height: int = 20, conf: float = 0.92):
    return ((100, 100, 400, height), text, conf)


def kw_selo(sid: str, keywords: list[str], need: int = 1) -> dict:
    return {**selo(sid, {"type": "manual"}), "keywords": keywords, "minKeywordsMatch": need}


def watcher(selos: list[dict], t: list[float]) -> KeywordWatcher:
    return KeywordWatcher(selos, lambda: None, clock=lambda: t[0], inline=True)


class LinesOcr:
    """read_lines returns whatever `lines` currently holds."""

    def __init__(self) -> None:
        self.lines: list = []
        self.calls = 0

    def read(self, image):
        return " ".join(t for _, t, _ in self.lines), 0.9

    def read_lines(self, image):
        self.calls += 1
        return list(self.lines)


# ---- keyword parser ----

def test_keyword_score_tolerates_ocr_errors_and_accents():
    assert keyword_score("Templo do Tempo", "VOCÊ CHEGOU AO TEMPLO DO TEMPO") == 1.0
    assert keyword_score("Temple of Time", "Tenple of Time cleared") >= 0.86
    assert keyword_score("Master Sword", "MASTER SW0RD") >= 0.86


def test_short_keywords_need_a_whole_word():
    assert keyword_score("Bomb", "You got a Bomb!") == 1.0
    assert keyword_score("Bomb", "Bombchu Bowling") == 0.0  # not a prefix
    assert keyword_score("Bow", "BowWow") == 0.0
    assert keyword_score("Bow", "Bown") == 0.0  # no fuzzy for short single words


def test_completion_terms():
    terms = ("defeated", "derrotado", "100%", "new record")
    assert has_term(terms, "GANON DERROTADO") == "derrotado"
    assert has_term(terms, "Boss Defeated!") == "defeated"
    assert has_term(terms, "Fase 100 % completa") == "100%"
    assert has_term(terms, "100 moedas") is None  # a bare number is not "100%"
    assert has_term(terms, "Defeat Ganon!") is None  # an order, not a result
    assert has_term(terms, "NEW RECORD!") == "new record"


# ---- debounce ----

def test_keyword_plus_completion_term_fires_on_one_frame():
    t = [0.0]
    w = watcher([kw_selo("ganon", ["Ganon"])], t)
    hits = w.judge(Reading([line("Ganon defeated"), line("a"), line("b"), line("c"), line("d")], H), lambda s: True)
    assert [h.selo_id for h in hits] == ["ganon"]
    assert "defeated" in hits[0].detail


def test_boss_named_in_dialogue_does_not_fire():
    """A name in a dialogue box (small text, many lines, no completion term) never unlocks."""
    t = [0.0]
    w = watcher([kw_selo("ganon", ["Ganon"])], t)
    dialogue = [line("Beware, Ganon awaits you"), line("in the castle."), line("Go now,"), line("hero."), line("A: next")]
    for _ in range(5):
        assert w.judge(Reading(dialogue, H), lambda s: True) == []
        t[0] += 1.5


def test_banner_needs_two_readings_in_a_row():
    t = [0.0]
    w = watcher([kw_selo("templo", ["Temple of Time", "Templo do Tempo"])], t)
    banner = Reading([line("Temple of Time", height=60), line("x"), line("y"), line("z"), line("w")], H)
    other = Reading([line("nothing here")] * 5, H)
    assert w.judge(banner, lambda s: True) == []
    assert w.judge(other, lambda s: True) == []  # the streak breaks
    assert w.judge(banner, lambda s: True) == []
    hits = w.judge(banner, lambda s: True)
    assert [h.selo_id for h in hits] == ["templo"]
    assert "letreiro" in hits[0].detail


def test_nearly_empty_screen_counts_as_transition():
    t = [0.0]
    w = watcher([kw_selo("mundo", ["World 2"])], t)
    r = Reading([line("WORLD 2")], H)
    assert w.judge(r, lambda s: True) == []
    assert [h.selo_id for h in w.judge(r, lambda s: True)] == ["mundo"]


def test_min_keywords_match():
    t = [0.0]
    w = watcher([kw_selo("final", ["Ganon", "Master Sword"], need=2)], t)
    assert w.judge(Reading([line("Ganon defeated")], H), lambda s: True) == []
    hits = w.judge(Reading([line("Ganon defeated with the Master Sword")], H), lambda s: True)
    assert [h.selo_id for h in hits] == ["final"]


def test_cooldown_and_unlocked_selos():
    t = [0.0]
    w = watcher([kw_selo("ganon", ["Ganon"]), kw_selo("zelda", ["Zelda"])], t)
    r = Reading([line("Ganon defeated, Zelda obtained")], H)
    assert {h.selo_id for h in w.judge(r, lambda s: s != "zelda")} == {"ganon"}
    t[0] += 10
    assert w.judge(r, lambda s: s != "zelda") == []  # cooldown
    t[0] += 60
    assert [h.selo_id for h in w.judge(r, lambda s: s != "zelda")] == ["ganon"]


def test_undone_selo_is_muted():
    t = [0.0]
    ocr = LinesOcr()
    w = KeywordWatcher([kw_selo("ganon", ["Ganon"])], lambda: ocr, clock=lambda: t[0], inline=True, cooldown=0)
    ocr.lines = [line("Ganon defeated")]
    frame = np.full((H, 1280, 3), 90, np.uint8)  # not a black (blank) screen
    unlocked: set[str] = set()
    assert w.observe(frame, unlocked) == []  # reads
    t[0] += 2
    hits = w.observe(frame, unlocked)
    assert [h.selo_id for h in hits] == ["ganon"]
    w.confirm("ganon")
    unlocked.add("ganon")
    t[0] += 2
    w.observe(frame, unlocked)
    unlocked.discard("ganon")  # the streamer pressed "Desfazer"
    for _ in range(3):
        t[0] += 2
        assert w.observe(frame, unlocked) == []
    assert "ganon" in w.muted


def test_frames_are_read_at_most_720p_and_on_the_interval():
    t = [0.0]
    seen: list[tuple[int, int]] = []

    class SizeOcr(LinesOcr):
        def read_lines(self, image):
            seen.append(image.shape[:2])
            return []

    ocr = SizeOcr()
    w = KeywordWatcher([kw_selo("a", ["Alpha"])], lambda: ocr, clock=lambda: t[0], inline=True, interval=1.5)
    big = np.full((1080, 1920, 3), 90, np.uint8)
    for _ in range(6):  # 6 frames over 1.5 s → readings at 0 and 1.5
        w.observe(big, set())
        t[0] += 0.3
    assert seen == [(720, 1280), (720, 1280)]


# ---- runner: no calibration needed ----

def make_runner(packs, server, obs, ocr, t):
    return Runner(server, packs, lambda cfg: obs, ocr_factory=lambda: ocr, clock=lambda: t[0], learn_inline=True)


def test_runner_unlocks_by_keywords_without_any_rule(pack_dir):
    packs = pack_dir([kw_selo("templo", ["Temple of Time", "Templo do Tempo"]), selo("outro", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    ocr.lines = [line("Templo do Tempo concluído")]
    for _ in range(12):
        runner.tick()
        t[0] += 0.5
    assert [u[0] for u in server.unlocks] == ["templo"]
    assert server.vias == ["keywords"]
    assert all(state == "running" for state, _ in server.reports[-1:])


def test_keywords_can_be_turned_off(pack_dir):
    packs = pack_dir([kw_selo("templo", ["Temple of Time"])])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    server.cfg["keywords"] = False
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    ocr.lines = [line("Temple of Time cleared")]
    for _ in range(12):
        runner.tick()
        t[0] += 0.5
    assert server.unlocks == []


def test_keywords_respect_the_source_guard(pack_dir):
    packs = pack_dir([kw_selo("templo", ["Temple of Time"])])
    server, obs, ocr, t = FakeServer(), FakeObs("ffmpeg_source"), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    ocr.lines = [line("Temple of Time cleared")]
    for _ in range(12):
        runner.tick()
        t[0] += 0.5
    assert server.unlocks == [] and ocr.calls == 0


# ---- Replay Buffer ----

def test_unlock_saves_the_replay_and_reports_the_file(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    server.cfg["autoSaveReplay"] = True
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    runner.tick()  # connects to OBS
    server.replay_items = [{"unlockId": 7, "gameId": "teste", "seloId": "a", "at": "2026-11-19T12:00:00Z"}]
    t[0] += 3
    runner.tick()
    assert obs.replays == 1
    assert server.replay_results == [{"unlockId": 7, "ok": True, "path": "C:/Videos/Replay 2026-11-19.mkv"}]


def test_replay_buffer_off_is_reported(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    server.cfg["autoSaveReplay"] = True
    obs.replay_path = None
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    runner.tick()
    server.replay_items = [{"unlockId": 3, "gameId": "teste", "seloId": "a", "at": "2026-11-19T12:00:00Z"}]
    t[0] += 3
    runner.tick()
    assert server.replay_results[0]["ok"] is False
    assert "Replay Buffer" in server.replay_results[0]["reason"]


def test_replay_is_off_by_default(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    server.replay_items = [{"unlockId": 1, "gameId": "teste", "seloId": "a", "at": "2026-11-19T12:00:00Z"}]
    for _ in range(4):
        runner.tick()
        t[0] += 3
    assert obs.replays == 0


# ---- unknown games ----

def test_title_candidate_picks_a_game_name_not_ui_text():
    lines = [
        ((40, 20, 60, 18), "12:30", 0.95),
        ((900, 200, 500, 30), "Hollow Knight Silksong", 0.93),
        ((900, 600, 200, 18), "News", 0.9),
    ]
    assert title_candidate(lines, 720) == "Hollow Knight Silksong"
    assert title_candidate([((0, 0, 300, 40), "Press any button", 0.95)], 720) is None
    assert title_candidate([((0, 0, 300, 4), "Hollow Knight Silksong", 0.95)], 720) is None  # tiny text
    many = [((0, i * 30, 300, 20), f"line number {i} of a dialogue", 0.95) for i in range(12)]
    assert title_candidate(many, 720) is None  # a busy screen is gameplay, not a menu


def test_unknown_title_is_reported_once_after_three_checks(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(game_id=None), FakeObs(), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    ocr.lines = [((900, 200, 500, 30), "Hollow Knight Silksong", 0.93)]
    for _ in range(30):
        runner.tick()
        t[0] += 1.0
    assert server.unknown == ["Hollow Knight Silksong"]


def test_known_game_is_not_reported_as_unknown(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])  # title "Jogo de Teste"
    server, obs, ocr, t = FakeServer(game_id=None), FakeObs(), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    ocr.lines = [((900, 200, 500, 30), "Jogo de Teste", 0.93)]
    for _ in range(20):
        runner.tick()
        t[0] += 1.0
    assert server.unknown == []
    assert server.detections and server.detections[0][0] == "teste"


def test_identifier_take_unknown_is_empty_without_ocr(pack_dir):
    packs = pack_dir([selo("a", {"type": "manual"})])
    ident = GameIdentifier(packs, inline=True)
    ident.observe(make_frame(False))
    assert ident.take_unknown() is None


def test_runner_counts_events_on_screen_and_follows_the_server_total(pack_dir):
    sel = {**selo("luas", {"type": "manual"}), "counter": {"target": 2, "events": ["You got a Power Moon"], "gapSec": 2}}
    packs = pack_dir([sel, selo("outro", {"type": "manual"})])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    server.targets["luas"] = 2
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, ocr, t)
    for i in range(16):
        ocr.lines = [line("You got a Power Moon!")] if i % 6 < 2 else []  # a banner every ~3 s, gone in between
        runner.tick()
        t[0] += 0.5
    assert server.counts["luas"] >= 2
    assert "luas" in runner.unlocked  # the server said it was reached: the detector stops counting it


def test_keywords_wait_for_the_selos_they_require():
    t = [0.0]
    sel = {**kw_selo("lua", ["Power Moon"]), "requires": ["reino"]}
    w = watcher([sel], t)
    reading = Reading([line("You got a Power Moon!")], H)
    assert w.judge(reading, lambda sid: True, set()) == []  # the kingdom is not done yet
    t[0] = 1.0
    assert [h.selo_id for h in w.judge(reading, lambda sid: True, {"reino"})] == ["lua"]
