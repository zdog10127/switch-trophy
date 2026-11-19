"""Image matching that survives a different capture card, and "fingerprints" that can be shared.

Robust template matching (docs/DETECCAO.md, "Recorte robusto"), tried in order until one is strong:
  1. colour TM_CCOEFF_NORMED (already insensitive to linear brightness/contrast changes);
  2. the same on gradient magnitude (edges), which ignores colour casts and gamma differences;
  3. a few nearby scales (capture cards crop or scale the picture slightly differently);
  4. ORB keypoints + a similarity transform, which tolerates bigger scale changes. Its score is capped
     below the rule's confidence, so on its own it only ever produces a candidate for the phone panel.

A fingerprint is a perceptual hash (pHash + dHash, 128 bits) plus a 3x3 grid of average colours of the
reference crop. It identifies the screen element but cannot be turned back into the picture, so it can
travel in pack.json and be shared without distributing game art.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

# ---------------- robust template matching ----------------

SCALES = (0.92, 0.96, 1.04, 1.08)
# ORB alone never unlocks: its score stays this far below the rule's confidence.
ORB_MARGIN = 0.02
ORB_MIN_INLIERS = 10


def edges(img: np.ndarray) -> np.ndarray:
    """Gradient magnitude of the grey image, as float32 (what step 2 compares)."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    g = cv2.GaussianBlur(g, (3, 3), 0).astype(np.float32)
    gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    return cv2.magnitude(gx, gy)


def _best(area: np.ndarray, ref: np.ndarray, min_std: float = 4.0) -> float:
    """Best TM_CCOEFF_NORMED score, ignoring windows with (almost) no variation.

    A flat window divides by ~zero and OpenCV reports nonsense there (often exactly 1.0), which on edge
    maps of plain backgrounds would be a false hit.
    """
    rh, rw = ref.shape[:2]
    if area.shape[0] < rh or area.shape[1] < rw or rh < 4 or rw < 4:
        return 0.0
    if float(ref.std()) < min_std * 0.5:
        return 0.0
    res = cv2.matchTemplate(area, ref, cv2.TM_CCOEFF_NORMED)
    g = cv2.cvtColor(area, cv2.COLOR_BGR2GRAY) if area.ndim == 3 else area
    g = g.astype(np.float32)
    mean = cv2.boxFilter(g, -1, (rw, rh), normalize=True, borderType=cv2.BORDER_CONSTANT)
    sq = cv2.boxFilter(g * g, -1, (rw, rh), normalize=True, borderType=cv2.BORDER_CONSTANT)
    var = np.maximum(sq - mean * mean, 0)
    # boxFilter is centred; matchTemplate positions are top-left corners
    oy, ox = rh // 2, rw // 2
    var = var[oy : oy + res.shape[0], ox : ox + res.shape[1]]
    res = np.where((var >= min_std * min_std) & np.isfinite(res), res, -1.0)
    best = float(res.max()) if res.size else 0.0
    return min(1.0, max(0.0, best))


@dataclass
class OrbRef:
    keypoints: Any
    descriptors: np.ndarray | None


_orb = None


def _orb_detector():
    global _orb
    if _orb is None:
        _orb = cv2.ORB_create(nfeatures=400, scaleFactor=1.2, nlevels=4, edgeThreshold=11, patchSize=11, fastThreshold=12)
    return _orb


def orb_ref(ref: np.ndarray) -> OrbRef:
    g = cv2.cvtColor(ref, cv2.COLOR_BGR2GRAY)
    kp, des = _orb_detector().detectAndCompute(g, None)
    return OrbRef(kp, des)


