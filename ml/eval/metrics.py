"""Métriques pures (sans E/S) pour comparer une prédiction à la vérité terrain.

Toutes les géométries sont supposées dans le même espace : px de l'image
redressée de l'annotation.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

Point = tuple[float, float]

# Classes évaluées par appariement de points.
POINT_KINDS = ("emergencyExit", "door", "equipment", "stair", "elevator")
# Classes représentées par un polygone : on utilise son centroïde.
POLYGON_POINT_KINDS = ("stair", "elevator")

DEFAULT_TOL_RATIO = 0.015
DEFAULT_WALL_TOL_PX = 3
ROUTE_PATH_WIDTH_RATIO = 0.01


# ---------------------------------------------------------------------------
# Utilitaires
# ---------------------------------------------------------------------------


def safe_div(num: float, den: float) -> float | None:
    """num / den, ou None si den == 0."""
    return num / den if den else None


def diagonal(size: tuple[int, int]) -> float:
    return math.hypot(size[0], size[1])


def polygon_centroid(polygon: Sequence[Sequence[float]]) -> Point:
    """Centroïde (aire signée) ; moyenne des sommets si le polygone est dégénéré."""
    pts = [(float(p[0]), float(p[1])) for p in polygon]
    n = len(pts)
    a = cx = cy = 0.0
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(a) < 1e-12:
        return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n)
    a *= 0.5
    return (cx / (6 * a), cy / (6 * a))


def element_point(element: dict[str, Any]) -> Point | None:
    """Point représentatif d'un élément ponctuel (position ou centroïde)."""
    if element.get("kind") in POLYGON_POINT_KINDS and element.get("polygon"):
        return polygon_centroid(element["polygon"])
    pos = element.get("position")
    if pos is None:
        return None
    return (float(pos[0]), float(pos[1]))


