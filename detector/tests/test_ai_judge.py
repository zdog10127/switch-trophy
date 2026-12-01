"""AI watcher: change gate, budget, answer parsing, undo mute and the unlock/candidate split."""

from __future__ import annotations

import json

import numpy as np

from trofeus_detector.ai_judge import AiError, AiJudge, build_prompt, make_ask, parse_events
from trofeus_detector.runner import Runner

from .conftest import FakeObs, FakeServer, make_frame, selo

SELOS = [
    {**selo("espada", {"type": "manual"}), "name": "Espada", "description": "Pegue a espada"},
    {**selo("chefe", {"type": "manual"}), "name": "Chefe", "description": "Derrote o chefe"},
]


class Model:
    def __init__(self, *answers: str):
        self.answers = list(answers)
        self.calls = 0
        self.prompts: list[str] = []
        self.schemas: list = []
        self.jpegs: list = []

    def __call__(self, jpeg: bytes | None, system: str, prompt: str, schema: dict | None = None) -> str:
        self.calls += 1
        self.prompts.append(prompt)
        self.schemas.append(schema)
        self.jpegs.append(jpeg)
        assert jpeg is None or jpeg[:2] == b"\xff\xd8"  # a real JPEG goes out
        a = self.answers.pop(0) if self.answers else '{"events":[]}'
        if isinstance(a, Exception):
            raise a
        return a


def ev(*items: tuple[str, float]) -> str:
    return json.dumps({"events": [{"id": i, "confidence": c, "evidence": "banner"} for i, c in items]})


def judge(model, t, **kw) -> AiJudge:
    return AiJudge(SELOS, "Jogo", model, clock=lambda: t[0], inline=True, **kw)


def other(seed: int) -> np.ndarray:
    """A flat frame whose brightness differs a lot from the neighbouring seeds."""
    return np.full((720, 1280, 3), 30 + (seed * 50) % 200, np.uint8)  # never black or white (blank)


def test_parse_events_filters_unknown_ids_and_low_confidence():
    text = 'ok ```json\n' + ev(("espada", 0.9), ("nao-existe", 0.99), ("chefe", 0.3)) + "\n```"
    hits = parse_events(text, {"espada", "chefe"})
    assert [(h.selo_id, h.kind) for h in hits] == [("espada", "unlock")]
    assert parse_events("sem json", {"espada"}) == []
    assert parse_events('{"events": "x"}', {"espada"}) == []


def test_ai_always_unlocks_and_drops_what_is_below_the_bar():
    hits = parse_events(ev(("espada", 0.76), ("chefe", 0.7)), {"espada", "chefe"})
    assert {h.selo_id: h.kind for h in hits} == {"espada": "unlock"}


def test_hit_comes_back_on_the_next_observe():
    t = [0.0]
    j = judge(Model(ev(("espada", 0.9))), t)
    assert j.observe(make_frame(False), set()) == []
    t[0] = 1.0
    hits = j.observe(make_frame(False), set())
    assert [h.selo_id for h in hits] == ["espada"]


def test_only_calls_when_the_screen_changed_and_after_the_interval():
    t, m = [0.0], Model()
    j = judge(m, t, interval=8.0)
    f = other(1)
    j.observe(f, set())
    t[0] = 20.0
    j.observe(f, set())  # same screen: no call
    assert m.calls == 1
    t[0] = 21.0
    j.observe(other(2), set())  # changed and past the interval
    assert m.calls == 2
    t[0] = 22.0
    j.observe(other(3), set())  # changed again, interval (8 s) not over
    assert m.calls == 2


def test_prompt_lists_only_locked_selos_and_skips_when_all_done():
    t, m = [0.0], Model()
    j = judge(m, t)
    j.observe(other(1), {"chefe"})
    assert "espada" in m.prompts[0] and "chefe" not in m.prompts[0]
    t[0] = 50.0
    j.observe(other(2), {"chefe", "espada"})
    assert m.calls == 1


def test_hourly_budget_caps_calls():
    t, m = [0.0], Model()
    j = judge(m, t, interval=3.0, max_per_hour=2)
    for i in range(6):
        t[0] = i * 10.0
        j.observe(other(i), set())
    assert m.calls == 2
    t[0] = 4000.0
    j.observe(other(7), set())
    assert m.calls == 3


