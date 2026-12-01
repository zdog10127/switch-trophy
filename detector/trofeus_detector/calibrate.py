"""Calibrator back end: capture a frame, test a template rule, and write it into a pack (docs/DETECCAO.md).

Frames are always handled at the pack resolution (usually 1920×1080), so the boxes the hub draws map
1:1 to the `region` written in pack.json.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .obs import ANALYSIS_SIZE, ObsApi, SourceGuard
from .packs import load_pack, with_defaults, _schema
from .rules import scale_region
from .vision import FingerprintMatcher, RobustMatcher, make_fingerprint

Box = tuple[int, int, int, int]


class CalibrationError(Exception):
    pass


def parse_box(text: str) -> Box:
    parts = [int(round(float(p))) for p in text.split(",")]
    if len(parts) != 4 or parts[2] <= 0 or parts[3] <= 0:
        raise CalibrationError(f"retângulo inválido: {text}")
    return parts[0], parts[1], parts[2], parts[3]


def load_frame(path: Path, res: tuple[int, int]) -> np.ndarray:
    frame = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if frame is None:
        raise CalibrationError(f"não deu para abrir a imagem: {path.name}")
    if (frame.shape[1], frame.shape[0]) != res:
        frame = cv2.resize(frame, res, interpolation=cv2.INTER_AREA)
    return frame


def clamp_box(box: Box, res: tuple[int, int]) -> Box:
    x, y, w, h = box
    x, y = max(0, min(x, res[0] - 1)), max(0, min(y, res[1] - 1))
    return x, y, max(1, min(w, res[0] - x)), max(1, min(h, res[1] - y))


def crop(frame: np.ndarray, box: Box) -> np.ndarray:
    x, y, w, h = box
    out = frame[y : y + h, x : x + w]
    if out.size == 0:
        raise CalibrationError("o recorte ficou vazio")
    return out


def capture(obs: ObsApi, source: str, res: tuple[int, int]) -> np.ndarray:
    """Same guarantee as detection: only a capture device can be calibrated against."""
    guard = SourceGuard(obs, source).check()
    if not guard.ok:
        raise CalibrationError(guard.message)
    return obs.screenshot(source, res[0], res[1])


def score(frame_at_pack_res: np.ndarray, ref: np.ndarray, region: Box, res: tuple[int, int], strong_at: float = 0.88) -> float:
    """Score of `ref` inside `region`, computed exactly like TemplateEvaluator does at analysis size."""
    small = cv2.resize(frame_at_pack_res, ANALYSIS_SIZE, interpolation=cv2.INTER_AREA)
    s = ANALYSIS_SIZE[0] / res[0]
    ref_small = cv2.resize(ref, (max(1, round(ref.shape[1] * s)), max(1, round(ref.shape[0] * s))), interpolation=cv2.INTER_AREA)
    x0, y0, x1, y1 = scale_region(list(region), res, small.shape)
    area = small[y0:y1, x0:x1]
    if area.shape[0] < ref_small.shape[0] or area.shape[1] < ref_small.shape[1]:
        return 0.0
    return RobustMatcher(ref_small).match(area, strong_at)[0]


def fingerprint_score(frame_at_pack_res: np.ndarray, fp: dict[str, Any], res: tuple[int, int]) -> float:
    """How a shared copy of the rule (fingerprint only) would score this frame."""
    small = cv2.resize(frame_at_pack_res, ANALYSIS_SIZE, interpolation=cv2.INTER_AREA)
    return FingerprintMatcher(fp, res).match(small)[0]


def evaluate_rule(frame: np.ndarray, ref_box: Box, region: Box, res: tuple[int, int], live: list[np.ndarray] | None = None) -> dict[str, Any]:
    ref_box, region = clamp_box(ref_box, res), clamp_box(region, res)
    if not _inside(ref_box, region):
        raise CalibrationError("a região de busca precisa conter o recorte da referência")
    ref = crop(frame, ref_box)
    out: dict[str, Any] = {"self": round(score(frame, ref, region, res), 4), "live": []}
    try:
        fp = make_fingerprint(ref, ref_box)
    except ValueError:
        fp = None
    if fp is not None:
        out["fingerprint"] = {"self": round(fingerprint_score(frame, fp, res), 4), "live": []}
    for f in live or []:
        out["live"].append(round(score(f, ref, region, res), 4))
        if fp is not None:
            out["fingerprint"]["live"].append(round(fingerprint_score(f, fp, res), 4))
    return out


def _inside(inner: Box, outer: Box) -> bool:
    return (
        inner[0] >= outer[0]
        and inner[1] >= outer[1]
        and inner[0] + inner[2] <= outer[0] + outer[2]
        and inner[1] + inner[3] <= outer[1] + outer[3]
    )


def find_pack_file(packs_dir: Path, game_id: str) -> Path:
    for f in sorted(packs_dir.glob("*/pack.json")):
        try:
            if json.loads(f.read_text("utf-8")).get("id") == game_id:
                return f
        except (OSError, ValueError):
            continue
    raise CalibrationError(f"pack não encontrado: {game_id}")


def save_rule(
    packs_dir: Path,
    game_id: str,
    selo_id: str,
    frame_path: Path,
    ref_box: Box,
    region: Box,
    confidence: float,
    confirm: bool,
    stable: int,
    cooldown: int,
) -> dict[str, Any]:
    """Writes refs/<selo>.png (user-made, git-ignored) and updates the selo's rule in pack.json."""
    pack_file = find_pack_file(packs_dir, game_id)
    data = json.loads(pack_file.read_text("utf-8"))
    res = (int(data["resolution"][0]), int(data["resolution"][1]))
    ref_box, region = clamp_box(ref_box, res), clamp_box(region, res)
    if not _inside(ref_box, region):
        raise CalibrationError("a região de busca precisa conter o recorte da referência")
    selo = next((s for s in data["selos"] if s["id"] == selo_id), None)
    if selo is None:
        raise CalibrationError(f"selo não encontrado: {selo_id}")

    frame = load_frame(frame_path, res)
    refs = pack_file.parent / "refs"
    refs.mkdir(exist_ok=True)
    ref_rel = f"refs/{selo_id}.png"
    ref_img = crop(frame, ref_box)
    if not cv2.imwrite(str(pack_file.parent / ref_rel), ref_img):
        raise CalibrationError("não deu para gravar a referência")
    try:
        fingerprint = make_fingerprint(ref_img, ref_box)
    except ValueError:
        fingerprint = None  # a flat crop still works locally, it just cannot be shared

    rule: dict[str, Any] = {
        "type": "template",
        "ref": ref_rel,
        "region": list(region),
        "confidence": round(float(confidence), 3),
        "stableFrames": int(stable),
        "cooldownSec": int(cooldown),
        "confirm": bool(confirm),
    }
    if fingerprint is not None:
        rule["fingerprint"] = fingerprint
    old_rule = selo["rule"]
    selo["rule"] = rule
    schema = _schema(packs_dir)
    if schema is not None:
        import jsonschema

        try:
            jsonschema.validate(data, schema)
        except jsonschema.ValidationError as e:
            selo["rule"] = old_rule
            raise CalibrationError(f"regra inválida: {e.message}") from e
    pack_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    # Sanity check: the pack still loads the way the detector will load it.
    load_pack(pack_file, schema)
    return with_defaults(rule)


