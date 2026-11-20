"""Identifying the running game from the Switch HOME menu / title screen and the game's own menu."""

import json
from pathlib import Path

import cv2
import numpy as np

from trofeus_detector.identify import GameIdentifier, best_text_match, load_games
from trofeus_detector.runner import Runner
from trofeus_detector.vision import make_fingerprint

from .conftest import FakeObs, FakeServer, make_frame, selo

REAL_PACKS = Path(__file__).resolve().parents[2] / "packs"
MENU_BOX = (700, 300, 520, 200)


class FakeOcr:
    """Reads whatever `text` currently says, as one line."""

    def __init__(self) -> None:
        self.text = ""
        self.calls = 0

    def read(self, image):
        return self.text, 0.9

    def read_lines(self, image):
        self.calls += 1
        return [((0, 0, 10, 10), self.text, 0.9)] if self.text else []


def menu_screen(seed: int = 0) -> np.ndarray:
    """An original 'title screen' (no game art): stripes, a ring and a word, at 1920x1080."""
    rng = np.random.default_rng(seed)
    f = np.zeros((1080, 1920, 3), np.uint8)
    f[:] = (60, 30, 20)
    for i in range(0, 1920, 80):
        cv2.rectangle(f, (i, 0), (i + 30, 1080), (90, 50, 30), -1)
    x, y, w, h = MENU_BOX
    cv2.rectangle(f, (x, y), (x + w, y + h), (20, 20, 20), -1)
    cv2.circle(f, (x + 100, y + 100), 70, (0, 180, 255), 12)
    cv2.putText(f, "AVENTURA", (x + 200, y + 125), cv2.FONT_HERSHEY_DUPLEX, 2.0, (255, 255, 255), 4)
    noise = rng.normal(0, 4, f.shape)
    return np.clip(f + noise, 0, 255).astype(np.uint8)


def small(f: np.ndarray) -> np.ndarray:
    return cv2.resize(f, (1280, 720), interpolation=cv2.INTER_AREA)


def add_identify(packs: Path, game_id: str, title: str, identify: dict | None = None) -> None:
    f = packs / game_id / "pack.json"
    data = json.loads(f.read_text("utf-8"))
    data["title"] = title
    if identify is not None:
        data["identify"] = identify
    f.write_text(json.dumps(data), "utf-8")


def two_games(pack_dir) -> Path:
    pack_dir([selo("a", {"type": "manual"})], game_id="aventura")
    packs = pack_dir([selo("b", {"type": "manual"})], game_id="corrida")
    add_identify(packs, "aventura", "Grande Aventura: Ilha Perdida", {"texts": ["Grande Aventura: Ilha Perdida", "Ilha Perdida"]})
    add_identify(packs, "corrida", "Corrida Turbo Mundial")
    return packs


# ---------- names on screen ----------


def test_names_pick_the_right_game(pack_dir):
    games, problems = load_games(two_games(pack_dir))
    assert problems == [] and {g.id for g in games} == {"aventura", "corrida"}
    assert best_text_match(games, "Grande Aventura: Ilha Perdida | Iniciar")[0].id == "aventura"
    assert best_text_match(games, "ILHA PERDIDA")[0].id == "aventura"  # subtitle alone
    assert best_text_match(games, "Corrlda Turbo Mundia1")[0].id == "corrida"  # OCR mistakes
    assert best_text_match(games, "Opções | Sair | Configurações") is None
    assert best_text_match(games, "") is None


def test_same_name_in_two_packs_is_not_a_decision(pack_dir):
    pack_dir([selo("a", {"type": "manual"})], game_id="um")
    packs = pack_dir([selo("b", {"type": "manual"})], game_id="dois")
    games, _ = load_games(packs)  # both are titled "Jogo de Teste"
    assert best_text_match(games, "Jogo de Teste") is None


def test_real_packs_each_know_their_own_name():
    games, problems = load_games(REAL_PACKS)
    assert problems == [] and len(games) == 16
    for g in games:
        hit = best_text_match(games, g.title)
        assert hit is not None and hit[0].id == g.id, g.title
    # the series name alone points to no Zelda in particular
    assert best_text_match(games, "The Legend of Zelda") is None
    assert best_text_match(games, "THE LEGEND OF ZELDA | TEARS OF THE KINGDOM")[0].id == "totk"


# ---------- the runner switches the game ----------


def make_runner(packs, server, obs, t, ocr):
    return Runner(server, packs, lambda cfg: obs, ocr_factory=lambda: ocr, clock=lambda: t[0], learn_inline=True)


def tick_for(runner, t, seconds, step=1 / 3):
    for _ in range(int(seconds / step)):
        runner.tick()
        t[0] += step


def test_home_menu_name_switches_the_active_game(pack_dir):
    packs = two_games(pack_dir)
    server, obs, t, ocr = FakeServer(game_id=None), FakeObs(), [0.0], FakeOcr()
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t, ocr)
    tick_for(runner, t, 4)
    assert server.detections == [] and runner.game_id is None
    ocr.text = "Corrida Turbo Mundial"
    tick_for(runner, t, 8)
    assert server.detections == [("corrida", "texto")]  # once, even if the menu stays on screen
    assert runner.game_id == "corrida" and runner.engine is not None