def test_cooldown_and_undo_mute():
    t = [0.0]
    j = judge(Model(ev(("espada", 0.9)), ev(("espada", 0.9)), ev(("espada", 0.9))), t, interval=3.0, cooldown=120.0)
    j.observe(other(1), set())
    t[0] = 5.0
    assert [h.selo_id for h in j.observe(other(2), set())] == ["espada"]
    j.confirm("espada")
    t[0] = 10.0
    assert j.observe(other(3), {"espada"}) == []  # unlocked: not asked again
    t[0] = 20.0
    assert j.observe(other(4), set()) == []  # undone (no longer unlocked) -> muted
    assert "espada" in j.muted


def test_fatal_error_disables_and_transient_error_backs_off():
    t = [0.0]
    m = Model(AiError("HTTP 401", fatal=True))
    j = judge(m, t)
    j.observe(other(1), set())
    assert j.disabled
    t[0] = 100.0
    j.observe(other(2), set())
    assert m.calls == 1

    t2 = [0.0]
    m2 = Model(AiError("timeout"), ev(("chefe", 0.9)))
    j2 = judge(m2, t2, interval=8.0)
    j2.observe(other(1), set())
    t2[0] = 10.0  # 8 s * 2 after one failure = 16 s
    j2.observe(other(2), set())
    assert m2.calls == 1
    t2[0] = 20.0
    j2.observe(other(3), set())
    assert m2.calls == 2


def test_make_ask_needs_a_key_for_the_cloud_but_not_for_ollama():
    ask, why = make_ask("anthropic", env={})
    assert ask is None and "ANTHROPIC_API_KEY" in why
    ask, model = make_ask("anthropic", env={"ANTHROPIC_API_KEY": "k"})
    assert ask is not None and model == "claude-haiku-5-5"
    ask, model = make_ask("ollama", "meu-modelo", env={})
    assert ask is not None and model == "meu-modelo"


def _runner(pack_dir, monkeypatch, model, kind="dshow_input", enabled=True):
    packs = pack_dir([selo("espada", {"type": "manual"}), selo("chefe", {"type": "manual"})])
    server, obs, t = FakeServer("teste"), FakeObs(kind), [0.0]
    server.cfg.update({"aiJudge": enabled, "aiProvider": "ollama", "aiInterval": 3})
    obs.frames = [make_frame(i % 2 == 0, i) for i in range(6)]
    monkeypatch.setattr("trofeus_detector.runner.make_ask", lambda provider, model_name="": (model, "m"))
    return Runner(server, packs, lambda cfg: obs, clock=lambda: t[0], learn_inline=True), server, t


def test_runner_unlocks_via_ai_and_never_sends_candidates(pack_dir, monkeypatch):
    r, server, t = _runner(pack_dir, monkeypatch, Model(ev(("espada", 0.92), ("chefe", 0.7))))
    for _ in range(8):
        r.tick()
        t[0] += 4.0
    assert [u[0] for u in server.unlocks] == ["espada"] and server.vias == ["ai"]
    assert server.candidates == []


def test_ai_is_off_by_default_and_respects_the_source_guard(pack_dir, monkeypatch):
    m = Model(ev(("espada", 0.95)))
    r, server, t = _runner(pack_dir, monkeypatch, m, enabled=False)
    for _ in range(6):
        r.tick()
        t[0] += 4.0
    assert m.calls == 0 and server.unlocks == []
    m2 = Model(ev(("espada", 0.95)))
    r2, server2, t2 = _runner(pack_dir, monkeypatch, m2, kind="ffmpeg_source")
    for _ in range(6):
        r2.tick()
        t2[0] += 4.0
    assert m2.calls == 0 and server2.unlocks == []


def test_ollama_ignores_a_claude_model_name_left_in_the_field():
    ask, model = make_ask("ollama", "claude-haiku-5-5", env={})
    assert ask is not None and model == "qwen3-vl:4b"


# ---- what one frame can prove ----

def test_selo_kind_separates_events_totals_and_challenges():
    from trofeus_detector.ai_judge import selo_kind

    kind = lambda d, n="x": selo_kind({"name": n, "description": d})  # noqa: E731
    assert kind("Derrote o chefe final") == "event"
    assert kind("Pegue sua primeira lua") == "event"
    assert kind("Junte todas as moedas de um reino") == "progress"
    assert kind("Pegue 100 luas") == "progress"
    assert kind("Visite todos os reinos") == "progress"
    assert kind("Derrote um chefe sem tomar dano") == "challenge"
    assert kind("Chegue ao castelo em menos de uma hora") == "challenge"
    assert kind("Complete sua primeira corrida") == "event"


