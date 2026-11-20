"""Rewrites schema/selo-kinds.golden.json from the Python rules (detector/trofeus_detector/ai_judge.py, selo_kind).

Run after changing the rules (and change packages/shared/src/seloKind.ts to match):
    pnpm selos:tipos
"""

import glob
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "detector"))
from trofeus_detector.ai_judge import selo_kind  # noqa: E402

out = {}
for f in sorted(glob.glob(str(root / "packs" / "*" / "pack.json"))):
    p = json.loads(Path(f).read_text("utf-8"))
    out[p["id"]] = {s["id"]: selo_kind(s) for s in p["selos"]}
(root / "schema" / "selo-kinds.golden.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", "utf-8", newline="\n")
print("schema/selo-kinds.golden.json atualizado")
