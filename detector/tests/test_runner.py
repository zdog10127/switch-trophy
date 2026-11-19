from trofeus_detector.obs import ObsError, SourceGuard
from trofeus_detector.runner import Runner

from .conftest import TEMPLATE_RULE, FakeObs, FakeServer, make_frame, selo


def make_runner(packs, server, obs, t):
    return Runner(server, packs, lambda cfg: obs, clock=lambda: t[0])


def run(runner, t, n, step=1 / 3):
    for _ in range(n):
        runner.tick()
        t[0] += step


# ---- source guard ----

def test_guard_accepts_only_capture_devices():
    for kind in ("dshow_input", "av_capture_input", "v4l2_input"):
        assert SourceGuard(FakeObs(kind), "Placa").check().ok
    for kind in ("ffmpeg_source", "vlc_source", "browser_source", "window_capture", "monitor_capture", "game_capture"):
        r = SourceGuard(FakeObs(kind), "Placa").check()
        assert not r.ok and r.state == "invalid_source" and kind in r.message


def test_guard_missing_source_and_unconfigured():
    assert SourceGuard(FakeObs(None), "Placa").check().state == "invalid_source"
    assert SourceGuard(FakeObs(), "").check().state == "paused"


def test_guard_warns_when_device_changes():
    obs = FakeObs()
    g = SourceGuard(obs, "Placa")
    assert not g.check().message.startswith("Atenção")
    obs.device = "outro-dispositivo"
    r = g.check()
    assert r.ok and r.message.startswith("Atenção")


# ---- runner ----

def test_detects_and_unlocks_with_proof(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(), FakeObs(), [0.0]
    obs.frames = [make_frame(False), make_frame(True, 1), make_frame(True, 2), make_frame(True, 3)]
    runner = make_runner(packs, server, obs, t)
    run(runner, t, 6)
    assert [u[0] for u in server.unlocks] == ["evento"]
    assert server.reports[-1][0] == "running"


def test_video_file_source_pauses_detection(pack_dir):
    """Phase 3 acceptance: switching the source to a video file shows 'fonte inválida' and reads no frames."""
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(), FakeObs("ffmpeg_source"), [0.0]
    obs.frames = [make_frame(True)]
    runner = make_runner(packs, server, obs, t)
    run(runner, t, 10)
    assert obs.screenshots == 0
    assert server.unlocks == [] and server.candidates == []
    assert server.reports[-1][0] == "invalid_source"


def test_source_swap_is_caught_on_scene_change(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(), FakeObs(), [0.0]
    obs.frames = [make_frame(False)]
    runner = make_runner(packs, server, obs, t)
    run(runner, t, 2)
    assert server.reports[-1][0] == "running"
    obs.kind = "ffmpeg_source"
    obs.scene_cb()  # OBS scene changed: re-check right away instead of waiting 30 s
    before = obs.screenshots
    run(runner, t, 3)
    assert server.reports[-1][0] == "invalid_source"
    assert obs.screenshots == before


def test_obs_down_reports_and_reconnects(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, t = FakeServer(), [0.0]
    obs = FakeObs()
    obs.frames = [make_frame(False)]
    attempts = []

    def connect(cfg):
        attempts.append(t[0])
        if len(attempts) == 1:
            raise ObsError("OBS não respondeu")
        return obs

    runner = Runner(server, packs, connect, clock=lambda: t[0])
    run(runner, t, 3)
    assert server.reports[-1][0] == "obs_disconnected"
    run(runner, t, 20)  # 5 s later it tries again
    assert len(attempts) == 2 and server.reports[-1][0] == "running"


def test_no_active_game(pack_dir):
    """With game identification off, no game means no frames are read at all."""
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(game_id=None), FakeObs(), [0.0]
    server.cfg["autoGame"] = False
    obs.frames = [make_frame(True)]
    run(make_runner(packs, server, obs, t), t, 3)
    assert server.reports[-1][0] == "no_game" and obs.screenshots == 0


def test_no_active_game_still_looks_for_the_menu(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(game_id=None), FakeObs(), [0.0]
    obs.frames = [make_frame(False)]
    run(make_runner(packs, server, obs, t), t, 3)
    assert server.reports[-1][0] == "no_game" and obs.screenshots == 3
    assert server.unlocks == [] and server.candidates == []


def test_already_unlocked_selo_is_skipped(pack_dir):
    packs = pack_dir([selo("evento", TEMPLATE_RULE)])
    server, obs, t = FakeServer(), FakeObs(), [0.0]
    server.already = {"evento"}
    obs.frames = [make_frame(True)]
    run(make_runner(packs, server, obs, t), t, 6)
    assert server.unlocks == []


def test_confirm_rule_goes_to_the_candidate_queue(pack_dir):
    packs = pack_dir([selo("evento", {**TEMPLATE_RULE, "confirm": True})])
    server, obs, t = FakeServer(), FakeObs(), [0.0]
    obs.frames = [make_frame(True)]
    run(make_runner(packs, server, obs, t), t, 4)
    assert [c[0] for c in server.candidates] == ["evento"] and server.unlocks == []
