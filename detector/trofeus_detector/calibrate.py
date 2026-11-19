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


def score(frame_at_pack_res: np.ndarray, ref: np.ndarray, region: Box, res: tuple[int, int]) -> float:
    """Score of `ref` inside `region`, computed exactly like TemplateEvaluator does at analysis size."""
    small = cv2.resize(frame_at_pack_res, ANALYSIS_SIZE, interpolation=cv2.INTER_AREA)
    s = ANALYSIS_SIZE[0] / res[0]
    ref_small = cv2.resize(ref, (max(1, round(ref.shape[1] * s)), max(1, round(ref.shape[0] * s))), interpolation=cv2.INTER_AREA)
    x0, y0, x1, y1 = scale_region(list(region), res, small.shape)
    area = small[y0:y1, x0:x1]
    if area.shape[0] < ref_small.shape[0] or area.shape[1] < ref_small.shape[1]:
        return 0.0
    _, best, _, _ = cv2.minMaxLoc(cv2.matchTemplate(area, ref_small, cv2.TM_CCOEFF_NORMED))
    return float(best) if np.isfinite(best) else 0.0


def evaluate_rule(frame: np.ndarray, ref_box: Box, region: Box, res: tuple[int, int], live: list[np.ndarray] | None = None) -> dict[str, Any]:
    ref_box, region = clamp_box(ref_box, res), clamp_box(region, res)
    if not _inside(ref_box, region):
        raise CalibrationError("a região de busca precisa conter o recorte da referência")
    ref = crop(frame, ref_box)
    out: dict[str, Any] = {"self": round(score(frame, ref, region, res), 4), "live": []}
    for f in live or []:
        out["live"].append(round(score(f, ref, region, res), 4))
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
    if not cv2.imwrite(str(pack_file.parent / ref_rel), crop(frame, ref_box)):
        raise CalibrationError("não deu para gravar a referência")

    rule: dict[str, Any] = {
        "type": "template",
        "ref": ref_rel,
        "region": list(region),
        "confidence": round(float(confidence), 3),
        "stableFrames": int(stable),
        "cooldownSec": int(cooldown),
        "confirm": bool(confirm),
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
    # Sanity check: the pack still loads the way the detector will load it.
    load_pack(pack_file, schema)
    return with_defaults(rule)