COINS = {**selo("moedas", {"type": "manual"}), "name": "Moedas Regionais", "description": "Junte todas as moedas roxas de um reino"}
NODMG = {**selo("sem-dano", {"type": "manual"}), "name": "Sem Dano", "description": "Vença um chefe sem tomar dano"}


def prog_judge(model, t, verify):
    return AiJudge([SELOS[0], COINS, NODMG], "Jogo", model, clock=lambda: t[0], inline=True, verify=verify)


def test_challenge_selos_are_never_sent_to_the_model():
    t, m = [0.0], Model()
    prog_judge(m, t, lambda f, q: True).observe(other(1), set())
    assert "sem-dano" not in m.prompts[0] and "moedas" in m.prompts[0] and "[PROGRESSO]" in m.prompts[0]


def _answer(conf=0.95, quote="50/50"):
    return json.dumps({"events": [{"id": "moedas", "confidence": conf, "quote": quote}]})


def test_a_total_needs_proof_on_screen_and_two_looks_in_a_row():
    t = [0.0]
    j = prog_judge(Model(_answer(), _answer(), _answer()), t, lambda f, q: q == "50/50")
    j.observe(other(1), set())
    t[0] = 10.0
    assert j.observe(other(2), set()) == []  # first sighting: wait for the second
    t[0] = 20.0
    assert [h.selo_id for h in j.observe(other(3), set())] == ["moedas"]


def test_a_total_without_a_quote_or_with_text_that_is_not_there_is_dropped():
    for answers, verify in [
        (_answer(quote=""), lambda f, q: True),
        (_answer(quote="99/99"), lambda f, q: False),
        (_answer(conf=0.85), lambda f, q: True),
    ]:
        t = [0.0]
        j = prog_judge(Model(answers, answers, answers), t, verify)
        out = []
        for i in range(4):
            t[0] = i * 10.0
            out += j.observe(other(i + 1), set())
        assert out == []


def test_the_look_streak_is_broken_when_one_look_does_not_repeat_it():
    t = [0.0]
    j = prog_judge(Model(_answer(), '{"events":[]}', _answer(), '{"events":[]}'), t, lambda f, q: True)
    out = []
    for i in range(5):
        t[0] = i * 10.0
        out += j.observe(other(i + 1), set())
    assert out == []


def test_selos_can_come_back_as_numbers_because_small_models_garble_ids():
    hits = parse_events('{"events":[{"n":2,"confidence":0.9},{"n":9,"confidence":0.95},{"id":"espada","confidence":0.8}]}', {"espada", "chefe"}, ["espada", "chefe"])
    assert sorted(h.selo_id for h in hits) == ["chefe", "espada"]
    assert "- Espada: Pegue a espada" in build_prompt("Jogo", SELOS)


def test_selos_can_come_back_by_a_loosely_written_name():
    names = {"espada-na-praia": "Espada na Praia", "gancho": "Gancho"}
    hits = parse_events('{"events":[{"selo":"espada na praia!","confidence":0.9},{"selo":"Ganchos","confidence":0.9},{"selo":"Outra coisa","confidence":0.9}]}', set(names), None, names)
    assert sorted(h.selo_id for h in hits) == ["espada-na-praia", "gancho"]


# ---- structured output, the text path and counters ----

def test_the_text_look_gets_a_schema_that_only_allows_the_selo_names_and_the_image_look_gets_none():
    t, m = [0.0], Model()
    j = judge(m, t)
    j.feed_text(["Some new words here"])
    j.observe(other(1), set())  # text look
    enum = m.schemas[0]["properties"]["events"]["items"]["properties"]["selo"]["enum"]
    assert enum == ["Espada", "Chefe"]
    t[0] = 10.0
    j.observe(other(2), set())  # image look: constrained decoding hangs Ollama's vision models
    assert m.schemas[1] is None and m.jpegs[1] is not None


def text_judge(model, t):
    return AiJudge(SELOS, "Jogo", model, clock=lambda: t[0], inline=True)