def orb_score(area: np.ndarray, ref: OrbRef) -> tuple[float, int]:
    """Fraction-like score (0..1) and inlier count of a scale+rotation+shift fit of the reference in area."""
    if ref.descriptors is None or len(ref.keypoints) < ORB_MIN_INLIERS:
        return 0.0, 0
    g = cv2.cvtColor(area, cv2.COLOR_BGR2GRAY)
    kp, des = _orb_detector().detectAndCompute(g, None)
    if des is None or len(kp) < ORB_MIN_INLIERS:
        return 0.0, 0
    pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(ref.descriptors, des, k=2)
    good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < 0.75 * p[1].distance]
    if len(good) < ORB_MIN_INLIERS:
        return 0.0, 0
    src = np.float32([ref.keypoints[m.queryIdx].pt for m in good])
    dst = np.float32([kp[m.trainIdx].pt for m in good])
    m, mask = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=3.0)
    if m is None or mask is None:
        return 0.0, 0
    scale = math.hypot(m[0, 0], m[1, 0])
    angle = abs(math.degrees(math.atan2(m[1, 0], m[0, 0])))
    inliers = int(mask.sum())
    # The element appears upright and at roughly the same size: anything else is a coincidence.
    if not (0.7 <= scale <= 1.4) or angle > 8 or inliers < ORB_MIN_INLIERS:
        return 0.0, inliers
    ratio = inliers / len(good)
    coverage = min(1.0, inliers / max(ORB_MIN_INLIERS, 0.4 * len(ref.keypoints)))
    return round(ratio * coverage, 4), inliers


class RobustMatcher:
    """Matches one reference crop (already at the frame's scale) inside search areas."""

    def __init__(self, ref: np.ndarray):
        self.ref = ref
        self.ref_edges = edges(ref)
        self._scaled: dict[float, tuple[np.ndarray, np.ndarray]] = {}
        self._orb: OrbRef | None = None

    def _at(self, s: float) -> tuple[np.ndarray, np.ndarray]:
        if s not in self._scaled:
            h, w = self.ref.shape[:2]
            r = cv2.resize(self.ref, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)
            self._scaled[s] = (r, edges(r))
        return self._scaled[s]

    def match(self, area: np.ndarray, strong_at: float) -> tuple[float, str]:
        """Best score and the method that found it ("cor", "bordas", "escala 1.04", "pontos")."""
        best, how = _best(area, self.ref), "cor"
        if best >= strong_at:
            return best, how
        area_edges = edges(area)
        e = _best(area_edges, self.ref_edges)
        if e > best:
            best, how = e, "bordas"
        if best >= strong_at:
            return best, how
        for s in SCALES:
            r, re_ = self._at(s)
            sc = max(_best(area, r), _best(area_edges, re_))
            if sc > best:
                best, how = sc, f"escala {s:.2f}"
            if best >= strong_at:
                return best, how
        if self._orb is None:
            self._orb = orb_ref(self.ref)
        o, inliers = orb_score(area, self._orb)
        o = min(o, strong_at - ORB_MARGIN)
        if o > best:
            best, how = o, f"pontos ({inliers})"
        return best, how


# ---------------- fingerprints ----------------

HASH_HEX = 32  # 128 bits: pHash (64) + dHash (64)
FINGERPRINT_STRONG = 0.84  # similarity at which a fingerprint counts as a sure match
FINGERPRINT_FLOOR = 0.76  # below this a window is unrelated (random windows land around 0.5-0.65)
FLAT_STD = 6.0


def _phash(gray: np.ndarray) -> int:
    small = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    low = cv2.dct(small)[:8, :8].flatten()
    med = float(np.median(low[1:]))
    bits = 0
    for v in low:
        bits = (bits << 1) | int(v > med)
    return bits


def _dhash(gray: np.ndarray) -> int:
    small = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA).astype(np.int16)
    diff = (small[:, 1:] > small[:, :-1]).flatten()
    bits = 0
    for v in diff:
        bits = (bits << 1) | int(v)
    return bits


def image_hash(img: np.ndarray) -> str:
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return f"{_phash(g):016x}{_dhash(g):016x}"


def color_grid(img: np.ndarray) -> list[str]:
    """Average colour of each cell of a 3x3 grid, as #rrggbb."""
    small = cv2.resize(img, (3, 3), interpolation=cv2.INTER_AREA)
    return [f"#{int(p[2]):02x}{int(p[1]):02x}{int(p[0]):02x}" for row in small for p in row]


