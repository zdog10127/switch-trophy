"""Loads packs/<dir>/pack.json, validates it against schema/pack.schema.json and fills rule defaults."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import jsonschema

RULE_DEFAULTS: dict[str, Any] = {"cooldownSec": 30, "confirm": False, "stableFrames": 2}
TYPE_DEFAULTS: dict[str, dict[str, Any]] = {
    "template": {"confidence": 0.88},
    "ocr": {"confidence": 0.8},
}


@dataclass
class Pack:
    id: str
    title: str
    theme: str
    resolution: tuple[int, int]
    dir: Path
    selos: list[dict[str, Any]] = field(default_factory=list)


def prereqs_met(selo: dict[str, Any], unlocked: set[str] | frozenset[str]) -> bool:
    """Story order (`requires` in the pack): the earlier selos must be unlocked before the detector awards this one.
    Selos with a `counter` ignore it: a running total counts from the start."""
    if selo.get("counter") or selo.get("playtime"):
        return True
    return all(r in unlocked for r in selo.get("requires") or [])


def with_defaults(rule: dict[str, Any]) -> dict[str, Any]:
    out = {**RULE_DEFAULTS, **TYPE_DEFAULTS.get(rule.get("type", ""), {}), **rule}
    if out.get("type") == "sequence":
        out["steps"] = [with_defaults(s) for s in out.get("steps", [])]
    return out


def _schema(packs_dir: Path) -> dict[str, Any] | None:
    path = packs_dir.parent / "schema" / "pack.schema.json"
    return json.loads(path.read_text("utf-8")) if path.exists() else None


def load_pack(path: Path, schema: dict[str, Any] | None = None) -> Pack:
    data = json.loads(path.read_text("utf-8"))
    if schema is not None:
        jsonschema.validate(data, schema)
    selos = [{**s, "rule": with_defaults(s["rule"])} for s in data["selos"]]
    w, h = data["resolution"]
    return Pack(data["id"], data["title"], data["theme"], (int(w), int(h)), path.parent, selos)


def find_pack(packs_dir: Path, game_id: str) -> Pack | None:
    """The engine is generic: it only knows the pack format, never a specific game."""
    schema = _schema(packs_dir)
    for f in sorted(packs_dir.glob("*/pack.json")):
        try:
            if json.loads(f.read_text("utf-8")).get("id") == game_id:
                return load_pack(f, schema)
        except (OSError, ValueError):
            continue
    return None