def test_text_path_sends_only_text_and_needs_the_quote_to_be_on_screen():
    t = [0.0]
    ok = json.dumps({"events": [{"selo": "Espada", "confidence": 0.9, "quote": "You got the sword"}]})
    m = Model(ok)
    j = text_judge(m, t)
    j.feed_text(["You got the sword", "HP 10"])
    j.observe(other(1), set())  # the text look runs; the frame is not sent
    assert m.jpegs == [None] and "NEW text on screen" in m.prompts[0] and "> You got the sword" in m.prompts[0]
    t[0] = 1.0
    assert [h.selo_id for h in j.observe(other(1), set())] == ["espada"]

    t2 = [0.0]
    fake = json.dumps({"events": [{"selo": "Espada", "confidence": 0.99, "quote": "Voce venceu tudo"}]})
    j2 = text_judge(Model(fake), t2)
    j2.feed_text(["Marin: hello there"])
    j2.observe(other(1), set())
    t2[0] = 1.0
    assert j2.observe(other(1), set()) == []  # the quote is not one of the lines


def test_text_that_stays_on_screen_is_new_only_once():
    t, m = [0.0], Model()
    j = text_judge(m, t)
    j.feed_text(["You got a Power Moon"])
    j.observe(other(1), set())
    assert m.calls == 1
    t[0] = 5.0
    j.feed_text(["You got a Power Moon"])  # same banner, still there
    j.observe(other(1), set())
    assert m.calls == 2 and m.jpegs[1] is not None  # no new text: only the (changed) image path runs
    t[0] = 40.0
    j.feed_text(["You got a Power Moon"])  # gone for a long while, back again
    j.observe(other(2), set())
    assert m.jpegs[2] is None


def test_selos_with_a_counter_are_left_to_the_counter():
    from trofeus_detector.ai_judge import selo_kind

    assert selo_kind({"name": "Cem Luas", "description": "Pegue 100 luas", "counter": {"target": 100, "events": ["x y z"]}}) == "counted"
    counted = {**selo("luas", {"type": "manual"}), "description": "Pegue 100 luas", "counter": {"target": 100, "events": ["Power Moon"]}}
    t, m = [0.0], Model()
    AiJudge([SELOS[0], counted], "Jogo", m, clock=lambda: t[0], inline=True).observe(other(1), set())
    assert "Luas" not in m.prompts[0] and "Espada" in m.prompts[0]


def test_counter_watcher_counts_once_per_banner_and_stops_when_unlocked():
    from trofeus_detector.counters import CounterWatcher

    t = [0.0]
    sel = {**selo("luas", {"type": "manual"}), "counter": {"target": 3, "events": ["You got a Power Moon"], "gapSec": 6}}
    w = CounterWatcher([sel], clock=lambda: t[0])
    assert w.feed("hud | YOU GOT A POWER MOON!", set()) == ["luas"]
    t[0] = 2.0
    assert w.feed("YOU GOT A POWER MOON!", set()) == []  # same banner, still up
    t[0] = 20.0
    assert w.feed("menu", set()) == []
    t[0] = 40.0
    assert w.feed("You got a Power Moon", set()) == ["luas"]
    assert w.feed("You got a Power Moon", {"luas"}) == []


# ---- looking when it matters (item 4) ----

def test_a_scene_cut_asks_for_a_look_before_the_interval_is_over():
    t, m = [0.0], Model()
    j = judge(m, t, interval=30.0)
    j.observe(other(1), set())
    assert m.calls == 1
    t[0] = 5.0
    j.observe(other(1), set())
    assert m.calls == 1  # same screen, interval not over
    t[0] = 6.0
    j.observe(other(3), set())  # a hard cut
    t[0] = 6.4
    j.observe(other(3), set())
    assert m.calls == 1  # still settling
    t[0] = 7.0
    j.observe(other(3), set())
    assert m.calls == 2  # the settled new screen is looked at at once
    t[0] = 8.0
    j.observe(other(1), set())  # another cut right after: wait out the burst gap
    t[0] = 9.0
    j.observe(other(1), set())
    assert m.calls == 2
    t[0] = 10.5
    j.observe(other(1), set())
    assert m.calls == 3