def save_learned_image_rule(
    packs_dir: Path,
    game_id: str,
    selo_id: str,
    frame: np.ndarray,
    ref_box: Box,
    region: Box,
    confidence: float = 0.88,
) -> dict[str, Any] | None:
    """Learning by marking, from the image: writes refs/<selo>.png (only on this PC, git-ignored) and a template
    rule with its fingerprint (shareable). A selo that already has another rule is left alone (returns None)."""
    import datetime
    import tempfile

    pack_file = find_pack_file(packs_dir, game_id)
    data = json.loads(pack_file.read_text("utf-8"))
    selo = next((s for s in data["selos"] if s["id"] == selo_id), None)
    if selo is None:
        raise CalibrationError(f"selo não encontrado: {selo_id}")
    if selo["rule"].get("type") != "manual":
        return None
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "frame.png"
        cv2.imwrite(str(path), frame)
        rule = save_rule(packs_dir, game_id, selo_id, path, tuple(ref_box), tuple(region), confidence, False, 2, 30)
    data = json.loads(pack_file.read_text("utf-8"))
    selo = next(s for s in data["selos"] if s["id"] == selo_id)
    selo["rule"]["learned"] = {
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "from": "imagem",
        "confirmations": 0,
        "rejections": 0,
    }
    pack_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return {**rule, "learned": selo["rule"]["learned"]}


def save_text_rule(
    packs_dir: Path,
    game_id: str,
    selo_id: str,
    region: Box,
    texts: list[str],
    confidence: float = 0.7,
    confirm: bool = True,
    stable: int = 1,
    cooldown: int = 30,
    learned: bool = False,
    only_if_manual: bool = False,
) -> dict[str, Any] | None:
    """Writes a text (OCR) rule into pack.json. No image is stored, so the rule can be shared.

    With only_if_manual, a selo that already has another rule is left alone (returns None): the learner
    never overwrites a rule the user made.
    """
    import datetime

    pack_file = find_pack_file(packs_dir, game_id)
    data = json.loads(pack_file.read_text("utf-8"))
    res = (int(data["resolution"][0]), int(data["resolution"][1]))
    selo = next((s for s in data["selos"] if s["id"] == selo_id), None)
    if selo is None:
        raise CalibrationError(f"selo não encontrado: {selo_id}")
    if only_if_manual and selo["rule"].get("type") != "manual":
        return None
    clean = [t.strip()[:120] for t in texts if len(t.strip()) >= 2][:8]
    if not clean:
        raise CalibrationError("informe pelo menos um texto")
    rule: dict[str, Any] = {
        "type": "ocr",
        "region": list(clamp_box(region, res)),
        "texts": clean,
        "confidence": round(float(confidence), 3),
        "stableFrames": int(stable),
        "cooldownSec": int(cooldown),
        "confirm": bool(confirm),
    }
    if learned:
        rule["learned"] = {
            "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "confirmations": 0,
            "rejections": 0,
        }
    old_rule = selo["rule"]
    selo["rule"] = rule
    schema = _schema(packs_dir)
    if schema is not None:
        import jsonschema

        try:
            jsonschema.validate(data, schema)
        except jsonschema.ValidationError as e:
            selo["rule"] = old_rule
            raise CalibrationError(f"regra inválida: {e.message}") from e
    pack_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    load_pack(pack_file, schema)
    return with_defaults(rule)


