from trofeus_detector.engine import Engine
from trofeus_detector.packs import find_pack
from trofeus_detector.rules import Evaluation

from .conftest import TEMPLATE_RULE, make_frame, selo


class Scripted:
    """Evaluator that returns a fixed sequence of scores."""

    def __init__(self, scores, strong_at=0.88):
        self.scores = list(scores)
        self.strong_at = strong_at

    def evaluate(self, frame):
        return Evaluation(self.scores.pop(0) if self.scores else 0.0)


def engine_with(pack_dir, rule, scores, clock):
    pack = find_pack(pack_dir([selo("a", rule)]), "teste")
    return Engine(pack, clock=clock, evaluators={"a": Scripted(scores)})


def test_needs_stable_frames_in_a_row(pack_dir):
    t = [0.0]
    e = engine_with(pack_dir, {**TEMPLATE_RULE, "stableFrames": 3}, [0.95, 0.95, 0.0, 0.95, 0.95, 0.95], lambda: t[0])
    results = [e.step(None, set()) for _ in range(6)]
    assert [len(r) for r in results] == [0, 0, 0, 0, 0, 1]
    assert results[-1][0].kind == "unlock"


def test_low_confidence_becomes_a_candidate(pack_dir):
    e = engine_with(pack_dir, TEMPLATE_RULE, [0.7, 0.75], lambda: 0.0)
    e.step(None, set())
    (d,) = e.step(None, set())
    assert d.kind == "candidate" and d.confidence == 0.7


def test_confirm_true_always_goes_to_the_panel(pack_dir):
    e = engine_with(pack_dir, {**TEMPLATE_RULE, "confirm": True}, [0.99, 0.99], lambda: 0.0)
    e.step(None, set())
    assert e.step(None, set())[0].kind == "candidate"


def test_cooldown_blocks_repeats(pack_dir):
    t = [0.0]
    e = engine_with(pack_dir, {**TEMPLATE_RULE, "confirm": True, "cooldownSec": 30}, [0.99] * 20, lambda: t[0])
    fired = 0
    for _ in range(10):
        fired += len(e.step(None, set()))
        t[0] += 1
    assert fired == 1
    # Still on screen when the cooldown ends: fires again right away.
    t[0] += 30
    fired += len(e.step(None, set()))
    assert fired == 2


def test_unlocked_selos_are_never_evaluated(pack_dir):
    ev = Scripted([0.99] * 5)
    pack = find_pack(pack_dir([selo("a", TEMPLATE_RULE)]), "teste")
    e = Engine(pack, evaluators={"a": ev})
    assert e.step(None, {"a"}) == [] and e.step(None, {"a"}) == []
    assert len(ev.scores) == 5


def test_manual_rules_are_not_automatic_and_broken_rules_are_reported(pack_dir):
    selos = [
        selo("manual", {"type": "manual"}),
        selo("quebrado", {"type": "template", "ref": "refs/nao-existe.png", "region": [0, 0, 10, 10]}),
        selo("bom", TEMPLATE_RULE),
    ]
    e = Engine(find_pack(pack_dir(selos), "teste"))
    assert e.automatic == 1
    assert any("quebrado" in p for p in e.problems)


def test_real_template_end_to_end(pack_dir):
    e = Engine(find_pack(pack_dir([selo("evento", TEMPLATE_RULE)]), "teste"), clock=lambda: 0.0)
    assert e.step(make_frame(False), set()) == []
    assert e.step(make_frame(True, 1), set()) == []
    (d,) = e.step(make_frame(True, 2), set())
    assert d.kind == "unlock" and d.selo_id == "evento" and d.confidence > 0.9


# ---- story order (`requires`) ----

def test_a_rule_waits_for_the_selos_it_requires(pack_dir):
    a = {**selo("a", TEMPLATE_RULE), "requires": ["antes"]}
    pack = find_pack(pack_dir([selo("antes", {"type": "manual"}), a]), "teste")
    e = Engine(pack, clock=lambda: 0.0, evaluators={"a": Scripted([0.95] * 10)})
    assert e.step(None, set()) == [] and e.step(None, set()) == []  # the first selo is not unlocked yet
    assert e.step(None, {"antes"}) == []  # the streak restarts once it is allowed
    (d,) = e.step(None, {"antes"})
    assert d.selo_id == "a"


def test_prereqs_met_ignores_counted_selos():
    from trofeus_detector.packs import prereqs_met

    assert prereqs_met({"requires": ["x"]}, {"x"}) and not prereqs_met({"requires": ["x"]}, set())
    assert prereqs_met({"id": "y"}, set())
    assert prereqs_met({"requires": ["x"], "counter": {"target": 2, "events": ["abc"]}}, set())