def test_a_new_banner_gets_a_text_look_and_then_an_image_look_without_waiting():
    t, m = [0.0], Model()
    j = judge(m, t, interval=60.0)
    j.observe(other(1), set())  # first image look, the next one would be at t=60
    t[0] = 10.0
    j.feed_text(["VICTORY ACHIEVED"], {"VICTORY ACHIEVED"})
    j.observe(other(1), set())
    t[0] = 10.5
    j.observe(other(1), set())
    assert m.calls == 3 and m.jpegs[1] is None and m.jpegs[2] is not None


def test_best_frame_is_the_sharpest_of_the_recent_ones():
    rng = np.random.default_rng(1)
    flat = np.full((720, 1280, 3), 90, np.uint8)
    sharp = flat.copy()
    sharp[300:420, 200:1000] = rng.integers(0, 255, (120, 800, 3), dtype=np.uint8)  # a banner full of edges
    j = judge(Model(), [0.0])
    j._remember(flat, 0.0)
    j._remember(sharp, 0.5)
    j._remember(flat, 1.0)
    assert j.best_frame(flat) is sharp


# ---- cloud second opinion (item 8) ----

def with_confirm(verdict, t):
    model = Model(ev(("espada", 0.95)), ev(("espada", 0.95)))
    j = judge(model, t)
    calls = []

    def confirm(jpeg, selo, quote):
        calls.append((jpeg, selo["id"], quote))
        if isinstance(verdict, Exception):
            raise verdict
        return verdict

    j.confirm_hit = confirm
    return j, calls


def run_two_looks(j, t):
    j.observe(other(1), set())
    t[0] = 10.0
    return j.observe(other(2), set())


def test_cloud_refusal_drops_the_hit_and_confirmation_or_failure_lets_it_through():
    t = [0.0]
    j, calls = with_confirm(False, t)
    assert run_two_looks(j, t) == [] and calls[0][0][:2] == b"\xff\xd8" and calls[0][1] == "espada"
    t = [0.0]
    j, calls = with_confirm(True, t)
    assert [h.selo_id for h in run_two_looks(j, t)] == ["espada"]
    t = [0.0]
    j, calls = with_confirm(RuntimeError("sem rede"), t)
    assert [h.selo_id for h in run_two_looks(j, t)] == ["espada"]  # the second opinion failed: the local one stands
    t = [0.0]
    j, calls = with_confirm(None, t)
    assert [h.selo_id for h in run_two_looks(j, t)] == ["espada"]


def test_the_text_look_also_gets_a_cloud_opinion_with_the_best_frame():
    t = [0.0]
    ok = json.dumps({"events": [{"selo": "Espada", "confidence": 0.9, "quote": "You got the sword"}]})
    j = text_judge(Model(ok), t)
    seen = []
    j.confirm_hit = lambda jpeg, selo, quote: seen.append(jpeg) or True
    j.feed_text(["You got the sword"])
    j.observe(other(1), set())
    t[0] = 1.0
    assert [h.selo_id for h in j.observe(other(1), set())] == ["espada"]
    assert seen and seen[0][:2] == b"\xff\xd8"


def test_make_confirmer_reads_the_cloud_verdict(monkeypatch):
    from trofeus_detector import ai_judge

    answers = iter(['{"completed": true, "reason": "banner"}', 'texto solto {"completed": false}', "sem json", '{"completed": "yes"}'])
    monkeypatch.setattr(ai_judge, "anthropic_ask", lambda model, key: (lambda jpeg, system, prompt, schema=None: next(answers)))
    confirm = ai_judge.make_confirmer("k")
    selo_ = {"name": "Espada", "description": "Pegue a espada"}
    assert [confirm(b"x", selo_, "q") for _ in range(4)] == [True, False, None, None]


def test_selo_kinds_of_every_pack_match_the_golden_file_shared_with_the_typescript_side():
    """schema/selo-kinds.golden.json is also checked by packages/server/test (seloKind). If you change the rules
    here, regenerate it with `pnpm selos:tipos` and keep both sides equal."""
    import glob
    from pathlib import Path

    from trofeus_detector.ai_judge import selo_kind

    root = Path(__file__).resolve().parents[2]
    golden = json.loads((root / "schema" / "selo-kinds.golden.json").read_text("utf-8"))
    got = {}
    for f in sorted(glob.glob(str(root / "packs" / "*" / "pack.json"))):
        p = json.loads(Path(f).read_text("utf-8"))
        got[p["id"]] = {s["id"]: selo_kind(s) for s in p["selos"]}
    assert got == golden


