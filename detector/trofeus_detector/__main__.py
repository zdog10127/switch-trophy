"""Command line: run | check | simulate | store-password."""

from __future__ import annotations

import argparse
import json
import logging
import signal
import sys
import threading
import time
from pathlib import Path

KEYRING_SERVICE = "trofeus-switch"
KEYRING_USER = "obs-websocket"


def _password() -> str:
    import keyring

    try:
        return keyring.get_password(KEYRING_SERVICE, KEYRING_USER) or ""
    except Exception as e:  # noqa: BLE001
        logging.warning("cofre do sistema indisponível: %s", e)
        return ""


def _connector(server_url: str):
    """Where frames come from: the card opened by the hub (default) or OBS screenshots (frameSource "obs")."""

    def connect(config: dict):
        from .frames import BrowserFrameSource, uses_browser
        from .obs import ObsClient

        if uses_browser(config):
            return BrowserFrameSource(server_url, config, _password)
        return ObsClient(config.get("obsHost", "127.0.0.1"), int(config.get("obsPort", 4455)), _password())

    return connect


def _ocr():
    from .rules import RapidOcrReader

    return RapidOcrReader()


def cmd_run(args: argparse.Namespace) -> int:
    from .client import ServerClient, ServerError
    from .runner import Runner

    server = ServerClient(args.server)
    stop = threading.Event()
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    signal.signal(signal.SIGTERM, lambda *_: stop.set())

    runner = None
    while runner is None and not stop.is_set():
        try:
            runner = Runner(server, Path(args.packs), _connector(args.server), _ocr)
        except ServerError as e:
            logging.warning("esperando o servidor local: %s", e)
            stop.wait(2)
    if runner is None:
        return 0
    logging.info("detector rodando a %d fps", runner.fps)
    runner.run_forever(stop)
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    """Checks the frame source once (hub or OBS). Useful when setting things up."""
    from .client import ServerClient
    from .frames import source_name
    from .obs import ObsError, SourceGuard

    config = ServerClient(args.server).config()
    try:
        obs = _connector(args.server)(config)
        r = SourceGuard(obs, source_name(config)).check()
    except ObsError as e:
        print(f"fonte: {e}")
        return 2
    obs.close()
    print(f"{r.state}: {r.message} (tipo {r.kind or '-'}, dispositivo {r.device or '-'})")
    return 0 if r.ok else 3


def cmd_simulate(args: argparse.Namespace) -> int:
    """Runs a pack's rules over image files, offline. Never talks to the server or unlocks anything."""
    import cv2

    from .engine import Engine
    from .packs import load_pack

    pack = load_pack(Path(args.pack))
    t = [0.0]
    engine = Engine(pack, _ocr() if args.ocr else None, clock=lambda: t[0])
    for p in engine.problems:
        print(f"regra ignorada: {p}")
    print(f"{pack.title}: {engine.automatic} selos automáticos")
    unlocked: set[str] = set()
    for f in args.images:
        frame = cv2.imread(f, cv2.IMREAD_COLOR)
        if frame is None:
            print(f"{f}: não é uma imagem")
            continue
        frame = cv2.resize(frame, (1280, 720), interpolation=cv2.INTER_AREA)
        for _ in range(args.repeat):
            for d in engine.step(frame, unlocked):
                print(f"{f}: {d.kind} {d.selo_id} conf={d.confidence:.3f} ({d.detail})")
                if d.kind == "unlock":
                    unlocked.add(d.selo_id)
            t[0] += 1.0 / 3
    return 0


def _res(text: str) -> tuple[int, int]:
    w, h = (int(v) for v in text.split(","))
    return w, h


def _emit(payload: dict) -> int:
    """Calibration commands answer with one JSON line on stdout; errors use the same channel."""
    print(json.dumps(payload, ensure_ascii=False))
    return 2 if "error" in payload else 0


def _capture_frames(server_url: str, res: tuple[int, int], count: int, interval: float = 0.35) -> list:
    from .calibrate import capture
    from .client import ServerClient

    from .frames import source_name

    config = ServerClient(server_url).config()
    obs = _connector(server_url)(config)
    try:
        frames = []
        for i in range(count):
            frames.append(capture(obs, source_name(config), res))
            if i + 1 < count:
                time.sleep(interval)
        return frames
    finally:
        obs.close()


def cmd_capture(args: argparse.Namespace) -> int:
    """Grabs one frame from the capture card at pack resolution and writes it as PNG."""
    import cv2

    from .calibrate import CalibrationError
    from .client import ServerError
    from .obs import ObsError

    try:
        (frame,) = _capture_frames(args.server, _res(args.res), 1)
    except (CalibrationError, ObsError, ServerError) as e:
        return _emit({"error": str(e)})
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(args.out, frame)
    return _emit({"ok": True, "width": int(frame.shape[1]), "height": int(frame.shape[0])})


