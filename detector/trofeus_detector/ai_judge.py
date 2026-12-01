"""AI watcher ("IA assiste"): a vision model looks at the capture frames and says which selos just happened.

Off by default (CLAUDE.md, rule 2). When the user turns it on, a frame goes to the chosen model only when the
screen changed enough since the last one sent, at most once per `interval`, and never above `max_per_hour`:

- `anthropic`: cloud, key in the ANTHROPIC_API_KEY of the detector process. The frame leaves this PC.
- `ollama`: a vision model running on this PC (OLLAMA_HOST). Nothing leaves it.

The model answers with JSON: the selos (from the ones still locked) that the frame shows being completed
right now, each with a confidence. >= UNLOCK_AT unlocks by itself (with the usual undo); anything lower is dropped.
Standard library for the HTTP calls; OpenCV only to shrink and compare frames.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import threading
import unicodedata
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable

import cv2
import numpy as np

from .keywords import keyword_score
from .packs import prereqs_met
from .screens import analyze

log = logging.getLogger("trofeus.ai")

DEFAULT_INTERVAL_S = 8.0
MAX_PER_HOUR = 600
CHANGE_MEAN = 2.0  # mean abs difference (0..255) of 64x36 gray thumbnails that counts as "the screen changed"
CHANGE_PIXELS = 0.01  # ...or this share of the thumbnail changed a lot (a banner popping up on a still screen)
SEND_WIDTH = 1280
PROGRESS_AT = 0.9  # selos that need a running total must be this sure AND show proof on screen
UNLOCK_AT = 0.75  # at or above: the selo is unlocked by itself; below: ignored (the AI never sends candidates)
COOLDOWN_S = 120.0
QUOTE_MEMORY_S = 30.0  # a quote that completed a selo cannot complete another one within this time
CUT_MEAN = 28.0  # mean abs difference of two consecutive frames that is a scene cut / fade (a result screen, a cutscene)
SETTLE_S = 0.8  # wait this long after a cut so the new screen is fully there before looking
BURST_GAP_S = 3.0  # at most one event-driven image look this often
BUFFER_S = 3.0  # recent frames kept to pick the sharpest one
BUFFER_EVERY_S = 0.4
TEXT_GAP_S = 2.0  # at most one text look this often (it is cheap: no image)
TEXT_REPEAT_S = 20.0  # a line that stays on screen is not "new" again before this
TEXT_MAX_PER_HOUR = 1800
MIN_TEXT_LETTERS = 4
MAX_BACKOFF_S = 300.0
TIMEOUT_S = 120.0  # the first Ollama call also loads the model into memory

DEFAULT_MODELS = {"anthropic": "claude-haiku-5-5", "ollama": "qwen3-vl:4b"}

SYSTEM = (
    "You watch a live Nintendo Switch capture to award achievement stamps (\"selos\"). "
    "You get one frame, the game name and a list of selos still locked, each with an id, a name and a description. "
    "Say which selos this frame shows being completed RIGHT NOW: an item-obtained banner, a result or victory screen, "
    "a cutscene that clearly ends the goal. "
    "Do NOT report a selo because the goal is merely mentioned, ongoing, upcoming, in a menu, in a shop, in a tutorial "
    "or in a dialogue, nor because the screen shows the related item, enemy, place or a counter that is not finished. "
    "A HUD counter, a progress bar, a map or a menu showing SOME collectibles is NOT completion. "
    "Read the description literally: a different kind of collectible, a different place or a different amount does not count "
    "(for example, ordinary coins are not special or regional coins). "
    "Selos marked [PROGRESSO] need a running total (all of something, N times): report one only when the frame itself shows "
    "the total reached or an explicit completion message, and put in \"quote\" the exact words or numbers you can read on "
    "screen that prove it (for example \"50/50\"). Without such a quote, leave it out. "
    "If unsure, leave it out. "
    "Refer to a selo by its exact name. "
    'Answer with JSON only, no explanation: {"events":[{"selo":"<selo name>","confidence":0.0-1.0,"quote":"<text read on screen>"}]} '
    'and {"events":[]} when nothing qualifies. Use 0.9+ only when the frame leaves no doubt; below 0.75 the selo is not awarded.'
)

# What a single frame can and cannot prove (see selo_kind).
CHALLENGE_RE = re.compile(r"\bsem\b|menos de|em menos|sozinh[oa]|nenhum|\bnunca\b", re.I)
PROGRESS_RE = re.compile(
    r"\btod[oa]s?\b|\bcada\b|\binteir[oa]s?\b|\bsomad[oa]s?\b|\bseguid[oa]s?\b|\bdiferentes\b|\bcomplet[oa]s?\b|\d{2,}"
    r"|\b(dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|quarenta|cinquenta|cem)\b",
    re.I,
)


def selo_kind(selo: dict[str, Any]) -> str:
    """"challenge": a condition over time or a missing event ("sem dano", "em menos de"): one frame cannot prove it,
    so the AI never awards it. "counted": the detector counts its events itself (counters.py). "progress": a
    running total ("todas as moedas", "50 luas"): needs proof on screen. "event": a single moment."""
    if selo.get("counter") or selo.get("playtime"):
        return "counted"  # counted by the detector, or play time measured by the app
    text = f'{selo.get("name", "")}. {selo.get("description", "")}'
    if CHALLENGE_RE.search(text):
        return "challenge"
    if PROGRESS_RE.search(text):
        return "progress"
    return "event"


@dataclass
class AiHit:
    selo_id: str
    confidence: float
    detail: str
    quote: str = ""

    @property
    def kind(self) -> str:
        return "unlock"


class AiError(Exception):
    def __init__(self, message: str, fatal: bool = False):
        super().__init__(message)
        self.fatal = fatal  # bad key / unknown model: retrying will not help


def shrink_jpeg(frame: np.ndarray, width: int = SEND_WIDTH, quality: int = 78) -> bytes:
    h, w = frame.shape[:2]
    if w > width:
        frame = cv2.resize(frame, (width, round(h * width / w)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise ValueError("não deu para codificar o frame")
    return buf.tobytes()


def thumbnail(frame: np.ndarray) -> np.ndarray:
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY) if frame.ndim == 3 else frame
    return cv2.resize(g, (64, 36), interpolation=cv2.INTER_AREA).astype(np.int16)


def build_prompt(game: str, selos: list[dict[str, Any]], kinds: dict[str, str] | None = None) -> str:
    """The selo list for the model: name, description, what shows on screen when it is done (`proof`, if the pack
    says), and [PROGRESSO] for a total or for a selo the player already undid once (it needs written proof)."""
    lines = []
    for s in selos:
        kind = (kinds or {}).get(s["id"]) or selo_kind(s)
        line = f'- {s.get("name", "")}: {s.get("description", "")}'
        if s.get("proof"):
            line += f' (on screen: {s["proof"]})'
        if kind == "progress":
            line += " [PROGRESSO]"
        lines.append(line)
    return f"Game: {game}\nSelos still locked:\n" + "\n".join(lines)


SYSTEM_TEXT = (
    "You read text taken by OCR from the screen of a live Nintendo Switch game, to award achievement stamps (\"selos\"). "
    "You get the game name, the selos still locked (name and description) and the text lines: the NEW ones just appeared, "
    "the others were already there. Say which selos the NEW lines show being completed RIGHT NOW: an item-obtained "
    "message, a result or victory message, a message that clearly ends the goal. "
    "A line of dialogue, a menu label, an item or place name on its own, a tutorial hint or a shop text is NOT completion. "
    "The OCR can misspell words. Read each description literally: a different kind of collectible, place or amount does "
    "not count. Selos marked [PROGRESSO] need a running total: report one only when a line says the total was reached. "
    "In \"quote\" copy, word for word, the line that proves it. If unsure, leave it out. "
    "Refer to a selo by its exact name. "
    'Answer with JSON only, no explanation: {"events":[{"selo":"<selo name>","confidence":0.0-1.0,"quote":"<line>"}]} '
    'and {"events":[]} when nothing qualifies. Use 0.9+ only when the text leaves no doubt; below 0.75 the selo is not awarded.'
)


def build_schema(names: list[str]) -> dict[str, Any]:
    """JSON schema for Ollama structured outputs: the selo can only be one of the names, so it is never garbled."""
    return {
        "type": "object",
        "properties": {
            "events": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "selo": {"type": "string", "enum": names},
                        "confidence": {"type": "number"},
                        "quote": {"type": "string"},
                    },
                    "required": ["selo", "confidence", "quote"],
                },
            }
        },
        "required": ["events"],
    }


def build_text_prompt(
    game: str, selos: list[dict[str, Any]], new: list[str], lines: list[str], kinds: dict[str, str] | None = None
) -> str:
    newset = set(new)
    others = [l for l in lines if l not in newset]
    return (
        build_prompt(game, selos, kinds)
        + "\n\nNEW text on screen:\n"
        + "\n".join(f"> {l}" for l in new)
        + ("\n\nOther text on screen:\n" + "\n".join(f"> {l}" for l in others) if others else "")
    )


# words every "you got it" banner and every description share: they say nothing about WHICH selo
STOPWORDS = frozenset(
    "you got the your and for with this that was have has not are his her its from into your voce pegou obteve "
    "uma uns umas para com que sua seu suas seus por mais ate nos nas dos das tem foi pelo pela".split()
)


def _words(t: str) -> set[str]:
    return {w for w in _fold(t).split() if len(w) >= 3 and w not in STOPWORDS}


def one_selo_per_quote(hits: list[AiHit], selos: list[dict[str, Any]]) -> list[AiHit]:
    """A small model often reuses ONE banner for several selos ("YOU GOT YOUR SWORD" for the sword and for the bow).
    A banner completes one goal: of the hits that share a quote, keep the selo whose words (name, description,
    proof, keywords) overlap the quote most; if none overlaps more than the rest, keep none (ambiguous)."""
    by_quote: dict[str, list[AiHit]] = {}
    for h in hits:
        by_quote.setdefault(_fold(h.quote), []).append(h)
    info = {s["id"]: s for s in selos}
    out: list[AiHit] = []
    for key, group in by_quote.items():
        if len(group) == 1 or not key:
            out.extend(group)
            continue
        q = _words(key)

        def overlap(h: AiHit) -> int:
            s = info.get(h.selo_id, {})
            text = " ".join([str(s.get("name", "")), str(s.get("description", "")), str(s.get("proof", "")), *map(str, s.get("keywords") or [])])
            return len(q & _words(text))

        ranked = sorted(group, key=overlap, reverse=True)
        if overlap(ranked[0]) > overlap(ranked[1]):
            out.append(ranked[0])
            log.info("IA citou a mesma frase para %d selos: fico com %s", len(group), ranked[0].selo_id)
        else:
            log.info("IA citou a mesma frase para %d selos e não dá para saber qual: nenhum é concedido", len(group))
    return out


NUMBER_WORDS = {
    "dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7, "oito": 8, "nove": 9, "dez": 10,
    "vinte": 20, "trinta": 30, "quarenta": 40, "cinquenta": 50, "cem": 100,
}  # fmt: skip
COMPLETION_WORDS = frozenset(
    "complete completed completo completa concluido concluida todos todas all maximum maximo full".split()
)


def progress_targets(selo: dict[str, Any]) -> set[int]:
    """The numbers a total selo asks for ("Tenha 20 coracoes" -> {20})."""
    text = f'{selo.get("name", "")} {selo.get("description", "")}'
    nums = {int(n) for n in re.findall(r"\d+", text)}
    return nums | {NUMBER_WORDS[w] for w in _fold(text).split() if w in NUMBER_WORDS}


def proves_total(selo: dict[str, Any], quote: str) -> bool:
    """A total is proven by words on screen that say so: the target number, a full fraction ("50/50"), "100%" or a
    completion word. An item-obtained message ("You got a heart!") only says one more was picked up."""
    if any(a == b for a, b in re.findall(r"(\d+)\s*/\s*(\d+)", quote)):
        return True
    if "100%" in quote or {int(n) for n in re.findall(r"\d+", quote)} & progress_targets(selo):
        return True
    return bool(set(_fold(quote).split()) & COMPLETION_WORDS)


def copied_from_prompt(selo: dict[str, Any], quote: str) -> bool:
    """The model "quotes" the selo's own description from the prompt instead of something on screen (seen with the
    7b: quote 'Obtenha as bombas' for the Bombs selo). A short banner that merely appears inside the description
    (SAND KINGDOM) is not a copy: only a near-total match counts."""
    from difflib import SequenceMatcher

    q = _fold(quote)
    if len(q) < 12:
        return False
    return any(SequenceMatcher(None, q, _fold(str(t))).ratio() >= 0.85 for t in (selo.get("description"), selo.get("proof")) if t)


def inside_prompt_text(selo: dict[str, Any], quote: str) -> bool:
    """The quote is a piece of the selo's own description or proof (words the model read in the prompt)."""
    q = _fold(quote)
    return len(q) >= 12 and any(q in _fold(str(t)) for t in (selo.get("description"), selo.get("proof")) if t)