# ---- proof recipe in the prompt (item 6) and lessons from undone unlocks (item 7) ----

def test_the_pack_proof_hint_goes_into_the_prompt():
    s = {**selo("lua", {"type": "manual"}), "name": "Primeira Lua", "description": "Pegue sua primeira lua", "proof": "You got a Power Moon"}
    p = build_prompt("Jogo", [s, SELOS[1]])
    assert "Primeira Lua: Pegue sua primeira lua (on screen: You got a Power Moon)" in p
    assert "Chefe: Derrote o chefe" in p and "(on screen" not in p.split("Chefe:")[1]


def test_an_undone_ai_unlock_makes_the_ai_stricter_and_then_silent_about_that_selo():
    t, m = [0.0], Model()
    j = judge(m, t)
    assert j.effective_kind("espada") == "event"
    j.negatives = {"espada": 1}
    assert j.effective_kind("espada") == "progress"
    j.observe(other(1), set())
    assert "Espada: Pegue a espada [PROGRESSO]" in m.prompts[0]  # it must now quote what is written on screen
    j.negatives = {"espada": 2}
    assert j.effective_kind("espada") == "muted"
    t[0] = 30.0
    j.observe(other(2), set())
    assert "Espada" not in m.prompts[1] and "Chefe" in m.prompts[1]


def test_a_strict_selo_is_dropped_without_a_quote_found_on_screen():
    t = [0.0]
    ans = json.dumps({"events": [{"selo": "Espada", "confidence": 0.95, "quote": ""}]})
    j = AiJudge(SELOS, "Jogo", Model(ans, ans, ans), clock=lambda: t[0], inline=True, verify=lambda f, q: True)
    j.negatives = {"espada": 1}
    out = []
    for i in range(4):
        t[0] = i * 10.0
        out += j.observe(other(i + 1), set())
    assert out == []


def test_one_banner_completes_one_selo():
    from trofeus_detector.ai_judge import AiHit, one_selo_per_quote

    selos = [
        {"id": "pena", "name": "Pena Voadora", "description": "Pule um abismo", "keywords": ["Roc's Feather"]},
        {"id": "espada", "name": "Espada", "description": "Recupere sua espada", "proof": "You got your sword"},
        {"id": "arco", "name": "Arco", "description": "Obtenha o arco"},
    ]
    same = [AiHit("pena", 0.9, "", "YOU GOT THE ROC'S FEATHER!"), AiHit("espada", 0.9, "", "you got the roc's feather")]
    assert [h.selo_id for h in one_selo_per_quote(same, selos)] == ["pena"]
    # a quote that points to no selo more than the others: ambiguous, nothing is awarded
    vague = [AiHit("arco", 0.9, "", "Well done!"), AiHit("espada", 0.9, "", "well done")]
    assert one_selo_per_quote(vague, selos) == []
    # different quotes are different events
    two = [AiHit("pena", 0.9, "", "ROC'S FEATHER"), AiHit("espada", 0.9, "", "YOU GOT YOUR SWORD")]
    assert len(one_selo_per_quote(two, selos)) == 2


# ---- a total needs the total on screen (the "20 hearts" false award) ----

HEARTS = {**selo("coracao-cheio", {"type": "manual"}), "name": "Coração Cheio", "description": "Tenha 20 corações"}


def test_proves_total_wants_the_number_a_full_fraction_or_a_completion_word():
    from trofeus_detector.ai_judge import progress_targets, proves_total

    assert progress_targets(HEARTS) == {20}
    assert not proves_total(HEARTS, "Voce obteve um coracao!")  # one more heart picked up, not twenty
    assert not proves_total(HEARTS, "Hearts 3")
    assert proves_total(HEARTS, "20 hearts") and proves_total(HEARTS, "Voce tem 20 coracoes")
    assert proves_total(HEARTS, "50/50") and not proves_total(HEARTS, "3/50")
    assert proves_total(HEARTS, "Colecao completa!") and proves_total(HEARTS, "100%")


