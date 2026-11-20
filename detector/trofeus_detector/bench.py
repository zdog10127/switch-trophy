"""A synthetic benchmark for the AI watcher: rendered game-like frames with a known truth (docs/DETECCAO.md, "Avaliar a IA").

No game art: plain gradients, shapes, a HUD and text drawn with OpenCV fonts. Each scenario is a few seconds of
frames: gameplay filler, "event" screens (the banner a game shows when a goal is done, in English and Portuguese, in
different sizes and fonts) and hard negatives (a dialogue that names the item, a shop, a menu, a map label, a HUD
counter). It tells models apart (who reads text, who invents events); it does not replace a real recording, since
real game fonts are harder.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from .evaluate import Truth

W, H = 1280, 720
FONTS = [cv2.FONT_HERSHEY_SIMPLEX, cv2.FONT_HERSHEY_DUPLEX, cv2.FONT_HERSHEY_TRIPLEX]


@dataclass
class Scene:
    kind: str  # banner | dialog | shop | menu | map | hud
    lines: list[str]
    selo: str | None = None  # the selo this scene completes (events only)
    seconds: float = 4.0


# per game: events (selo, English text, Portuguese text) and hard negatives
BENCH: dict[str, dict[str, Any]] = {
    "la": {
        "events": [
            ("espada-na-praia", "YOU GOT YOUR SWORD!", "VOCE PEGOU SUA ESPADA!"),
            ("gancho", "YOU GOT THE HOOKSHOT!", "VOCE PEGOU O GANCHO!"),
            ("primeiro-instrumento", "YOU GOT THE FULL MOON CELLO!", "VOCE PEGOU O VIOLONCELO DA LUA CHEIA!"),
            ("pena-voadora", "YOU GOT THE ROC'S FEATHER!", "VOCE PEGOU A PENA DE ROC!"),
        ],
        "negatives": [
            Scene("dialog", ["Marin: Link, did you find", "your sword yet?"]),
            Scene("dialog", ["Tarin: I heard the Hookshot is", "somewhere in the Bottle Grotto."]),
            Scene("shop", ["Buy BOMBS for 25 rupees?", "Yes      No"]),
            Scene("menu", ["ITEMS", "MAP", "SAVE", "OPTIONS"]),
            Scene("hud", ["Secret Seashell 3/50"]),
            Scene("map", ["Mabe Village", "Koholint Prairie", "Tal Tal Heights"]),
            Scene("dialog", ["Owl: Seek the eight instruments", "of the Sirens."]),
        ],
    },
    "smo": {
        "events": [
            ("primeira-lua", "You got a Power Moon!", "Voce obteve uma Power Moon!"),
            ("partida", "SAND KINGDOM", "REINO DAS AREIAS"),
            ("primeiro-reino", "CASCADE KINGDOM", "REINO DAS CASCATAS"),
            ("volta-para-casa", "MUSHROOM KINGDOM", "REINO DOS COGUMELOS"),
            ("lado-oculto", "DARK SIDE KINGDOM", "REINO DO LADO ESCURO"),
        ],
        "negatives": [
            Scene("dialog", ["Toadette: The Cascade Kingdom", "is that way, Mario!"]),
            Scene("map", ["Sand Kingdom", "Cascade Kingdom", "Wooded Kingdom"]),
            Scene("hud", ["Power Moons: 12", "Coins: 250"]),
            Scene("shop", ["Crazy Cap: Buy this cap", "for 100 coins?"]),
            Scene("menu", ["OPTIONS", "SAVE", "MAP", "GAME OVER?"]),
            Scene("dialog", ["Cappy: We need Power Moons to", "power up the airship!"]),
        ],
    },
}


def _background(noise: np.ndarray, t: float, seed: int) -> np.ndarray:
    """Scenery that moves a little every frame, like a game being played."""
    r = random.Random(seed)
    c1 = np.array([r.randint(40, 160) for _ in range(3)], np.float32)
    c2 = np.array([r.randint(60, 200) for _ in range(3)], np.float32)
    grad = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
    img = (c1 * (1 - grad) + c2 * grad) * np.ones((1, W, 1), np.float32)
    img = np.clip(img + np.roll(noise, int(t * 37) % W, axis=1), 0, 255).astype(np.uint8)  # film grain that moves
    for k in range(5):
        x = int((r.randint(0, W) + t * (20 + 8 * k)) % W)
        cv2.circle(img, (x, r.randint(150, 600)), r.randint(40, 120), tuple(int(v) for v in (c2 * 0.6)), -1)
    return img


def _hud(img: np.ndarray) -> None:
    for i in range(3):
        cv2.circle(img, (60 + i * 55, 55), 20, (40, 40, 220), -1)
    cv2.putText(img, "x 12", (1130, 62), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2, cv2.LINE_AA)


def _text(img: np.ndarray, text: str, org: tuple[int, int], scale: float, thick: int, font: int) -> None:
    cv2.putText(img, text, org, font, scale, (0, 0, 0), thick + 3, cv2.LINE_AA)
    cv2.putText(img, text, org, font, scale, (255, 255, 255), thick, cv2.LINE_AA)


def render(scene: Scene, t: float, noise: np.ndarray, seed: int, text_seed: int) -> np.ndarray:
    img = _background(noise, t, seed)
    _hud(img)
    r = random.Random(text_seed)
    font = FONTS[r.randrange(len(FONTS))]
    if scene.kind == "banner":
        scale = r.uniform(1.5, 2.3)
        thick = r.choice([3, 4])
        text = scene.lines[0]
        (tw, th), _ = cv2.getTextSize(text, font, scale, thick)
        while tw > W - 160:
            scale *= 0.9
            (tw, th), _ = cv2.getTextSize(text, font, scale, thick)
        y = r.randint(300, 520)
        cv2.rectangle(img, (max(20, (W - tw) // 2 - 30), y - th - 24), (min(W - 20, (W + tw) // 2 + 30), y + 28), (25, 25, 25), -1)
        _text(img, text, ((W - tw) // 2, y), scale, thick, font)
    elif scene.kind in ("dialog", "shop"):
        cv2.rectangle(img, (80, 500), (W - 80, 690), (25, 25, 25), -1)
        cv2.rectangle(img, (80, 500), (W - 80, 690), (230, 230, 230), 3)
        for i, line in enumerate(scene.lines):
            _text(img, line, (120, 565 + i * 55), r.uniform(0.95, 1.2), 2, font)
    elif scene.kind == "menu":
        cv2.rectangle(img, (400, 120), (880, 560), (25, 25, 25), -1)
        for i, line in enumerate(scene.lines):
            _text(img, line, (470, 200 + i * 90), 1.1, 2, font)
    elif scene.kind == "map":
        for i, line in enumerate(scene.lines):
            _text(img, line, (r.randint(150, 800), 200 + i * 130), 0.7, 1, font)
    elif scene.kind == "hud":
        for i, line in enumerate(scene.lines):
            _text(img, line, (60, 650 - i * 45), 0.8, 2, font)
    return img


def make_bench(game: str, selos: list[dict[str, Any]], fps: float = 3.0, seed: int = 0):
    """(frames, truth) for a game: scenarios in a shuffled order, filler gameplay between them."""
    spec = BENCH[game]
    ids = {s["id"] for s in selos}
    rng_py = random.Random(seed)
    scenes: list[Scene] = []
    for i, (selo, en, pt) in enumerate(spec["events"]):
        if selo not in ids:
            continue
        scenes.append(Scene("banner", [en if (i + seed) % 2 == 0 else pt], selo=selo, seconds=4.0))
    scenes += [Scene(s.kind, s.lines, None, 5.0) for s in spec["negatives"]]
    rng_py.shuffle(scenes)
    noise = np.random.default_rng(seed).normal(0, 6, (H, W, 3)).astype(np.float32)
    frames: list[tuple[float, np.ndarray]] = []
    events: list[tuple[float, str]] = []
    t = 0.0
    step = 1.0 / fps
    n = 0
    filler = Scene("hud", [], None, 6.0)  # gameplay only: the HUD, no words

    def play(scene: Scene, scene_seed: int) -> None:
        nonlocal t, n
        end = t + scene.seconds
        while t < end:
            frames.append((t, render(scene, t, noise, scene_seed, scene_seed * 7 + 1)))
            t += step
            n += 1

    play(filler, 1)
    for k, sc in enumerate(scenes):
        if sc.selo:
            events.append((t, sc.selo))
        play(sc, 100 + k)
        play(filler, 200 + k)
    return frames, Truth(events=events, tolerance=12.0, game=game)
