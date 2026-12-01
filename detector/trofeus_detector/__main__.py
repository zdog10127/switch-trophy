"""Command line: run | check | simulate | evaluate | bench | store-password."""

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


# ---- evaluating the AI on a recording or on the synthetic benchmark (docs/DETECCAO.md, "Avaliar a IA") ----

def _ollama_has(model: str) -> bool:
    import os
    import urllib.request

    host = os.environ.get("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
    try:
        with urllib.request.urlopen(f"{host}/api/tags", timeout=5) as r:
            names = {m["name"] for m in json.loads(r.read()).get("models", [])}
    except Exception:  # noqa: BLE001
        return False
    return model in names or f"{model}:latest" in names


def _run_models(frames_fn, truth, selos, title, args, label: str) -> list[dict]:
    """The same frames through each model, one after the other; returns one summary row per model."""
    from .ai_judge import make_ask
    from .evaluate import format_details, run_pipeline, score, summarize

    rows = []
    for model in [m.strip() for m in args.models.split(",") if m.strip()]:
        if args.provider == "ollama" and not _ollama_has(model):
            print(f"- {model}: não está instalado no Ollama (ollama pull {model}); pulei", file=sys.stderr)
            continue
        ask, name = make_ask(args.provider, model)
        if ask is None:
            print(f"- {model}: {name}", file=sys.stderr)
            continue
        print(f"[{label}] {name}: lendo {len(truth.events)} evento(s) esperados…", file=sys.stderr, flush=True)
        stats = run_pipeline(
            frames_fn(), selos, title, ask, _ocr if not args.no_ocr else None,
            interval=args.interval, keywords=args.keywords,
            on_progress=lambda t: print(f"    …{t:.0f} s de vídeo", file=sys.stderr, flush=True),
        )  # fmt: skip
        row = summarize(name, stats, score(truth, stats.hits))
        if args.details:
            print(format_details(row), file=sys.stderr)
        rows.append(row)
    return rows


def _save_results(root: Path, rows: list[dict], meta: dict, args) -> None:
    from .evaluate import result_json, slug

    out = Path(args.out) if args.out else root / "data" / "avaliacoes"
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    path = out / f"{stamp}-{slug(meta.get('what', 'avaliacao'))}.json"
    path.write_text(result_json(rows, meta), "utf-8")
    print(f"\nresultado completo em {path}", file=sys.stderr)


def cmd_video_texts(args: argparse.Namespace) -> int:
    """Lists the texts that showed up in a recording, to write keywords from the real screen."""
    from .evaluate import video_frames
    from .video_texts import format_texts, read_video_texts

    try:
        reader = _ocr()
    except Exception as e:  # noqa: BLE001
        print(f"OCR indisponível ({e}): rode pnpm detector:setup", file=sys.stderr)
        return 1
    print(f"Lendo {args.video} (1 quadro a cada {args.every:g} s, tudo neste PC)...", file=sys.stderr)
    items = read_video_texts(video_frames(Path(args.video), fps=max(1.0, 1 / args.every)), reader, every=args.every)
    for line in format_texts(items, args.search):
        print(line)
    return 0


def cmd_evaluate(args: argparse.Namespace) -> int:
    from .evaluate import format_table, load_truth, video_frames
    from .packs import find_pack

    root = Path(__file__).resolve().parents[2]
    truth = load_truth(Path(args.truth))
    game = args.pack or truth.game
    pack = find_pack(Path(args.packs), game) if game else None
    if pack is None:
        print("informe --pack <id do jogo> (ou ponha \"game\" no arquivo de verdade)", file=sys.stderr)
        return 2
    rows = _run_models(lambda: video_frames(Path(args.video), args.fps), truth, pack.selos, pack.title, args, pack.id)
    print(format_table(rows))
    _save_results(root, rows, {"what": f"video-{pack.id}", "video": args.video, "truth": args.truth, "provider": args.provider}, args)
    return 0 if rows else 1


def cmd_bench(args: argparse.Namespace) -> int:
    from .bench import BENCH, make_bench
    from .evaluate import format_table
    from .packs import find_pack

    root = Path(__file__).resolve().parents[2]
    games = list(BENCH) if args.game == "all" else [args.game]
    per_game: dict[str, list[dict]] = {}
    for g in games:
        pack = find_pack(Path(args.packs), g)
        if pack is None:
            print(f"pack {g} não encontrado", file=sys.stderr)
            return 2
        frames, truth = make_bench(g, pack.selos, args.fps, args.seed)
        per_game[g] = _run_models(lambda fr=frames: iter(fr), truth, pack.selos, pack.title, args, g)
        print(f"\n{pack.title}")
        print(format_table(per_game[g]))
    if len(games) > 1:
        total = _combine(per_game)
        print("\nJuntos")
        print(format_table(total))
    else:
        total = next(iter(per_game.values()))
    _save_results(root, total, {"what": f"bench-{args.game}", "games": games, "provider": args.provider, "seed": args.seed}, args)
    return 0 if total else 1


def _combine(per_game: dict[str, list[dict]]) -> list[dict]:
    """Sums the per-game rows of each model into one row."""
    by_model: dict[str, list[dict]] = {}
    for rows in per_game.values():
        for r in rows:
            by_model.setdefault(r["model"], []).append(r)
    out = []
    for model, rs in by_model.items():
        tp, fp, fn = (sum(r[k] for r in rs) for k in ("tp", "fp", "fn"))
        precision = tp / (tp + fp) if tp + fp else None
        recall = tp / (tp + fn) if tp + fn else None
        f1 = 2 * precision * recall / (precision + recall) if precision and recall else (0.0 if tp + fp and tp + fn else None)
        delays = [r["median_delay_s"] for r in rs if r["median_delay_s"] is not None]
        calls = [r["median_call_s"] for r in rs if r["median_call_s"] is not None]
        out.append({
            "model": model, "tp": tp, "fp": fp, "fn": fn, "precision": precision, "recall": recall, "f1": f1,
            "median_delay_s": sorted(delays)[len(delays) // 2] if delays else None,
            "calls": sum(r["calls"] for r in rs),
            "median_call_s": round(sum(calls) / len(calls), 2) if calls else None,
            "wall_s": round(sum(r["wall_s"] for r in rs), 1), "video_s": round(sum(r["video_s"] for r in rs), 1),
            "details": {k: [x for r in rs for x in r["details"][k]] for k in ("found", "missed", "false_positives")},
        })  # fmt: skip
    return out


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

    ev = sub.add_parser("evaluate", help="mede a IA numa gravação, contra um arquivo com o que realmente aconteceu")
    bn = sub.add_parser("bench", help="mede a IA em quadros sintéticos de jogo (cenas, diálogos, menus), sem gravação")
    for sp_ in (ev, bn):
        sp_.add_argument("--packs", default=str(root / "packs"))
        sp_.add_argument("--models", default="qwen2.5vl:3b", help="nomes separados por vírgula; cada um roda em sequência")
        sp_.add_argument("--provider", default="ollama", choices=["ollama", "anthropic"])
        sp_.add_argument("--fps", type=float, default=3.0)
        sp_.add_argument("--interval", type=float, default=8.0, help="intervalo entre olhadas com imagem (s de vídeo)")
        sp_.add_argument("--keywords", action="store_true", help="inclui também as palavras-chave do pack")
        sp_.add_argument("--no-ocr", action="store_true", help="sem OCR: só a olhada com imagem")
        sp_.add_argument("--details", action="store_true", help="lista o que pegou, o que perdeu e os erros")
        sp_.add_argument("--out", default="", help="pasta do resultado (padrão: data/avaliacoes)")
    ev.add_argument("--video", required=True)
    ev.add_argument("--truth", required=True, help="JSON com os eventos esperados")
    ev.add_argument("--pack", default="", help="id do jogo (ou \"game\" no arquivo de verdade)")
    ev.set_defaults(fn=cmd_evaluate)
    bn.add_argument("--game", default="all", choices=["all", "la", "smo"])
    bn.add_argument("--seed", type=int, default=0)
    bn.set_defaults(fn=cmd_bench)

    vt = sub.add_parser("video-texts", help="lista os textos que aparecem numa gravação (para escrever palavras-chave)")
    vt.add_argument("video")
    vt.add_argument("--every", type=float, default=1.0, help="segundos entre leituras")
    vt.add_argument("--search", default="", help="mostra só os textos que contêm isto")
    vt.set_defaults(fn=cmd_video_texts)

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
