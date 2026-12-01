"""`sequence` rules: texts in order within a window, groups that compete, undo mutes."""

import json
from pathlib import Path

import pytest

from trofeus_detector.packs import with_defaults
from trofeus_detector.sequences import SequenceWatcher

PACKS = Path(__file__).resolve().parents[2] / "packs"
H = 720  # readings are at most 720p; packs are 1920x1080


def line(text, x=100, y=100, w=300, h=40, conf=0.95):
    """A line read at 720p; positions are in 720p pixels."""
    return ((x, y, w, h), text, conf)


def cup(sid, names, group="copa", within=1800, requires=None, confirm=False):
    s = {
        "id": sid,
        "rule": with_defaults({
            "type": "sequence", "withinSec": within, "group": group, "confirm": confirm,
            "steps": [
                {"type": "ocr", "region": [0, 0, 1920, 1080], "texts": names, "confidence": 1.0},
                {"type": "ocr", "region": [0, 0, 960, 300], "texts": ["PARABÉNS", "Congratulations"]},
            ],
        }),
    }  # fmt: skip
    if requires:
        s["requires"] = requires
    return s


def watcher(selos, t):
    return SequenceWatcher(selos, (1920, 1080), clock=lambda: t[0])


PARABENS = [line("PARABÉNS!", x=20, y=20)]  # top-left, inside the end step's region


def test_cup_name_then_end_screen_unlocks_that_cup():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Taça Cogumelo"]), cup("flor", ["Taça Flor"])], t)
    assert w.feed([line("Taça Cogumelo"), line("Estádio Mario Kart")], H, set()) == []
    t[0] = 600
    assert w.feed([line("FIM!", x=500, y=300)], H, set()) == []  # other texts do not break the sequence
    t[0] = 900
    hits = w.feed(PARABENS, H, set())
    assert [(h.selo_id, h.kind) for h in hits] == [("cogumelo", "unlock")]
    assert "Taça Cogumelo" in hits[0].detail and "PARABÉNS" in hits[0].detail


def test_end_screen_alone_or_outside_its_region_does_nothing():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Taça Cogumelo"])], t)
    assert w.feed(PARABENS, H, set()) == []  # no cup seen first
    w.feed([line("Taça Cogumelo")], H, set())
    assert w.feed([line("PARABÉNS!", x=900, y=600)], H, set()) == []  # bottom-right: not the end screen's place


def test_window_expires():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Taça Cogumelo"], within=60)], t)
    w.feed([line("Taça Cogumelo")], H, set())
    t[0] = 61
    assert w.feed(PARABENS, H, set()) == []


def test_seeing_the_cup_again_restarts_the_window():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Taça Cogumelo"], within=300)], t)
    for t[0] in (0, 250, 500, 750):  # the cup name shows at every track intro
        w.feed([line("Taça Cogumelo")], H, set())
    t[0] = 1000
    assert [h.selo_id for h in w.feed(PARABENS, H, set())] == ["cogumelo"]


def test_the_last_cup_seen_in_the_menu_wins_inside_the_group():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Copa Cogumelo"]), cup("flor", ["Copa Flor"]), cup("estrela", ["Copa Estrela"])], t)
    for name in ("Copa Cogumelo", "Copa Flor", "Copa Estrela", "Copa Flor"):  # browsing the cups
        w.feed([line(name)], H, set())
        t[0] += 2
    t[0] = 1200
    assert [h.selo_id for h in w.feed(PARABENS, H, set())] == ["flor"]


def test_exact_names_do_not_mix_similar_cups():
    t = [0.0]
    w = watcher([cup("estrela", ["Taça Estrela"]), cup("especial", ["Taça Especial"])], t)
    w.feed([line("Taça Especial")], H, set())
    assert [h.selo_id for h in w.feed(PARABENS, H, set())] == ["especial"]