def cmd_test_rule(args: argparse.Namespace) -> int:
    """Scores a reference crop on the captured frame and, optionally, on a few live frames."""
    from .calibrate import CalibrationError, evaluate_rule, load_frame, parse_box
    from .client import ServerError
    from .obs import ObsError

    res = _res(args.res)
    try:
        frame = load_frame(Path(args.frame), res)
        live = _capture_frames(args.server, res, args.live) if args.live else None
        return _emit(evaluate_rule(frame, parse_box(args.ref), parse_box(args.region), res, live))
    except (CalibrationError, ObsError, ServerError) as e:
        return _emit({"error": str(e)})


def cmd_save_rule(args: argparse.Namespace) -> int:
    from .calibrate import CalibrationError, parse_box, save_rule

    try:
        rule = save_rule(
            Path(args.packs),
            args.game,
            args.selo,
            Path(args.frame),
            parse_box(args.ref),
            parse_box(args.region),
            args.confidence,
            args.confirm,
            args.stable,
            args.cooldown,
        )
    except CalibrationError as e:
        return _emit({"error": str(e)})
    return _emit({"ok": True, "rule": rule})


def cmd_read_text(args: argparse.Namespace) -> int:
    """Reads the text inside one region of a captured frame (calibrator, text mode)."""
    from .calibrate import CalibrationError, load_frame, parse_box, read_text

    res = _res(args.res)
    try:
        return _emit(read_text(load_frame(Path(args.frame), res), parse_box(args.region), res, _ocr()))
    except CalibrationError as e:
        return _emit({"error": str(e)})


def cmd_save_text_rule(args: argparse.Namespace) -> int:
    from .calibrate import CalibrationError, parse_box, save_text_rule

    texts = [t for t in json.loads(args.texts) if isinstance(t, str)]
    try:
        rule = save_text_rule(
            Path(args.packs), args.game, args.selo, parse_box(args.region), texts,
            confidence=args.confidence, confirm=args.confirm, stable=args.stable, cooldown=args.cooldown,
        )  # fmt: skip
    except CalibrationError as e:
        return _emit({"error": str(e)})
    return _emit({"ok": True, "rule": rule})


def cmd_save_menu_mark(args: argparse.Namespace) -> int:
    from .calibrate import CalibrationError, parse_box, save_menu_mark

    try:
        return _emit({"ok": True, **save_menu_mark(Path(args.packs), args.game, Path(args.frame), parse_box(args.box))})
    except CalibrationError as e:
        return _emit({"error": str(e)})


def cmd_fingerprint_pack(args: argparse.Namespace) -> int:
    from .calibrate import CalibrationError, fingerprint_pack

    try:
        return _emit({"ok": True, **fingerprint_pack(Path(args.packs), args.game)})
    except CalibrationError as e:
        return _emit({"error": str(e)})


def cmd_store_password(_args: argparse.Namespace) -> int:
    """Reads the obs-websocket password from stdin and keeps it in the OS keychain (empty clears it)."""
    import keyring
    import keyring.errors

    password = sys.stdin.read().strip("\r\n")
    try:
        if password:
            keyring.set_password(KEYRING_SERVICE, KEYRING_USER, password)
        else:
            try:
                keyring.delete_password(KEYRING_SERVICE, KEYRING_USER)
            except keyring.errors.PasswordDeleteError:
                pass
    except Exception as e:  # noqa: BLE001
        print(f"não deu para usar o cofre do sistema: {e}", file=sys.stderr)
        return 1
    return 0


def configure_logging(stream) -> logging.Handler:
    """Logs to `stream`, dropping obsws_python records: that library logs the connection parameters
    (password included) and a full traceback on every failed attempt. Our own messages explain it."""
    handler = logging.StreamHandler(stream)
    handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
    handler.addFilter(lambda record: not record.name.startswith("obsws_python"))
    root = logging.getLogger()
    root.addHandler(handler)
    root.setLevel(logging.INFO)
    return handler


