"""Draft text rules shipped in packs: they match the on-screen message and stay quiet on ordinary screens."""

import json
from pathlib import Path

import numpy as np
import pytest

from trofeus_detector.rules import OcrEvaluator

PACKS = Path(__file__).resolve().parents[2] / "packs"


class OneLine:
    def __init__(self, text: str) -> None:
        self.text = text

    def read(self, image):
        return self.text, 0.95


def rules(pack: str) -> dict[str, dict]:
    data = json.loads((PACKS / pack / "pack.json").read_text("utf-8"))
    return {s["id"]: s["rule"] for s in data["selos"] if s["rule"]["type"] == "ocr"}


def score(rule: dict, text: str) -> float:
    frame = np.random.default_rng(0).integers(0, 255, (1080, 1920, 3), dtype=np.uint8)  # not flat
    return OcrEvaluator(rule, (1920, 1080), OneLine(text)).evaluate(frame).score


EXPECTED = {
    "metroid-dread": {"primeiro-upgrade", "bombas", "gancho-de-energia"},
    "donkey-kong-bananza": {"queda-no-subsolo", "primeira-transformacao", "nucleo"},
    "super-mario-odyssey": {"primeira-lua", "primeiro-reino", "partida", "volta-para-casa", "lado-oculto"},
    "zelda-tears-of-the-kingdom": {"mao-nova", "semente", "chuva-de-estrelas", "primeiro-templo"},
    "zelda-breath-of-the-wild": {
        "despertar",
        "parapente",
        "primeiro-santuario",
        "semente-encontrada",
        "primeira-besta",
    },
    "zelda-ocarina-of-time": {
        "primeira-pedra",
        "primeira-cancao",
        "alcance-longo",
        "arco-do-heroi",
        "bombas",
        "botas-de-ferro",
    },
    "zelda-skyward-sword-hd": {
        "cerimonia-das-asas",
        "espirito-da-espada",
        "primeira-masmorra",
        "chamas-sagradas",
        "mergulho-nas-nuvens",
    },
    "super-mario-64": {"primeira-estrela"},
    "zelda-links-awakening": {"naufrago", "espada-na-praia", "primeiro-instrumento", "gancho"},
}


@pytest.mark.parametrize("pack", sorted(EXPECTED))
def test_drafts_never_unlock_on_their_own(pack):
    r = rules(pack)
    assert set(r) == EXPECTED[pack]
    for rule in r.values():
        # only candidates until the streamer accepts them in the panel; 3 refusals switch them off
        assert rule["confirm"] is True and rule["learned"]["from"] == "pack:rascunho"


def test_metroid_dread_matches_the_item_message():
    r = rules("metroid-dread")
    assert score(r["primeiro-upgrade"], "MISSILE TANK  Missile capacity increased") > 0.8
    assert score(r["primeiro-upgrade"], "Spider Magnet acquired") > 0.8
    assert score(r["gancho-de-energia"], "GRAPPLE BEAM") > 0.8
    assert score(r["gancho-de-energia"], "Grapp1e Bearn") > 0  # OCR mistakes
    assert score(r["bombas"], "BOMB") > 0.8


@pytest.mark.parametrize("pack,selo", [("mario-kart-world", "largada"), ("mario-kart-8-deluxe", "primeira-corrida")])
def test_mario_kart_matches_the_finish_banner(pack, selo):
    r = rules(pack)
    # seen on the real PT-BR screen of both games ("FIM!"): automatic, not a draft
    assert r[selo]["confirm"] is False and "learned" not in r[selo]
    assert score(r[selo], "FIM!") > 0.8  # the game in Portuguese (seen in a PT-BR gameplay video)
    assert score(r[selo], "FINISH!") > 0.8
    assert score(r[selo], "FlNISH") > 0  # one OCR mistake


def test_donkey_kong_bananza_matches_names_on_screen():
    r = rules("donkey-kong-bananza")
    assert score(r["queda-no-subsolo"], "Layer 100  LAGOON LAYER") > 0.8
    assert score(r["nucleo"], "Planet Core") > 0.8
    assert score(r["primeira-transformacao"], "KONG BANANZA") > 0.8
    assert score(r["primeira-transformacao"], "Zebra Bananza awakened") > 0.8
    # another layer is not the first one
    assert score(r["queda-no-subsolo"], "Hilltop Layer") == 0


def test_super_mario_odyssey_matches_moons_and_kingdoms():
    r = rules("super-mario-odyssey")
    assert score(r["primeira-lua"], "YOU GOT A MOON!  Our First Power Moon") > 0.8
    assert score(r["primeira-lua"], "You got a Multi Moon!") > 0.8
    assert score(r["primeiro-reino"], "CASCADE KINGDOM  Fossil Falls") > 0.8
    assert score(r["partida"], "Sand Kingdom") > 0.8
    assert score(r["volta-para-casa"], "Mushroom Kingdom") > 0.8
    assert score(r["lado-oculto"], "Dark Side") > 0.8
    # each kingdom only fires its own selo
    assert score(r["volta-para-casa"], "MUSHROOM KINGD0M") > 0.8  # O read as zero in "Kingdom"
    for other in ["Cascade Kingdom", "Snow Kingdom", "Seaside Kingdom", "Cap Kingdom", "Darker Side"]:
        assert score(r["partida"], other) == 0, other
        assert score(r["volta-para-casa"], other) == 0, other
    assert score(r["primeiro-reino"], "Cap Kingdom") == 0