def test_unlocked_requires_confirm_and_undo():
    t = [0.0]
    w = watcher([cup("cogumelo", ["Taça Cogumelo"], requires=["primeira"]), cup("flor", ["Taça Flor"], confirm=True)], t)
    w.feed([line("Taça Cogumelo")], H, set())
    assert w.feed(PARABENS, H, set()) == []  # story order: "primeira" is not unlocked yet
    w.feed([line("Taça Flor")], H, set())
    assert [(h.selo_id, h.kind) for h in w.feed(PARABENS, H, set())] == [("flor", "candidate")]

    t[0] = 100
    w2 = watcher([cup("cogumelo", ["Taça Cogumelo"])], t)
    w2.feed([line("Taça Cogumelo")], H, set())
    assert [h.selo_id for h in w2.feed(PARABENS, H, set())] == ["cogumelo"]
    w2.confirm("cogumelo")
    w2.feed([], H, {"cogumelo"})
    w2.feed([], H, set())  # the streamer pressed "Desfazer"
    assert "cogumelo" in w2.muted
    t[0] = 1000
    w2.feed([line("Taça Cogumelo")], H, set())
    assert w2.feed(PARABENS, H, set()) == []


def test_bad_steps_are_reported_not_fatal():
    bad = {"id": "x", "rule": with_defaults({"type": "sequence", "withinSec": 10, "steps": [
        {"type": "template", "region": [0, 0, 10, 10], "fingerprint": {"box": [0, 0, 1, 1], "hash": "0" * 32}},
        {"type": "ocr", "region": [0, 0, 10, 10], "texts": ["a b"]},
    ]})}  # fmt: skip
    w = SequenceWatcher([bad, cup("ok", ["Taça Cogumelo"])], (1920, 1080))
    assert w.count == 1 and w.problems and "x:" in w.problems[0]


# ---- the real packs ----


def pack_selos(pack):
    data = json.loads((PACKS / pack / "pack.json").read_text("utf-8"))
    return [{**s, "rule": with_defaults(s["rule"])} for s in data["selos"]]


@pytest.mark.parametrize(
    "pack,start,expect",
    [
        ("mario-kart-8-deluxe", "Taça Cogumelo", "copa-cogumelo"),  # as seen in a PT-BR video (track intro, MKTV)
        ("mario-kart-8-deluxe", "Taça Carapaça", "copa-casco"),
        ("mario-kart-8-deluxe", "Taça Relâmpago", "copa-raio"),
        ("mario-kart-8-deluxe", "Lightning Cup", "copa-raio"),
        ("mario-kart-world", "Copa Flor", "copa-flor"),  # the cup menu, as seen in a PT-BR video
        ("mario-kart-world", "Copa Especial", "copa-especial"),
    ],
)
def test_mario_kart_cups_unlock_by_sequence(pack, start, expect):
    t = [0.0]
    selos = pack_selos(pack)
    unlocked = {"primeira-corrida", "largada"}
    w = SequenceWatcher(selos, (1920, 1080), clock=lambda: t[0])
    assert w.count >= 9 and not w.problems  # 8 cups + the first cup (+ 200cc and podium in MK8 Deluxe)
    w.feed([line(start, x=60, y=600)], H, unlocked)
    t[0] = 1100
    assert sorted(h.selo_id for h in w.feed(PARABENS, H, unlocked)) == sorted([expect, "primeira-copa"])


# ---- through the runner (no rule of its own, no keywords: only the sequence) ----


class LinesOcr:
    def __init__(self):
        self.lines = []

    def read(self, image):
        return " ".join(t for _, t, _ in self.lines), 0.9

    def read_lines(self, image):
        return list(self.lines)


def test_runner_unlocks_a_cup_by_sequence(pack_dir):
    from trofeus_detector.runner import Runner

    from .conftest import FakeObs, FakeServer, make_frame, selo

    raw = [cup("cogumelo", ["Taça Cogumelo"]), cup("flor", ["Taça Flor"]), selo("outro", {"type": "manual"})]
    for s in raw[:2]:  # the pack file holds the rule as written, not with defaults
        s["rule"] = {k: v for k, v in s["rule"].items() if k not in ("stableFrames",)}
    packs = pack_dir([{**selo(s["id"], s["rule"])} for s in raw])
    server, obs, ocr, t = FakeServer(), FakeObs(), LinesOcr(), [0.0]
    obs.frames = [make_frame(False)]
    runner = Runner(server, packs, lambda cfg: obs, ocr_factory=lambda: ocr, clock=lambda: t[0], learn_inline=True)

    def ticks(n):
        for _ in range(n):
            runner.tick()
            t[0] += 0.5

    ocr.lines = [line("Taça Cogumelo", x=60, y=600)]
    ticks(6)
    ocr.lines = [line("Estádio Mario Kart")]
    ticks(6)
    assert server.unlocks == []
    ocr.lines = PARABENS
    ticks(6)
    assert [u[0] for u in server.unlocks] == ["cogumelo"]
    assert server.vias == ["sequence"]