def main(argv: list[str] | None = None) -> int:
    configure_logging(sys.stdout)
    root = Path(__file__).resolve().parents[2]
    p = argparse.ArgumentParser(prog="trofeus-detector")
    sub = p.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="lê a placa pelo OBS e envia selos ao servidor")
    r.add_argument("--server", default="http://127.0.0.1:4777")
    r.add_argument("--packs", default=str(root / "packs"))
    r.set_defaults(fn=cmd_run)

    c = sub.add_parser("check", help="testa a conexão com o OBS e a fonte configurada")
    c.add_argument("--server", default="http://127.0.0.1:4777")
    c.set_defaults(fn=cmd_check)

    s = sub.add_parser("simulate", help="roda as regras de um pack sobre imagens, sem desbloquear nada")
    s.add_argument("--pack", required=True)
    s.add_argument("--repeat", type=int, default=2, help="quantas vezes cada imagem é vista (stableFrames)")
    s.add_argument("--ocr", action="store_true", help="carrega o OCR para regras counter")
    s.add_argument("images", nargs="+")
    s.set_defaults(fn=cmd_simulate)

    cap = sub.add_parser("capture", help="captura um quadro da placa (calibrador)")
    cap.add_argument("--server", default="http://127.0.0.1:4777")
    cap.add_argument("--res", default="1920,1080")
    cap.add_argument("--out", required=True)
    cap.set_defaults(fn=cmd_capture)

    tr = sub.add_parser("test-rule", help="mede a confiança de um recorte (calibrador)")
    tr.add_argument("--frame", required=True)
    tr.add_argument("--res", default="1920,1080")
    tr.add_argument("--ref", required=True, help="x,y,w,h do recorte na resolução do pack")
    tr.add_argument("--region", required=True, help="x,y,w,h da região de busca")
    tr.add_argument("--live", type=int, default=0, help="quantos quadros ao vivo testar")
    tr.add_argument("--server", default="http://127.0.0.1:4777")
    tr.set_defaults(fn=cmd_test_rule)

    sr = sub.add_parser("save-rule", help="grava a referência e a regra no pack (calibrador)")
    sr.add_argument("--packs", default=str(root / "packs"))
    sr.add_argument("--game", required=True)
    sr.add_argument("--selo", required=True)
    sr.add_argument("--frame", required=True)
    sr.add_argument("--ref", required=True)
    sr.add_argument("--region", required=True)
    sr.add_argument("--confidence", type=float, default=0.88)
    sr.add_argument("--confirm", action="store_true")
    sr.add_argument("--stable", type=int, default=2)
    sr.add_argument("--cooldown", type=int, default=30)
    sr.set_defaults(fn=cmd_save_rule)

    rt = sub.add_parser("read-text", help="lê o texto de uma região (calibrador)")
    rt.add_argument("--frame", required=True)
    rt.add_argument("--res", default="1920,1080")
    rt.add_argument("--region", required=True)
    rt.set_defaults(fn=cmd_read_text)

    st = sub.add_parser("save-text-rule", help="grava uma regra de texto no pack (calibrador)")
    st.add_argument("--packs", default=str(root / "packs"))
    st.add_argument("--game", required=True)
    st.add_argument("--selo", required=True)
    st.add_argument("--region", required=True)
    st.add_argument("--texts", required=True, help='lista JSON, ex.: ["Lua obtida", "Moon get"]')
    st.add_argument("--confidence", type=float, default=0.75)
    st.add_argument("--confirm", action="store_true")
    st.add_argument("--stable", type=int, default=1)
    st.add_argument("--cooldown", type=int, default=30)
    st.set_defaults(fn=cmd_save_text_rule)

    fp = sub.add_parser("fingerprint-pack", help="cria a impressão digital das regras de imagem antigas (compartilhar)")
    fp.add_argument("--packs", required=True)
    fp.add_argument("--game", required=True)
    fp.set_defaults(fn=cmd_fingerprint_pack)

    mm = sub.add_parser("save-menu-mark", help="ensina como é o menu do jogo, para reconhecê-lo sozinho (calibrador)")
    mm.add_argument("--packs", required=True)
    mm.add_argument("--game", required=True)
    mm.add_argument("--frame", required=True)
    mm.add_argument("--box", required=True, help="x,y,w,h do recorte do menu na resolução do pack")
    mm.set_defaults(fn=cmd_save_menu_mark)

    sp = sub.add_parser("store-password", help="guarda a senha do obs-websocket (stdin) no cofre do sistema")
    sp.set_defaults(fn=cmd_store_password)

    args = p.parse_args(argv)
    if args.cmd != "run":
        for h in list(logging.getLogger().handlers):
            logging.getLogger().removeHandler(h)
        configure_logging(sys.stderr)
    started = time.monotonic()
    try:
        return args.fn(args)
    finally:
        if args.cmd == "run":
            logging.info("detector encerrado após %.0f s", time.monotonic() - started)


if __name__ == "__main__":
    sys.exit(main())