def _fold(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", unicodedata.normalize("NFD", str(t)).encode("ascii", "ignore").decode().lower()).strip()


def match_name(name: Any, names: dict[str, str]) -> str | None:
    """The selo id whose name best matches what the model wrote (small models misspell and shorten)."""
    from difflib import SequenceMatcher

    # the prompt lists "- Name: description": a small model often writes the whole line back as the name
    text = str(name)
    head = re.split(r"\s*[:—]\s*", text, maxsplit=1)[0]
    best, best_id = 0.0, None
    for candidate in dict.fromkeys([text, head]):
        n = _fold(candidate)
        if not n:
            continue
        for sid, nm in names.items():
            r = 1.0 if _fold(nm) == n else SequenceMatcher(None, n, _fold(nm)).ratio()
            if r > best:
                best, best_id = r, sid
    return best_id if best >= 0.75 else None


def parse_events(
    text: str, valid: set[str], order: list[str] | None = None, names: dict[str, str] | None = None
) -> list[AiHit]:
    """Pulls the events out of the model's answer, tolerating code fences and extra prose.
    A selo comes by name (`selo`, matched loosely: small models garble long ids), by number (`n`) or by id."""
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return []
    try:
        data = json.loads(m.group(0))
    except json.JSONDecodeError:
        return []
    events = data.get("events") if isinstance(data, dict) else None
    out: dict[str, AiHit] = {}
    for e in events if isinstance(events, list) else []:
        if not isinstance(e, dict):
            continue
        sid = e.get("id")
        n = e.get("n")
        if names and e.get("selo"):
            sid = match_name(e.get("selo"), names)
            if sid is None:
                log.info("IA citou um selo que não existe: %s", e.get("selo"))
                continue
        if order and isinstance(n, (int, float, str)) and str(n).strip().isdigit() and 1 <= int(str(n).strip()) <= len(order):
            sid = order[int(str(n).strip()) - 1]
        if sid not in valid:
            if sid is not None or n is not None:
                log.info("IA citou um selo que não existe: %s", sid if sid is not None else f"n={n}")
            continue
        e = {**e, "id": sid}
        try:
            conf = float(e.get("confidence", 0))
        except (TypeError, ValueError):
            continue
        if conf < UNLOCK_AT:
            continue
        conf = min(conf, 0.99)
        prev = out.get(e["id"])
        if prev is None or conf > prev.confidence:
            quote = str(e.get("quote") or e.get("evidence") or "").strip()[:100]
            out[e["id"]] = AiHit(e["id"], round(conf, 4), f"IA: {quote}", quote)
    return list(out.values())


# ---- providers: (jpeg bytes, system, prompt) -> the model's text ----

def _post(url: str, body: dict, headers: dict[str, str]) -> dict:
    req = urllib.request.Request(
        url, data=json.dumps(body).encode("utf-8"), method="POST", headers={"content-type": "application/json", **headers}
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", "replace")[:200]
        except Exception:  # noqa: BLE001
            pass
        raise AiError(f"HTTP {e.code}: {detail}", fatal=e.code in (400, 401, 403, 404)) from e
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise AiError(f"sem resposta do modelo: {e}") from e


AskFn = Callable[..., str]  # (jpeg | None, system, prompt, schema | None) -> the model's text


def anthropic_ask(model: str, api_key: str) -> AskFn:
    def ask(jpeg: bytes | None, system: str, prompt: str, schema: dict | None = None) -> str:
        content: list[dict] = []
        if jpeg is not None:
            content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(jpeg).decode()}})
        content.append({"type": "text", "text": prompt})
        data = _post(
            "https://api.anthropic.com/v1/messages",
            {
                "model": model,
                "max_tokens": 600,
                "thinking": {"type": "disabled"},  # a short JSON answer: no reasoning tokens to pay for or to eat max_tokens
                "system": system,
                "messages": [{"role": "user", "content": content}],
            },
            {"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        )
        return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")

    return ask


def ollama_ask(model: str, host: str) -> AskFn:
    # A short JSON answer. In JSON mode without a schema a plain model can run on to the cap (the 3b went from 4 s
    # to 50 s per look with a cap of 600), so the cap stays small; a thinking model (qwen3-vl) needs room to think.
    budget = 800 if "qwen3" in model.lower() else 160
    def ask(jpeg: bytes | None, system: str, prompt: str, schema: dict | None = None) -> str:
        user: dict[str, Any] = {"role": "user", "content": prompt}
        if jpeg is not None:
            user["images"] = [base64.b64encode(jpeg).decode()]
        data = _post(
            f"{host.rstrip('/')}/api/chat",
            {
                "model": model,
                "stream": False,
                "format": schema or "json",  # a schema makes Ollama constrain the answer (structured outputs)
                "keep_alive": "30m",  # keep the model in memory between looks
                "options": {"temperature": 0, "num_predict": budget},
                # no num_ctx here: a different value from other clients makes Ollama reload the model
                "messages": [{"role": "system", "content": system}, user],
            },
            {},
        )
        return str((data.get("message") or {}).get("content", ""))

    return ask


def make_ask(provider: str, model: str = "", env: dict[str, str] | None = None) -> tuple[AskFn | None, str]:
    """Returns (ask, model) or (None, reason) when the provider cannot be used."""
    env = os.environ if env is None else env
    model = model.strip()
    if provider == "ollama" and model.lower().startswith("claude"):
        model = ""  # a cloud name left in the field after switching provider: Ollama would answer 404
    model = model or DEFAULT_MODELS.get(provider, "")
    if provider == "anthropic":
        key = env.get("ANTHROPIC_API_KEY", "").strip()
        if not key:
            return None, "defina ANTHROPIC_API_KEY no ambiente do hub, ou use o modelo local (Ollama)"
        return anthropic_ask(model, key), model
    if provider == "ollama":
        return ollama_ask(model, env.get("OLLAMA_HOST", "http://localhost:11434")), model
    return None, f"provedor desconhecido: {provider}"


CONFIRM_SYSTEM = (
    "You are a strict second reviewer for achievement stamps (\"selos\") in a live Nintendo Switch capture. "
    "A cheaper local detector says this frame shows the goal of a selo being completed right now. "
    "Answer true only if the frame itself clearly shows it: an item-obtained banner, a result or victory screen, a message "
    "that ends the goal. A HUD counter, a menu, a map, a dialogue, a shop, the related item or place, a counter that is "
    "not finished, or a different kind of collectible does NOT count. Read the description literally. If unsure, answer false. "
    'Answer with JSON only: {"completed":true|false,"reason":"<short>"}'
)


def make_confirmer(api_key: str, model: str = "") -> Callable[[bytes, dict[str, Any], str], bool | None]:
    """Second opinion from the cloud model (Claude) for a hit the local model found. True/False, None if unclear."""
    ask = anthropic_ask(model or DEFAULT_MODELS["anthropic"], api_key)

    def confirm(jpeg: bytes, selo: dict[str, Any], quote: str) -> bool | None:
        prompt = chr(10).join(
            [
                f'Selo: {selo.get("name", "")}: {selo.get("description", "")}',
                f'The local detector read: "{quote or "(nothing quoted)"}".',
                "Does THIS frame show that goal being completed right now?",
            ]
        )
        text = ask(jpeg, CONFIRM_SYSTEM, prompt, None)
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            return None
        try:
            v = json.loads(m.group(0)).get("completed")
        except json.JSONDecodeError:
            return None
        return v if isinstance(v, bool) else None

    return confirm


def make_verifier(ocr_factory: Callable[[], Any]) -> Callable[[np.ndarray, str], bool]:
    """Checks that the text the model says it read is really on the frame (local OCR, a reader of its own)."""
    state: dict[str, Any] = {"reader": None, "tried": False}

    def verify(frame: np.ndarray, quote: str) -> bool:
        if not state["tried"]:
            state["tried"] = True
            try:
                state["reader"] = ocr_factory()
            except Exception as e:  # noqa: BLE001
                log.warning("OCR indisponível para conferir a IA: %s", e)
        reader = state["reader"]
        if reader is None or not hasattr(reader, "read_lines"):
            return False
        h = frame.shape[0]
        if h > 720:
            frame = cv2.resize(frame, (round(frame.shape[1] * 720 / h), 720), interpolation=cv2.INTER_AREA)
        text = " ".join(t for _, t, c in reader.read_lines(frame) if c >= 0.5)
        return keyword_score(quote, text) > 0

    return verify


@dataclass
class AiJudge:
    """Feed it frames with `observe`; it returns the selos the model saw completed."""

    selos: list[dict[str, Any]]
    game: str
    ask: AskFn
    interval: float = DEFAULT_INTERVAL_S
    max_per_hour: int = MAX_PER_HOUR
    clock: Callable[[], float] = time.monotonic
    inline: bool = False
    cooldown: float = COOLDOWN_S
    fired: set[str] = field(default_factory=set)
    muted: set[str] = field(default_factory=set)
    disabled: str | None = None
    verify: Callable[[np.ndarray, str], bool] | None = None
    calls: int = 0
    _last_fire: dict[str, float] = field(default_factory=dict)
    _sent: np.ndarray | None = None
    _next: float = 0.0  # when the next image look is due
    _backoff_until: float = 0.0  # after a failed call, nothing is asked before this
    _fails: int = 0
    _window: list[float] = field(default_factory=list)
    _thread: threading.Thread | None = None
    _pending: list[AiHit] = field(default_factory=list)
    _prev_progress: set[str] = field(default_factory=set)
    _quotes: dict[str, tuple[str, float]] = field(default_factory=dict)  # recent quote -> (selo it was awarded to, when)
    _kind: dict[str, str] = field(default_factory=dict)
    negatives: dict[str, int] = field(default_factory=dict)  # per selo: how many AI unlocks the player undid
    _seen_text: dict[str, float] = field(default_factory=dict)
    _text_new: list[str] = field(default_factory=list)
    _text_all: list[str] = field(default_factory=list)
    _text_next: float = 0.0
    _text_window: list[float] = field(default_factory=list)
    _buf: list[tuple[float, np.ndarray]] = field(default_factory=list)
    _prev_thumb: np.ndarray | None = None
    _burst_at: float | None = None
    _last_look: float = float("-inf")
    _band: str | None = None
    _blank: bool = False
    confirm_hit: Callable[[bytes, dict[str, Any], str], bool | None] | None = None

    def __post_init__(self) -> None:
        self._kind = {s["id"]: selo_kind(s) for s in self.selos}

    @property
    def count(self) -> int:
        return len(self.selos)

    def effective_kind(self, selo_id: str) -> str:
        """The selo's kind, made stricter by the player's undos: once undone, an event needs written proof like a
        total; undone twice, the AI keeps quiet about it ("muted")."""
        base = self._kind.get(selo_id, "event")
        n = self.negatives.get(selo_id, 0)
        if base in ("event", "progress") and n >= 2:
            return "muted"
        if base == "event" and n >= 1:
            return "progress"
        return base

    def _reject_repeats(self, hits: list[AiHit]) -> list[AiHit]:
        """A banner that already completed one selo cannot complete another soon after (the 3b answered
        "YOU GOT YOUR SWORD" for the sword and, a look later, for the bow)."""
        now = self.clock()
        out: list[AiHit] = []
        for h in hits:
            key = _fold(h.quote)
            used = self._quotes.get(key)
            if key and used and used[0] != h.selo_id and now - used[1] < QUOTE_MEMORY_S:
                log.info('IA ignorada em %s: a frase "%s" já valeu para %s', h.selo_id, h.quote, used[0])
                continue
            if key:
                self._quotes[key] = (h.selo_id, now)
            out.append(h)
        self._quotes = {k: v for k, v in self._quotes.items() if now - v[1] < QUOTE_MEMORY_S}
        return out

    def _kinds(self, selos: list[dict[str, Any]]) -> dict[str, str]:
        return {s["id"]: self.effective_kind(s["id"]) for s in selos}

    def _changed(self, frame: np.ndarray) -> bool:
        t = thumbnail(frame)
        if self._sent is not None:
            d = np.abs(t - self._sent)
            if float(d.mean()) < CHANGE_MEAN and float((d > 40).mean()) < CHANGE_PIXELS:
                return False
        self._sent = t
        return True

    def _budget_ok(self, now: float) -> bool:
        self._window = [t for t in self._window if now - t < 3600]
        return len(self._window) < self.max_per_hour

    def _remember(self, frame: np.ndarray, now: float) -> None:
        """Keeps the last few seconds of frames and notices scene cuts (they schedule an event-driven look)."""
        thumb = thumbnail(frame)
        if self._prev_thumb is not None and float(np.abs(thumb - self._prev_thumb).mean()) >= CUT_MEAN:
            self._burst_at = now + SETTLE_S
        self._prev_thumb = thumb
        # screen detectors (screens.py): a blank screen is never looked at; a text band that just appeared
        # (a banner, a dialog box) asks for a look right away
        state = analyze(frame)
        self._blank = state.blank
        if state.band and state.band != self._band:
            self._burst_at = now + 0.3
        self._band = state.band
        if self._blank:
            return
        if not self._buf or now - self._buf[-1][0] >= BUFFER_EVERY_S:
            self._buf.append((now, frame))
        self._buf = [(t, f) for t, f in self._buf if now - t <= BUFFER_S]

    def best_frame(self, fallback: np.ndarray) -> np.ndarray:
        """The sharpest of the recent frames: a banner or a text box adds edges, a fade or a blur removes them."""
        best, best_score = fallback, -1.0
        for _, f in [*self._buf, (0.0, fallback)]:
            g = cv2.cvtColor(cv2.resize(f, (320, 180), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY) if f.ndim == 3 else f
            score = float(cv2.Laplacian(g, cv2.CV_64F).var())
            if score > best_score:
                best, best_score = f, score
        return best

    def _confirm(self, hits: list[AiHit], frame: np.ndarray, locked: list[dict[str, Any]]) -> list[AiHit]:
        """Second opinion (the cloud model) before a hit is awarded; a failure of the second opinion lets it through."""
        if self.confirm_hit is None or not hits:
            return hits
        by_id = {s["id"]: s for s in locked}
        jpeg = shrink_jpeg(frame)
        out: list[AiHit] = []
        for h in hits:
            try:
                verdict = self.confirm_hit(jpeg, by_id[h.selo_id], h.quote)
            except Exception as e:  # noqa: BLE001
                log.warning("confirmação na nuvem falhou (%s): vale a leitura local", e)
                verdict = None
            if verdict is False:
                log.info("nuvem recusou %s: não foi concedido", h.selo_id)
            else:
                if verdict is True:
                    log.info("nuvem confirmou %s", h.selo_id)
                out.append(h)
        return out

    def _ask(self, jpeg: bytes | None, system: str, prompt: str, schema: dict | None) -> str | None:
        """One model call; on failure it backs off and returns None."""
        try:
            return self.ask(jpeg, system, prompt, schema)
        except AiError as e:
            self._fails += 1
            self._backoff_until = self.clock() + min(MAX_BACKOFF_S, self.interval * (2 ** min(self._fails, 6)))
            if e.fatal:
                self.disabled = str(e)
                log.error("IA assiste desligada: %s", e)
            else:
                log.warning("IA assiste falhou (%d): %s", self._fails, e)
        except Exception as e:  # noqa: BLE001
            self._fails += 1
            self._backoff_until = self.clock() + min(MAX_BACKOFF_S, self.interval * (2 ** min(self._fails, 6)))
            log.warning("IA assiste falhou: %s", e)
        return None

    @staticmethod
    def _names(locked: list[dict[str, Any]]) -> dict[str, str]:
        return {s["id"]: str(s.get("name", "")) for s in locked}

    def _judge(self, frame: np.ndarray, locked: list[dict[str, Any]]) -> None:
        """Image path: the model looks at the frame."""
        started = time.monotonic()
        names = self._names(locked)
        # No schema with an image: Ollama's constrained decoding hangs on vision models (it works for text only).
        text = self._ask(shrink_jpeg(frame), SYSTEM, build_prompt(self.game, locked, self._kinds(locked)), None)
        if text is None:
            return
        self._fails = 0
        hits = one_selo_per_quote(parse_events(text, set(names), list(names), names), locked)
        took = time.monotonic() - started
        if hits:
            log.info("IA olhou em %.1f s: %s", took, "; ".join(f"{h.selo_id} {h.confidence:.2f} {h.quote!r}" for h in hits))
        else:
            log.info("IA olhou em %.1f s: nada a premiar", took)
        kept: list[AiHit] = []
        seen_progress: set[str] = set()
        by_id = {s["id"]: s for s in locked}
        for h in list(hits):
            if h.quote and copied_from_prompt(by_id[h.selo_id], h.quote):
                log.info('IA ignorada em %s: a citação "%s" é a descrição do selo, não algo da tela', h.selo_id, h.quote)
                hits.remove(h)
            elif (
                h.quote
                and self.verify is not None
                and inside_prompt_text(by_id[h.selo_id], h.quote)
                and not self.verify(frame, h.quote)
            ):
                log.info('IA ignorada em %s: "%s" vem do texto do pedido e não está na tela', h.selo_id, h.quote)
                hits.remove(h)
        for h in hits:
            if self.effective_kind(h.selo_id) != "progress":
                kept.append(h)
                continue
            # A running total ("todas as moedas…"): proof on screen, high confidence and two looks in a row.
            if h.confidence < PROGRESS_AT or not h.quote:
                log.info("IA ignorada em %s: sem prova escrita na tela (confiança %.2f)", h.selo_id, h.confidence)
                continue
            if self.verify is None or not self.verify(frame, h.quote):
                log.info('IA ignorada em %s: o texto "%s" não está na tela', h.selo_id, h.quote)
                continue
            if self._kind.get(h.selo_id) == "progress" and not proves_total(by_id[h.selo_id], h.quote):
                log.info('IA ignorada em %s: "%s" não mostra o total alcançado', h.selo_id, h.quote)
                continue
            seen_progress.add(h.selo_id)
            if h.selo_id in self._prev_progress:
                kept.append(h)
        self._prev_progress = seen_progress
        self._pending.extend(self._confirm(self._reject_repeats(kept), frame, locked))

    def _judge_text(
        self, new: list[str], lines: list[str], locked: list[dict[str, Any]], frame: np.ndarray | None = None
    ) -> None:
        """Text path: the OCR lines go to the model, no image. The quote must be one of the lines."""
        started = time.monotonic()
        names = self._names(locked)
        text = self._ask(None, SYSTEM_TEXT, build_text_prompt(self.game, locked, new, lines, self._kinds(locked)), build_schema(list(names.values())))
        if text is None:
            return
        self._fails = 0
        hits = one_selo_per_quote(parse_events(text, set(names), list(names), names), locked)
        took = time.monotonic() - started
        everything = " ".join(lines)
        kept: list[AiHit] = []
        by_id = {s["id"]: s for s in locked}
        for h in hits:
            need = PROGRESS_AT if self.effective_kind(h.selo_id) == "progress" else UNLOCK_AT
            if h.confidence < need:
                log.info("IA (texto) ignorada em %s: confiança %.2f é baixa para este tipo de selo", h.selo_id, h.confidence)
            elif not h.quote or keyword_score(h.quote, everything) <= 0:
                log.info('IA (texto) ignorada em %s: a linha "%s" não está na tela', h.selo_id, h.quote)
            elif self._kind.get(h.selo_id) == "progress" and not proves_total({**by_id[h.selo_id]}, h.quote):
                log.info('IA (texto) ignorada em %s: "%s" não mostra o total alcançado', h.selo_id, h.quote)
            else:
                kept.append(h)
        if kept:
            log.info("IA leu o texto em %.1f s: %s", took, "; ".join(f"{h.selo_id} {h.confidence:.2f} {h.quote!r}" for h in kept))
        else:
            log.info("IA leu o texto em %.1f s: nada a premiar (%d linha(s) nova(s))", took, len(new))
        kept = self._reject_repeats(kept)
        self._pending.extend(self._confirm(kept, frame, locked) if frame is not None else kept)

    def feed_text(self, lines: list[str], big: set[str] | frozenset[str] = frozenset()) -> None:
        """Gives it the OCR lines of the latest full-screen reading; lines not seen lately are the "new" ones.
        A new big line (a banner) also asks for an image look right away."""
        now = self.clock()
        new: list[str] = []
        kept: list[str] = []
        for line in lines:
            key = _fold(line)
            if len(re.findall(r"[a-z]", key)) < MIN_TEXT_LETTERS:
                continue
            kept.append(line)
            if now - self._seen_text.get(key, float("-inf")) > TEXT_REPEAT_S:
                new.append(line)
                if line in big:
                    self._burst_at = now
            self._seen_text[key] = now
        if len(self._seen_text) > 400:
            self._seen_text = {k: t for k, t in self._seen_text.items() if now - t < TEXT_REPEAT_S}
        self._text_all = kept[-16:]
        if new:
            self._text_new = (self._text_new + new)[-12:]

    def observe(self, frame: np.ndarray, unlocked: set[str]) -> list[AiHit]:
        """Starts a model call when due and returns the hits of the last finished one."""
        for sid in list(self.fired):  # undone after the AI unlocked it: stay quiet this run
            if sid not in unlocked:
                self.muted.add(sid)
                self.fired.discard(sid)
                log.info("selo %s foi desfeito depois da IA: não disparo mais nesta sessão", sid)
        now = self.clock()
        self._remember(frame, now)
        hits: list[AiHit] = []
        pending, self._pending = self._pending, []
        for h in pending:
            if h.selo_id in unlocked or h.selo_id in self.muted:
                continue
            if now - self._last_fire.get(h.selo_id, float("-inf")) < self.cooldown:
                continue
            self._last_fire[h.selo_id] = now
            hits.append(h)
        busy = self._thread is not None and self._thread.is_alive()
        if self.disabled or busy or now < self._backoff_until:
            return hits
        locked = [
            s
            for s in self.selos
            if s["id"] not in unlocked
            and s["id"] not in self.muted
            and self.effective_kind(s["id"]) not in ("challenge", "counted", "muted")
            and prereqs_met(s, unlocked)
        ]
        if not locked:
            return hits
        # Text first: reading what the screen says is cheap and exact. The image is for what has no words.
        self._text_window = [t for t in self._text_window if now - t < 3600]
        if self._text_new and now >= self._text_next and len(self._text_window) < TEXT_MAX_PER_HOUR:
            new, lines, self._text_new = self._text_new, list(self._text_all), []
            self._text_next = now + TEXT_GAP_S
            self._text_window.append(now)
            shot = self.best_frame(frame) if self.confirm_hit is not None else None
            if self.inline:
                self._judge_text(new, lines, locked, shot)
            else:
                self._thread = threading.Thread(target=self._judge_text, args=(new, lines, locked, shot), daemon=True)
                self._thread.start()
            return hits
        if self._blank:
            return hits  # loading or a fade: nothing to see
        # Image look: on its interval, or sooner when something happened (a scene cut, a banner).
        burst = self._burst_at is not None and now >= self._burst_at and now - self._last_look >= BURST_GAP_S
        if not burst and now < self._next:
            return hits
        if not self._budget_ok(now):
            return hits
        if burst:
            self._burst_at = None
            shot = self.best_frame(frame)
            self._sent = thumbnail(shot)
        elif not self._changed(frame):
            return hits
        else:
            shot = frame
        self._next = now + self.interval
        self._last_look = now
        self._window.append(now)
        self.calls += 1
        if self.inline:
            self._judge(shot, locked)
        else:
            self._thread = threading.Thread(target=self._judge, args=(shot.copy(), locked), daemon=True)
            self._thread.start()
        return hits

    def confirm(self, selo_id: str) -> None:
        """Called once the server took the unlock, so an undo later can mute the selo."""
        self.fired.add(selo_id)