@pytest.mark.parametrize(
    "pack,start",
    [
        ("mario-kart-world", "Copa Relâmpago"),
        ("mario-kart-world", "Copa Raio"),
        ("mario-kart-world", "Mushroom Cup"),
        ("mario-kart-8-deluxe", "Taça Carapaça"),
        ("mario-kart-8-deluxe", "Special Cup"),
    ],
)
def test_first_cup_takes_any_cup_and_fires_with_that_cup(pack, start):
    t = [0.0]
    unlocked = {"primeira-corrida", "largada"}
    w = SequenceWatcher(pack_selos(pack), (1920, 1080), clock=lambda: t[0])
    w.feed([line(start, x=60, y=600)], H, unlocked)
    t[0] = 1100
    ids = sorted(h.selo_id for h in w.feed(PARABENS, H, unlocked))
    assert "primeira-copa" in ids and len(ids) == 2, ids  # the first cup and that cup's own selo


def test_world_cups_wait_for_the_first_race_again():
    t = [0.0]
    w = SequenceWatcher(pack_selos("mario-kart-world"), (1920, 1080), clock=lambda: t[0])
    w.feed([line("Copa Flor", x=60, y=600)], H, set())
    t[0] = 1100
    assert [h.selo_id for h in w.feed(PARABENS, H, set())] == ["primeira-copa"]  # it has no story order


def mk8d(t):
    return SequenceWatcher(pack_selos("mario-kart-8-deluxe"), (1920, 1080), clock=lambda: t[0])


FIM = [line("FIM!", x=400, y=250, w=200, h=60)]  # centre of a 720p frame
POS = lambda p: [line(p, x=1140, y=600, w=70, h=70)]  # noqa: E731 - bottom-right HUD


@pytest.mark.parametrize("pos,ok", [("1º", True), ("3°", True), ("2nd", True), ("4º", False), ("12º", False)])
def test_mk8d_podium_is_the_finish_banner_then_the_position(pos, ok):
    t = [0.0]
    w = mk8d(t)
    done = {"primeira-corrida"}
    assert w.feed(FIM, H, done) == []
    t[0] = 1.5
    ids = [h.selo_id for h in w.feed(POS(pos), H, done)]
    assert ("podio" in ids) is ok, ids


def test_mk8d_podium_needs_the_position_right_after_the_banner():
    t = [0.0]
    w = mk8d(t)
    done = {"primeira-corrida"}
    w.feed(FIM, H, done)
    t[0] = 20  # the position seen much later (next race) does not count
    assert w.feed(POS("1º"), H, done) == []


def test_mk8d_200cc_needs_the_200_badge_on_the_end_screen():
    t = [0.0]
    w = mk8d(t)
    done = {"primeira-corrida", "primeira-copa"}
    w.feed([line("Taça Flor", x=60, y=600)], H, done)
    t[0] = 900
    w.feed([line("200", x=30, y=20, w=40, h=25), line("PARABÉNS!", x=110, y=20)], H, done)  # badge + title, same screen
    t[0] = 901.5
    ids = [h.selo_id for h in w.feed([line("PARABÉNS!", x=110, y=20)], H, done)]
    assert "duzentos-cc" in ids


def test_mk8d_150cc_cup_is_not_200cc():
    t = [0.0]
    w = mk8d(t)
    done = {"primeira-corrida", "primeira-copa"}
    w.feed([line("Taça Flor", x=60, y=600)], H, done)
    t[0] = 900
    ids = [h.selo_id for h in w.feed([line("150", x=30, y=20, w=40, h=25), line("PARABÉNS!", x=110, y=20)], H, done)]
    t[0] = 901.5
    ids += [h.selo_id for h in w.feed([line("PARABÉNS!", x=110, y=20)], H, done)]
    assert "duzentos-cc" not in ids and "copa-flor" in ids


# ---- more Mario Kart, from English videos (texts translated to PT-PT / PT-BR) ----


def mkw(t):
    return SequenceWatcher(pack_selos("mario-kart-world"), (1920, 1080), clock=lambda: t[0])