def make_fingerprint(crop: np.ndarray, box: list[int] | tuple[int, ...]) -> dict[str, Any]:
    """Fingerprint of a reference crop cut at pack resolution; `box` is where it sits, in pack pixels."""
    if crop.size == 0 or float(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY).std()) < FLAT_STD:
        raise ValueError("o recorte é liso demais para virar impressão digital")
    return {"box": [int(v) for v in box], "hash": image_hash(crop), "colors": color_grid(crop)}


def hash_similarity(a: str, b: str) -> float:
    return 1.0 - bin(int(a, 16) ^ int(b, 16)).count("1") / (len(a) * 4)


def _lab(colors: list[str]) -> np.ndarray:
    px = np.array([[[int(c[5:7], 16), int(c[3:5], 16), int(c[1:3], 16)] for c in colors]], np.uint8)
    return cv2.cvtColor(px, cv2.COLOR_BGR2LAB).astype(np.float32)[0]


def color_similarity(a: list[str], b: list[str]) -> float:
    if len(a) != len(b) or not a:
        return 1.0
    d = float(np.linalg.norm(_lab(a) - _lab(b), axis=1).mean())
    return max(0.0, 1.0 - d / 60.0)


class FingerprintMatcher:
    """Looks for a fingerprinted element around where it was recorded (a small shift/scale search)."""

    def __init__(self, fp: dict[str, Any], pack_res: tuple[int, int], search: int = 40):
        self.box = fp["box"]
        self.hash = fp["hash"]
        self.colors = fp.get("colors") or []
        self.pack_res = pack_res
        self.search = search

    def match(self, frame: np.ndarray) -> tuple[float, tuple[int, int, float]]:
        """Best similarity (hash, then nudged by the colours) and where it was found (dx, dy, scale)."""
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        fh, fw = frame.shape[:2]
        sx, sy = fw / self.pack_res[0], fh / self.pack_res[1]
        x, y, w, h = self.box
        cx, cy, bw, bh = x * sx, y * sy, w * sx, h * sy
        reach = max(2, round(self.search * sx))

        def bounds(dx: int, dy: int, s: float) -> tuple[int, int, int, int] | None:
            ww, hh = bw * s, bh * s
            x0 = round(cx + dx - (ww - bw) / 2)
            y0 = round(cy + dy - (hh - bh) / 2)
            x1, y1 = x0 + round(ww), y0 + round(hh)
            if x0 < 0 or y0 < 0 or x1 > fw or y1 > fh or x1 - x0 < 8 or y1 - y0 < 8:
                return None
            return x0, y0, x1, y1

        def at(dx: int, dy: int, s: float) -> float:
            b = bounds(dx, dy, s)
            if b is None:
                return 0.0
            win = gray[b[1] : b[3], b[0] : b[2]]
            if float(win.std()) < FLAT_STD:
                return 0.0
            return hash_similarity(self.hash, f"{_phash(win):016x}{_dhash(win):016x}")

        best, where = 0.0, (0, 0, 1.0)
        step = max(2, reach // 4)
        offsets = [i * step for i in range(-(reach // step), reach // step + 1)]  # always includes 0
        for s in (1.0, 0.94, 1.06):
            for dy in offsets:
                for dx in offsets:
                    v = at(dx, dy, s)
                    if v > best:
                        best, where = v, (dx, dy, s)
        # refine around the best coarse position
        bx, by, bs = where
        for dy in range(by - step + 1, by + step):
            for dx in range(bx - step + 1, bx + step):
                v = at(dx, dy, bs)
                if v > best:
                    best, where = v, (dx, dy, bs)
        b = bounds(*where)
        if b is None or best < FINGERPRINT_FLOOR - 0.05 or not self.colors:
            return best, where
        c = color_similarity(self.colors, color_grid(frame[b[1] : b[3], b[0] : b[2]]))
        return best * (0.8 + 0.2 * c), where