def test_tears_of_the_kingdom_matches_item_and_ability_names():
    r = rules("zelda-tears-of-the-kingdom")
    assert score(r["mao-nova"], "ULTRAHAND") > 0.8
    assert score(r["semente"], "Ya-ha-ha! You found me!") > 0.8
    assert score(r["semente"], "Korok Seed  Proof that you found a Korok") > 0.8
    assert score(r["chuva-de-estrelas"], "Star Fragment") > 0.8
    assert score(r["primeiro-templo"], "Heart Container") > 0.8
    assert score(r["primeiro-templo"], "Tulin's Vow") > 0.8
    assert score(r["mao-nova"], "Recall") == 0


def test_breath_of_the_wild_matches_item_and_region_names():
    r = rules("zelda-breath-of-the-wild")
    assert score(r["despertar"], "GREAT PLATEAU") > 0.8
    assert score(r["parapente"], "Paraglider") > 0.8
    assert score(r["primeiro-santuario"], "Spirit Orb") > 0.8
    assert score(r["semente-encontrada"], "Yahaha! You found me!") > 0.8
    assert score(r["primeira-besta"], "Mipha's Grace") > 0.8
    assert score(r["primeira-besta"], "Heart Container") > 0.8
    assert score(r["despertar"], "Shrine of Resurrection") == 0


def test_ocarina_of_time_matches_item_and_song_boxes():
    r = rules("zelda-ocarina-of-time")
    assert score(r["primeira-pedra"], "You got the Kokiri's Emerald!") > 0.8
    assert score(r["alcance-longo"], "You got the Hookshot!") > 0.8
    assert score(r["arco-do-heroi"], "You got the Fairy Bow!") > 0.8
    assert score(r["bombas"], "You got a Bomb Bag!") > 0.8
    assert score(r["botas-de-ferro"], "You got the Iron Boots!") > 0.8
    assert score(r["primeira-cancao"], "You learned Zelda's Lullaby!") > 0.8
    # later upgrades are other items
    assert score(r["alcance-longo"], "You got the Longshot!") == 0
    assert score(r["botas-de-ferro"], "You got the Hover Boots!") == 0


def test_skyward_sword_matches_item_and_area_names():
    r = rules("zelda-skyward-sword-hd")
    assert score(r["cerimonia-das-asas"], "You got the Sailcloth!") > 0.8
    assert score(r["espirito-da-espada"], "You got the Goddess Sword!") > 0.8
    assert score(r["primeira-masmorra"], "You got a Heart Container!") > 0.8
    assert score(r["chamas-sagradas"], "MASTER SWORD") > 0.8
    assert score(r["mergulho-nas-nuvens"], "Sealed Grounds") > 0.8
    assert score(r["mergulho-nas-nuvens"], "FARON WOODS") > 0.8
    # the Master Sword is not any goddess blade
    assert score(r["chamas-sagradas"], "Goddess Longsword") == 0


def test_super_mario_64_matches_the_save_question():
    r = rules("super-mario-64")
    assert score(r["primeira-estrela"], "SAVE & CONTINUE  SAVE & QUIT  CONTINUE, DON'T SAVE") > 0.8


def test_links_awakening_matches_item_boxes_and_the_first_line():
    r = rules("zelda-links-awakening")
    assert score(r["naufrago"], "Whew! What a relief! I thought you'd never wake up!") > 0.8
    assert score(r["espada-na-praia"], "You got your sword! It has your name on it!") > 0.8
    assert score(r["primeiro-instrumento"], "You've got the Full Moon Cello!") > 0.8
    assert score(r["primeiro-instrumento"], "Organ of Evening Calm") > 0.8
    assert score(r["gancho"], "You've got the Hookshot!") > 0.8


@pytest.mark.parametrize(
    "pack,texts",
    [
        ("metroid-dread", ["Energy 99", "Artaria", "Save Station", "Map", "Pause"]),
        ("mario-kart-world", ["1st", "Lap 3/3", "Grand Prix", "Knockout Tour", "Free Roam", "150cc"]),
        ("mario-kart-8-deluxe", ["1st", "Lap 3/3", "Grand Prix", "Mushroom Cup", "Time Trials", "200cc"]),
        ("donkey-kong-bananza", ["Ingot Isle", "Gold 1200", "Banandium Gem", "Fossils 3", "Shop", "Map"]),
        ("super-mario-odyssey", ["Crazy Cap", "Odyssey", "Checkpoint Flag", "Coins 250", "Snapshot Mode", "Map"]),
        (
            "zelda-tears-of-the-kingdom",
            ["Fuse", "Ascend", "Recall", "Lookout Landing", "Rupees 300", "Zonai Charge", "Shrine of Light"],
        ),
        (
            "zelda-breath-of-the-wild",
            ["Sheikah Slate", "Magnesis", "Hateno Village", "Stamina Vessel", "Kakariko Village", "Map"],
        ),
        (
            "zelda-ocarina-of-time",
            ["Deku Stick", "Rupees", "Kokiri Forest", "Hyrule Field", "Ocarina", "Slingshot", "Megaton Hammer"],
        ),
        (
            "zelda-skyward-sword-hd",
            ["Skyloft", "Knight Academy", "Bazaar", "Gratitude Crystal", "Bird Statue", "Rupees 120", "Beetle"],
        ),
        ("super-mario-64", ["BOB-OMB BATTLEFIELD", "COURSE 1", "PRESS START", "x 12", "PAUSE", "EXIT COURSE"]),
        (
            "zelda-links-awakening",
            ["Mabe Village", "Toronbo Shores", "BowWow", "Secret Seashell", "Rupees 200", "Bombs 10", "Shield"],
        ),
    ],
)
def test_drafts_ignore_other_text(pack, texts):
    for rule in rules(pack).values():
        for text in texts:
            assert score(rule, text) == 0, text