BL6 = lambda txt: [line(txt, x=30, y=650, w=200, h=30)]  # noqa: E731 - bottom-left HUD (coins + lap)


@pytest.mark.parametrize("make,last,start", [(mk8d, "12º", {"primeira-corrida"}), (mkw, "24th", {"largada"})])
def test_last_to_first(make, last, start):
    t = [0.0]
    w = make(t)
    w.feed(POS(last), H, start)
    t[0] = 150  # a whole race
    w.feed(FIM, H, start)
    t[0] = 151.5
    assert "de-ultimo-a-primeiro" in [h.selo_id for h in w.feed(POS("1º"), H, start)]


def test_last_to_first_needs_the_first_place_right_after_the_finish():
    t = [0.0]
    w = mk8d(t)
    w.feed(POS("12º"), H, {"primeira-corrida"})
    t[0] = 150
    w.feed(FIM, H, {"primeira-corrida"})
    t[0] = 170  # 1st seen 20 s later (next race): too late
    assert "de-ultimo-a-primeiro" not in [h.selo_id for h in w.feed(POS("1º"), H, {"primeira-corrida"})]


def test_knockout_tour_win_is_the_last_stage_then_finish_then_first():
    t = [0.0]
    w = mkw(t)
    for t[0] in (0, 30, 60):
        w.feed(BL6("20 6/6"), H, set())
    t[0] = 62
    w.feed(FIM, H, set())
    t[0] = 63.5
    assert [h.selo_id for h in w.feed(POS("1st"), H, set())] == ["rei-da-eliminacao"]
    # a Grand Prix race (lap 3/3) never counts
    w2 = mkw(t)
    w2.feed(BL6("20 3/3"), H, set())
    w2.feed(FIM, H, set())
    assert w2.feed(POS("1st"), H, set()) == []


@pytest.mark.parametrize("win", ["YOU WIN!", "GANHASTE!"])
def test_mk8d_time_trial_ghost_beaten(win):
    t = [0.0]
    w = mk8d(t)
    w.feed([line("1:42.213", x=1000, y=10, w=150, h=30)], H, set())  # the time-trial timer, top-right
    t[0] = 60
    assert "contra-o-relogio" in [h.selo_id for h in w.feed([line(win, x=400, y=250, w=400, h=80)], H, set())]
    w2 = mk8d(t)  # no time-trial timer first (e.g. another mode): nothing
    assert w2.feed([line(win, x=400, y=250, w=400, h=80)], H, set()) == []


def test_mkw_coin_totals_and_vehicle_counter():
    import numpy as np

    from trofeus_detector.counters import CounterWatcher
    from trofeus_detector.rules import OcrEvaluator

    class One:
        def __init__(self, text):
            self.text = text

        def read(self, image):
            return self.text, 0.95

    by = {s["id"]: s for s in pack_selos("mario-kart-world")}
    frame = np.random.default_rng(0).integers(0, 255, (1080, 1920, 3), dtype=np.uint8)

    def score(sid, text):
        return OcrEvaluator(by[sid]["rule"], (1920, 1080), One(text)).evaluate(frame).score

    msg = "You have collected 2300 coins and unlocked a new vehicle!"
    assert score("moedas", msg) > 0 and score("dez-mil-moedas", msg) == 0
    assert score("moedas", "Você juntou 2.300 moedas e desbloqueou um novo veículo!") > 0
    assert score("dez-mil-moedas", "You have collected 12000 coins and unlocked a new vehicle!") > 0
    assert score("dez-mil-moedas", "Você juntou 10.500 moedas") > 0
    assert score("moedas", "You have collected 900 coins") == 0
    assert score("moedas", "Lap 2/3") == 0

    t = [0.0]
    cw = CounterWatcher([by["garagem"]], clock=lambda: t[0])
    assert cw.feed(msg, set()) == ["garagem"]
    t[0] = 3
    assert cw.feed(msg, set()) == []  # the same popup still on screen counts once
    t[0] = 400
    assert cw.feed("Você juntou 2.500 moedas e desbloqueou um novo veículo!", set()) == ["garagem"]