def test_an_item_message_does_not_award_a_total_selo_on_either_path():
    t = [0.0]
    ans = json.dumps({"events": [{"selo": "Coração Cheio", "confidence": 0.95, "quote": "Voce obteve um coracao!"}]})
    j = AiJudge([HEARTS], "Jogo", Model(ans, ans), clock=lambda: t[0], inline=True)
    j.feed_text(["Voce obteve um coracao!"])
    j.observe(other(1), set())  # text look
    t[0] = 3.0
    assert j.observe(other(1), set()) == []

    t2 = [0.0]
    j2 = AiJudge([HEARTS], "Jogo", Model(ans, ans, ans), clock=lambda: t2[0], inline=True, verify=lambda f, q: True)
    out = []
    for i in range(4):  # image looks, quote "verified" on screen twice in a row
        t2[0] = i * 10.0
        out += j2.observe(other(i + 1), set())
    assert out == []


def test_a_quote_copied_from_the_description_is_not_something_on_screen():
    from trofeus_detector.ai_judge import copied_from_prompt

    bombs = {"name": "Bombas", "description": "Obtenha as bombas"}
    sand = {"name": "Partida", "description": "Chegue ao Sand Kingdom (Reino das Areias) pela primeira vez", "proof": "Letreiro com SAND KINGDOM"}
    assert copied_from_prompt(bombs, "Obtenha as bombas")
    assert copied_from_prompt(sand, "Chegue ao Sand Kingdom (Reino das Areias) pela primeira vez")
    assert not copied_from_prompt(sand, "SAND KINGDOM")  # a banner that appears inside the description is fine
    assert not copied_from_prompt(bombs, "YOU GOT THE BOMBS!")


def test_the_image_look_drops_a_hit_whose_quote_is_the_description():
    t = [0.0]
    ans = json.dumps({"events": [{"selo": "Espada", "confidence": 0.95, "quote": "Pegue a espada"}]})
    j = judge(Model(ans), t)
    j.observe(other(1), set())
    t[0] = 1.0
    assert j.observe(other(1), set()) == []


def test_a_selo_written_back_as_the_whole_prompt_line_still_matches_its_name():
    from trofeus_detector.ai_judge import match_name

    names = {"partida": "Partida", "reino": "Primeiro Reino", "gancho": "Gancho"}
    assert match_name("Partida: Chegue ao Sand Kingdom (Reino das Areias) pela primeira vez", names) == "partida"
    assert match_name("Primeiro Reino — Chegue ao Cascade Kingdom", names) == "reino"
    assert match_name("Gancho", names) == "gancho" and match_name("Outra coisa: algo", names) is None


def test_a_banner_that_completed_one_selo_cannot_complete_another_one_soon_after():
    t = [0.0]
    a = json.dumps({"events": [{"selo": "Espada", "confidence": 0.95, "quote": "YOU GOT YOUR SWORD!"}]})
    b = json.dumps({"events": [{"selo": "Chefe", "confidence": 0.95, "quote": "you got your sword"}]})
    j = judge(Model(a, b, b), t, interval=3.0)
    out = []
    for i in range(6):
        t[0] = i * 4.0
        out += j.observe(other(i + 1), set())
    assert [h.selo_id for h in out] == ["espada"]  # "chefe" with the same quote a look later is dropped


def test_a_quote_taken_from_the_proof_text_must_be_on_screen_to_count():
    sel = {**selo("naufrago", {"type": "manual"}), "name": "Náufrago", "description": "Acorde na ilha",
           "proof": "Caixa de fala da Marin: I thought you'd never wake up (o jogo começa na praia)"}
    ans = json.dumps({"events": [{"selo": "Náufrago", "confidence": 0.9, "quote": "I thought you'd never wake up"}]})
    for on_screen, expected in ((False, 0), (True, 1)):
        t = [0.0]
        j = AiJudge([sel], "Jogo", Model(ans, ans), clock=lambda: t[0], inline=True, verify=lambda f, q, on=on_screen: on)
        j.observe(other(1), set())
        t[0] = 2.0
        assert len(j.observe(other(1), set())) == expected


def test_the_ai_does_not_see_a_selo_until_the_selos_it_requires_are_unlocked():
    t, m = [0.0], Model()
    later = {**selo("lua", {"type": "manual"}), "name": "Primeira Lua", "description": "Pegue sua primeira lua", "requires": ["reino"]}
    j = AiJudge([SELOS[0], later], "Jogo", m, clock=lambda: t[0], inline=True)
    j.observe(other(1), set())
    assert "Primeira Lua" not in m.prompts[0] and "Espada" in m.prompts[0]
    t[0] = 30.0
    j.observe(other(2), {"reino"})
    assert "Primeira Lua" in m.prompts[1]