def elements_of_kind(elements: Iterable[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [e for e in elements if e.get("kind") == kind]


# ---------------------------------------------------------------------------
# Appariement de points
# ---------------------------------------------------------------------------


@dataclass
class MatchResult:
    """Résultat d'un appariement un-à-un."""

    tp: int
    fp: int
    fn: int
    pairs: list[tuple[int, int, float]] = field(default_factory=list)  # (i_pred, i_gt, dist)

    @property
    def precision(self) -> float | None:
        return safe_div(self.tp, self.tp + self.fp)

    @property
    def recall(self) -> float | None:
        return safe_div(self.tp, self.tp + self.fn)

    @property
    def f1(self) -> float | None:
        return f1_score(self.tp, self.fp, self.fn)


def f1_score(tp: int, fp: int, fn: int) -> float | None:
    return safe_div(2 * tp, 2 * tp + fp + fn)


def greedy_match(pred: Sequence[Point], gt: Sequence[Point], tol: float) -> MatchResult:
    """Appariement glouton un-à-un : paires triées par distance croissante, distance ≤ tol."""
    candidates: list[tuple[float, int, int]] = []
    for i, p in enumerate(pred):
        for j, g in enumerate(gt):
            d = math.hypot(p[0] - g[0], p[1] - g[1])
            if d <= tol:
                candidates.append((d, i, j))
    candidates.sort()
    used_p: set[int] = set()
    used_g: set[int] = set()
    pairs: list[tuple[int, int, float]] = []
    for d, i, j in candidates:
        if i in used_p or j in used_g:
            continue
        used_p.add(i)
        used_g.add(j)
        pairs.append((i, j, d))
    tp = len(pairs)
    return MatchResult(tp=tp, fp=len(pred) - tp, fn=len(gt) - tp, pairs=pairs)


def match_kind(
    pred_elements: Sequence[dict[str, Any]],
    gt_elements: Sequence[dict[str, Any]],
    kind: str,
    size: tuple[int, int],
    tol_ratio: float = DEFAULT_TOL_RATIO,
) -> tuple[MatchResult, list[dict[str, Any]], list[dict[str, Any]]]:
    """Apparie les éléments d'une classe ponctuelle. Renvoie (résultat, préd., GT) filtrés."""
    p_el = [e for e in elements_of_kind(pred_elements, kind) if element_point(e) is not None]
    g_el = [e for e in elements_of_kind(gt_elements, kind) if element_point(e) is not None]
    tol = tol_ratio * diagonal(size)
    res = greedy_match(
        [element_point(e) for e in p_el],  # type: ignore[misc]
        [element_point(e) for e in g_el],  # type: ignore[misc]
        tol,
    )
    return res, p_el, g_el


@dataclass
class EquipmentBreakdown:
    """Détail du matériel : score par type (appariement intra-type) + exactitude du type."""

    per_type: dict[str, MatchResult]
    matched: int
    type_correct: int

    @property
    def type_accuracy(self) -> float | None:
        return safe_div(self.type_correct, self.matched)


def equipment_breakdown(
    pred_elements: Sequence[dict[str, Any]],
    gt_elements: Sequence[dict[str, Any]],
    size: tuple[int, int],
    tol_ratio: float = DEFAULT_TOL_RATIO,
) -> EquipmentBreakdown:
    """Score indépendant du type (global) → exactitude du type parmi les paires appariées ;
    et score par ``equipmentType`` (appariement restreint au type)."""
    res, p_el, g_el = match_kind(pred_elements, gt_elements, "equipment", size, tol_ratio)
    correct = sum(
        1 for i, j, _ in res.pairs if p_el[i].get("equipmentType") == g_el[j].get("equipmentType")
    )
    types = sorted({e.get("equipmentType", "other") for e in [*p_el, *g_el]})
    tol = tol_ratio * diagonal(size)
    per_type: dict[str, MatchResult] = {}
    for t in types:
        pp = [element_point(e) for e in p_el if e.get("equipmentType", "other") == t]
        gg = [element_point(e) for e in g_el if e.get("equipmentType", "other") == t]
        per_type[t] = greedy_match(pp, gg, tol)  # type: ignore[arg-type]
    return EquipmentBreakdown(per_type=per_type, matched=res.tp, type_correct=correct)


# ---------------------------------------------------------------------------
# Rastérisation
# ---------------------------------------------------------------------------


def _blank(size: tuple[int, int]) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("1", (max(1, int(size[0])), max(1, int(size[1]))), 0)
    return img, ImageDraw.Draw(img)


def _to_mask(img: Image.Image) -> np.ndarray:
    return np.array(img, dtype=bool)


def _stroke(draw: ImageDraw.ImageDraw, points: Sequence[Sequence[float]], width: float) -> None:
    """Trace une polyligne épaisse avec jonctions arrondies."""
    pts = [(float(p[0]), float(p[1])) for p in points]
    w = max(1, round(width))
    if len(pts) >= 2:
        draw.line(pts, fill=1, width=w)
    r = w / 2.0
    if w > 2:
        for x, y in pts:
            draw.ellipse((x - r, y - r, x + r, y + r), fill=1)


def rasterize_walls(walls: Iterable[dict[str, Any]], size: tuple[int, int]) -> np.ndarray:
    """Masque booléen (h, w) des murs tracés avec leur épaisseur (px)."""
    img, draw = _blank(size)
    for w in walls:
        pts = w.get("points") or []
        if len(pts) >= 2:
            _stroke(draw, pts, float(w.get("thickness") or 1.0))
    return _to_mask(img)


def rasterize_routes(
    routes: Iterable[dict[str, Any]], size: tuple[int, int], path_width: float | None = None
) -> np.ndarray:
    """Masque des cheminements : polygones remplis + tracés épais (1 % de la diagonale)."""
    if path_width is None:
        path_width = ROUTE_PATH_WIDTH_RATIO * diagonal(size)
    img, draw = _blank(size)
    for r in routes:
        poly = r.get("polygon")
        if poly and len(poly) >= 3:
            draw.polygon([(float(p[0]), float(p[1])) for p in poly], fill=1, outline=1)
        path = r.get("path")
        if path and len(path) >= 2:
            _stroke(draw, path, path_width)
    return _to_mask(img)


def dilate(mask: np.ndarray, radius: int) -> np.ndarray:
    """Dilatation binaire par un disque de rayon ``radius`` (px), en numpy pur."""
    if radius <= 0:
        return mask.copy()
    h, w = mask.shape
    padded = np.pad(mask, radius, mode="constant", constant_values=False)
    out = np.zeros_like(mask)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy <= radius * radius:
                out |= padded[radius + dy : radius + dy + h, radius + dx : radius + dx + w]
    return out


@dataclass
class WallScore:
    pred_pixels: int
    gt_pixels: int
    pred_hits: int  # px prédits dans la GT dilatée
    gt_hits: int  # px GT dans la prédiction dilatée

    @property
    def precision(self) -> float | None:
        return safe_div(self.pred_hits, self.pred_pixels)

    @property
    def recall(self) -> float | None:
        return safe_div(self.gt_hits, self.gt_pixels)

    @property
    def f1(self) -> float | None:
        p, r = self.precision, self.recall
        if p is None or r is None or p + r == 0:
            return None
        return 2 * p * r / (p + r)


def wall_mask_score(
    pred: np.ndarray, gt: np.ndarray, tol_px: int = DEFAULT_WALL_TOL_PX
) -> WallScore:
    """Précision/rappel pixel des murs avec tolérance ``tol_px``."""
    return WallScore(
        pred_pixels=int(pred.sum()),
        gt_pixels=int(gt.sum()),
        pred_hits=int((pred & dilate(gt, tol_px)).sum()),
        gt_hits=int((gt & dilate(pred, tol_px)).sum()),
    )


def wall_score(
    pred_elements: Sequence[dict[str, Any]],
    gt_elements: Sequence[dict[str, Any]],
    size: tuple[int, int],
    tol_px: int = DEFAULT_WALL_TOL_PX,
) -> WallScore:
    return wall_mask_score(
        rasterize_walls(elements_of_kind(pred_elements, "wall"), size),
        rasterize_walls(elements_of_kind(gt_elements, "wall"), size),
        tol_px,
    )


@dataclass
class IoUScore:
    intersection: int
    union: int

    @property
    def iou(self) -> float | None:
        return safe_div(self.intersection, self.union)


def mask_iou(pred: np.ndarray, gt: np.ndarray) -> IoUScore:
    return IoUScore(intersection=int((pred & gt).sum()), union=int((pred | gt).sum()))


def route_iou(
    pred_elements: Sequence[dict[str, Any]],
    gt_elements: Sequence[dict[str, Any]],
    size: tuple[int, int],
) -> IoUScore:
    return mask_iou(
        rasterize_routes(elements_of_kind(pred_elements, "evacuationRoute"), size),
        rasterize_routes(elements_of_kind(gt_elements, "evacuationRoute"), size),
    )


# ---------------------------------------------------------------------------
# Texte / OCR
# ---------------------------------------------------------------------------

_NON_WORD = re.compile(r"[^0-9a-z]+")


def normalize_text(text: str) -> str:
    """Minuscules, sans accents ni ponctuation, espaces simples."""
    decomposed = unicodedata.normalize("NFKD", text)
    no_accents = "".join(c for c in decomposed if not unicodedata.combining(c))
    return _NON_WORD.sub(" ", no_accents.lower()).strip()


def words_of(elements: Iterable[dict[str, Any]]) -> Counter[str]:
    """Sac de mots des ``label.text`` et ``room.name``."""
    bag: Counter[str] = Counter()
    for e in elements:
        texts = []
        if e.get("kind") == "label" and e.get("text"):
            texts.append(e["text"])
        elif e.get("kind") == "room" and e.get("name"):
            texts.append(e["name"])
        for t in texts:
            bag.update(normalize_text(t).split())
    return bag


@dataclass
class TextScore:
    pred_words: int
    gt_words: int
    common: int

    @property
    def precision(self) -> float | None:
        return safe_div(self.common, self.pred_words)

    @property
    def recall(self) -> float | None:
        return safe_div(self.common, self.gt_words)


def text_score(
    pred_elements: Sequence[dict[str, Any]], gt_elements: Sequence[dict[str, Any]]
) -> TextScore:
    """Précision/rappel au niveau mot (intersection de multiensembles)."""
    p, g = words_of(pred_elements), words_of(gt_elements)
    return TextScore(
        pred_words=sum(p.values()), gt_words=sum(g.values()), common=sum((p & g).values())
    )


# ---------------------------------------------------------------------------
# Échelle et coins
# ---------------------------------------------------------------------------


def scale_error(pred_mpp: float | None, pred_method: str | None, gt_mpp: float) -> float | None:
    """Erreur relative |préd − GT| / GT, ou None si l'échelle prédite est provisoire."""
    if pred_mpp is None or pred_method in (None, "provisional") or gt_mpp <= 0:
        return None
    return abs(pred_mpp - gt_mpp) / gt_mpp


def corner_error(
    pred: Sequence[Sequence[float]] | None, gt: Sequence[Sequence[float]] | None
) -> float | None:
    """Distance moyenne (px source) entre coins homologues TL, TR, BR, BL."""
    if not pred or not gt or len(pred) != 4 or len(gt) != 4:
        return None
    return sum(math.hypot(p[0] - g[0], p[1] - g[1]) for p, g in zip(pred, gt, strict=True)) / 4