def test_mk8d_first_coin_reads_the_coin_counter():
    import numpy as np

    from trofeus_detector.rules import CounterEvaluator

    class One:
        def __init__(self, text):
            self.text = text

        def read(self, image):
            return self.text, 0.9

    rule = {s["id"]: s for s in pack_selos("mario-kart-8-deluxe")}["primeira-moeda"]["rule"]
    frame = np.zeros((1080, 1920, 3), np.uint8)
    assert CounterEvaluator(rule, (1920, 1080), One("01")).evaluate(frame).score > 0
    assert CounterEvaluator(rule, (1920, 1080), One("00")).evaluate(frame).score == 0


# ---- the swapped selos: everything in both Mario Kart albums is proved by the screen ----


@pytest.mark.parametrize("pack", ["mario-kart-8-deluxe", "mario-kart-world"])
def test_no_mario_kart_selo_is_manual_only(pack):
    for s in pack_selos(pack):
        assert s["rule"]["type"] != "manual" or s.get("counter"), s["id"]
        assert not s["rule"].get("confirm"), s["id"]


@pytest.mark.parametrize("pos,expect", [("1º", "primeira-vitoria"), ("2º", "segundo-lugar"), ("3º", "terceiro-lugar"), ("12º", "lanterninha")])
def test_mk8d_finishing_positions(pos, expect):
    t = [0.0]
    w = mk8d(t)
    w.feed(FIM, H, {"primeira-corrida"})
    t[0] = 1.5
    assert expect in [h.selo_id for h in w.feed(POS(pos), H, {"primeira-corrida"})]


@pytest.mark.parametrize("make,start,intro", [(mk8d, {"primeira-corrida"}, "Taça Flor"), (mkw, {"largada"}, None)])
def test_perfect_cup_needs_four_wins_in_a_row(make, start, intro):
    def play(places):
        t = [0.0]
        w = make(t)
        w.feed([line("Copa Flor" if intro is None else intro, x=60, y=600)], H, start)
        got = []
        for place in places:
            t[0] += 150
            if intro:  # MK8 Deluxe shows the cup name at every track intro: it must not restart the run
                got += [h.selo_id for h in w.feed([line(intro, x=60, y=600)], H, start)]
                t[0] += 20
            got += [h.selo_id for h in w.feed(FIM, H, start)]
            t[0] += 1.5
            got += [h.selo_id for h in w.feed(POS(place), H, start)]
        return got

    assert "copa-perfeita" in play(["1º", "1º", "1º", "1º"])
    assert "copa-perfeita" not in play(["1º", "2º", "1º", "1º"])
    assert "copa-perfeita" not in play(["1º", "1º", "1º"])


def test_mk8d_200cc_badge_from_the_menu_does_not_count_later():
    t = [0.0]
    w = mk8d(t)
    done = {"primeira-corrida", "primeira-copa"}
    w.feed([line("Taça Flor", x=60, y=600)], H, done)
    w.feed([line("200", x=30, y=20, w=40, h=25)], H, done)  # "200cc" read near the top-left in a menu
    t[0] = 900  # a 150cc cup ends much later
    ids = [h.selo_id for h in w.feed([line("150", x=30, y=20, w=40, h=25), line("PARABÉNS!", x=110, y=20)], H, done)]
    t[0] = 901.5
    ids += [h.selo_id for h in w.feed([line("PARABÉNS!", x=110, y=20)], H, done)]
    assert "duzentos-cc" not in ids


def test_mkw_knockout_completed_in_any_place():
    t = [0.0]
    w = mkw(t)
    w.feed(BL6("20 6/6"), H, {"largada"})
    t[0] = 30
    assert "eliminatoria" in [h.selo_id for h in w.feed(FIM, H, {"largada"})]


def test_race_counters_count_each_finish_once():
    from trofeus_detector.counters import CounterWatcher

    for pack in ("mario-kart-8-deluxe", "mario-kart-world"):
        by = {s["id"]: s for s in pack_selos(pack)}
        t = [0.0]
        cw = CounterWatcher([by["dez-corridas"], by["cem-corridas"]], clock=lambda: t[0])
        assert sorted(cw.feed("FIM!", set())) == ["cem-corridas", "dez-corridas"]
        t[0] = 1.5
        assert cw.feed("FIM!", set()) == []  # the same banner, still on screen
        t[0] = 200
        assert sorted(cw.feed("FINISH!", set())) == ["cem-corridas", "dez-corridas"]