def test_one_glimpse_is_not_enough(pack_dir):
    packs = two_games(pack_dir)
    server, obs, t, ocr = FakeServer(game_id=None), FakeObs(), [0.0], FakeOcr()
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t, ocr)
    ocr.text = "Corrida Turbo Mundial"
    tick_for(runner, t, 1)  # one read
    ocr.text = ""
    tick_for(runner, t, 9)
    assert server.detections == []


def test_switching_games_and_coming_back(pack_dir):
    packs = two_games(pack_dir)
    server, obs, t, ocr = FakeServer(game_id="aventura"), FakeObs(), [0.0], FakeOcr()
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t, ocr)
    ocr.text = "Grande Aventura: Ilha Perdida"
    tick_for(runner, t, 8)
    assert server.detections == []  # already the active game
    ocr.text = "Corrida Turbo Mundial"
    tick_for(runner, t, 8)
    ocr.text = ""  # playing
    tick_for(runner, t, 10)
    ocr.text = "Ilha Perdida"
    tick_for(runner, t, 8)
    assert server.detections == [("corrida", "texto"), ("aventura", "texto")]
    assert runner.game_id == "aventura"


def test_a_choice_by_hand_wins_while_the_menu_stays(pack_dir):
    packs = two_games(pack_dir)
    server, obs, t, ocr = FakeServer(game_id=None), FakeObs(), [0.0], FakeOcr()
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t, ocr)
    ocr.text = "Corrida Turbo Mundial"
    tick_for(runner, t, 8)
    server.game_id = "aventura"  # the streamer picks another game in the hub
    tick_for(runner, t, 10)
    assert server.detections == [("corrida", "texto")] and runner.game_id == "aventura"


def test_turned_off_it_only_asks(pack_dir):
    packs = two_games(pack_dir)
    server, obs, t, ocr = FakeServer(game_id=None), FakeObs(), [0.0], FakeOcr()
    server.cfg["autoGame"] = False
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t, ocr)
    ocr.text = "Corrida Turbo Mundial"
    tick_for(runner, t, 8)
    assert runner.identifier is None and server.detections == [] and obs.screenshots == 0


# ---------- the game's own menu (calibrated marks) ----------


def test_menu_mark_identifies_the_game(pack_dir):
    packs = two_games(pack_dir)
    x, y, w, h = MENU_BOX
    crop = menu_screen(1)[y : y + h, x : x + w]
    fp = make_fingerprint(crop, MENU_BOX)
    region = [x - 60, y - 60, w + 120, h + 120]
    add_identify(packs, "aventura", "Grande Aventura: Ilha Perdida", {"marks": [{"region": region, "fingerprint": fp}]})
    server, obs, t, ocr = FakeServer(game_id=None), FakeObs(), [0.0], FakeOcr()
    runner = make_runner(packs, server, obs, t, ocr)
    obs.frames = [make_frame(False, 3)]
    tick_for(runner, t, 4)
    assert server.detections == []
    # another capture card: brighter picture of the same menu
    obs.frames = [small(np.clip(menu_screen(2).astype(np.float32) * 1.15 + 10, 0, 255).astype(np.uint8))]
    tick_for(runner, t, 4)
    assert server.detections == [("aventura", "imagem")] and runner.game_id == "aventura"


def test_identifier_reloads_new_marks(pack_dir):
    packs = two_games(pack_dir)
    t = [0.0]
    ident = GameIdentifier(packs, clock=lambda: t[0], inline=True)
    assert not ident.has_marks
    x, y, w, h = MENU_BOX
    fp = make_fingerprint(menu_screen(1)[y : y + h, x : x + w], MENU_BOX)
    add_identify(packs, "corrida", "Corrida Turbo Mundial", {"marks": [{"region": list(MENU_BOX), "fingerprint": fp}]})
    t[0] = 11.0
    f = packs / "corrida" / "pack.json"
    import os

    os.utime(f, (f.stat().st_atime, f.stat().st_mtime + 5))
    ident.observe(small(menu_screen(1)))
    assert ident.has_marks


def test_calibrator_teaches_the_menu(pack_dir, tmp_path):
    from trofeus_detector.calibrate import CalibrationError, save_menu_mark

    packs = two_games(pack_dir)
    f = tmp_path / "menu.png"
    cv2.imwrite(str(f), menu_screen(1))
    for _ in range(5):
        r = save_menu_mark(packs, "aventura", f, MENU_BOX)
    data = json.loads((packs / "aventura" / "pack.json").read_text("utf-8"))
    marks = data["identify"]["marks"]
    assert r["marks"] == 4 and len(marks) == 4  # only the newest four are kept
    assert data["identify"]["texts"] == ["Grande Aventura: Ilha Perdida", "Ilha Perdida"]  # untouched
    refs = sorted(p.name for p in (packs / "aventura" / "refs").glob("_menu-*.png"))
    assert refs == sorted(Path(m["ref"]).name for m in marks)
    assert marks[0]["region"] == [640, 240, 640, 320]
    flat = tmp_path / "flat.png"
    cv2.imwrite(str(flat), np.full((1080, 1920, 3), 50, np.uint8))
    try:
        save_menu_mark(packs, "aventura", flat, MENU_BOX)
        raise AssertionError("flat crop accepted")
    except CalibrationError:
        pass
    games, problems = load_games(packs)
    assert problems == [] and len(next(g for g in games if g.id == "aventura").marks) == 4