def read_text(frame: np.ndarray, region: Box, res: tuple[int, int], ocr) -> dict[str, Any]:
    """OCR of one region of a captured frame (the calibrator's "Ler texto" button)."""
    region = clamp_box(region, res)
    text, conf = ocr.read(crop(frame, region))
    return {"text": text, "confidence": round(float(conf), 3)}


def fingerprint_pack(packs_dir: Path, game_id: str) -> dict[str, Any]:
    """Adds the fingerprint to template rules calibrated before fingerprints existed (needs refs/ on disk)."""
    pack_file = find_pack_file(packs_dir, game_id)
    data = json.loads(pack_file.read_text("utf-8"))
    added = 0
    for selo in data["selos"]:
        rule = selo["rule"]
        if rule.get("type") != "template" or rule.get("fingerprint") or not rule.get("ref"):
            continue
        ref = cv2.imread(str(pack_file.parent / rule["ref"]), cv2.IMREAD_COLOR)
        if ref is None:
            continue
        # the box is where the crop sat; old rules only kept the search region, so centre it there
        x, y, w, h = rule["region"]
        bw, bh = ref.shape[1], ref.shape[0]
        box = [x + max(0, (w - bw) // 2), y + max(0, (h - bh) // 2), bw, bh]
        try:
            rule["fingerprint"] = make_fingerprint(ref, box)
            added += 1
        except ValueError:
            continue
    if added:
        schema = _schema(packs_dir)
        if schema is not None:
            import jsonschema

            jsonschema.validate(data, schema)
        pack_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    return {"added": added}


MENU_MARGIN = 60  # pack px searched around a menu mark (cards crop and shift a little)
MAX_MARKS = 4


def save_menu_mark(packs_dir: Path, game_id: str, frame_path: Path, box: Box) -> dict[str, Any]:
    """Teaches what the game's own menu looks like: refs/_menu-N.png (git-ignored) + its fingerprint.

    Keeps the newest MAX_MARKS marks. The detector uses them to switch the active game by itself.
    """
    import datetime

    pack_file = find_pack_file(packs_dir, game_id)
    data = json.loads(pack_file.read_text("utf-8"))
    res = (int(data["resolution"][0]), int(data["resolution"][1]))
    box = clamp_box(box, res)
    if box[2] < 24 or box[3] < 24:
        raise CalibrationError("recorte pequeno demais: marque uma parte maior do menu")
    frame = load_frame(frame_path, res)
    img = crop(frame, box)
    try:
        fingerprint = make_fingerprint(img, box)
    except ValueError as e:
        raise CalibrationError("esse recorte é liso demais: escolha uma parte com desenho ou texto") from e
    identify = data.setdefault("identify", {})
    marks = identify.setdefault("marks", [])
    # the next free file name, so older marks keep theirs
    used = {m.get("ref") for m in marks}
    n = next(i for i in range(1, 100) if f"refs/_menu-{i}.png" not in used)
    ref_rel = f"refs/_menu-{n}.png"
    (pack_file.parent / "refs").mkdir(exist_ok=True)
    if not cv2.imwrite(str(pack_file.parent / ref_rel), img):
        raise CalibrationError("não deu para gravar a referência")
    x, y, w, h = box
    region = clamp_box((x - MENU_MARGIN, y - MENU_MARGIN, w + 2 * MENU_MARGIN, h + 2 * MENU_MARGIN), res)
    mark = {
        "ref": ref_rel,
        "region": list(region),
        "fingerprint": fingerprint,
        "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
    }
    marks.append(mark)
    dropped = marks[:-MAX_MARKS]
    identify["marks"] = marks[-MAX_MARKS:]
    schema = _schema(packs_dir)
    if schema is not None:
        import jsonschema

        try:
            jsonschema.validate(data, schema)
        except jsonschema.ValidationError as e:
            raise CalibrationError(f"marca inválida: {e.message}") from e
    pack_file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", "utf-8")
    for m in dropped:
        if m.get("ref"):
            (pack_file.parent / m["ref"]).unlink(missing_ok=True)
    load_pack(pack_file, schema)
    return {"mark": mark, "marks": len(identify["marks"])}
