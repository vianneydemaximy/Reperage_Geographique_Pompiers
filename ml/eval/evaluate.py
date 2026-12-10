"""Évaluation des prédictions du moteur face aux annotations ; rapport Markdown.

Usage (depuis ``ml/``) ::

    python -m eval.evaluate [--annotations ../data/annotations]
                            [--predictions ../data/predictions] [--out eval/reports]
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from . import __version__
from .formats import (
    GroundTruth,
    Prediction,
    align_prediction,
    load_ground_truth,
    load_prediction,
    prediction_mpp_in_gt_space,
)
from .metrics import (
    DEFAULT_TOL_RATIO,
    DEFAULT_WALL_TOL_PX,
    POINT_KINDS,
    EquipmentBreakdown,
    IoUScore,
    MatchResult,
    TextScore,
    WallScore,
    corner_error,
    equipment_breakdown,
    f1_score,
    match_kind,
    route_iou,
    safe_div,
    scale_error,
    text_score,
    wall_score,
)

ML_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = ML_DIR.parent
DEFAULT_ANNOTATIONS = REPO_DIR / "data" / "annotations"
DEFAULT_PREDICTIONS = REPO_DIR / "data" / "predictions"
DEFAULT_OUT = ML_DIR / "eval" / "reports"

TARGET_MS = 10_000  # objectif
MAX_MS = 60_000  # maximum acceptable

ALL_KINDS = (
    "wall",
    "room",
    "door",
    "emergencyExit",
    "evacuationRoute",
    "stair",
    "elevator",
    "equipment",
    "label",
)

KIND_FR = {
    "wall": "Murs",
    "room": "Pièces",
    "door": "Portes",
    "emergencyExit": "Issues de secours",
    "evacuationRoute": "Cheminements",
    "stair": "Escaliers",
    "elevator": "Ascenseurs",
    "equipment": "Matériel",
    "label": "Textes",
}


@dataclass
class ImageResult:
    """Résultats pour une image (prédiction + éventuelle vérité terrain)."""

    pred: Prediction
    gt: GroundTruth | None = None
    pred_counts: dict[str, int] = field(default_factory=dict)
    gt_counts: dict[str, int] = field(default_factory=dict)
    points: dict[str, MatchResult] = field(default_factory=dict)
    equipment: EquipmentBreakdown | None = None
    walls: WallScore | None = None
    routes: IoUScore | None = None
    text: TextScore | None = None
    scale_error: float | None = None
    corner_error: float | None = None
    warnings: list[str] = field(default_factory=list)

    @property
    def total_ms(self) -> float:
        if self.pred.total_ms is not None:
            return float(self.pred.total_ms)
        return float(sum(float(t.get("ms", 0.0)) for t in self.pred.timings))


def count_kinds(elements: Sequence[dict]) -> dict[str, int]:
    counts = dict.fromkeys(ALL_KINDS, 0)
    for e in elements:
        k = e.get("kind")
        counts[k] = counts.get(k, 0) + 1
    return counts


def evaluate_image(
    pred: Prediction,
    gt: GroundTruth | None,
    tol_ratio: float = DEFAULT_TOL_RATIO,
    wall_tol_px: int = DEFAULT_WALL_TOL_PX,
) -> ImageResult:
    """Calcule toutes les métriques d'une image."""
    res = ImageResult(pred=pred, gt=gt, pred_counts=count_kinds(pred.elements))
    if gt is None:
        return res
    res.warnings.extend(gt.warnings)
    res.gt_counts = count_kinds(gt.elements)
    p_el, warn = align_prediction(pred, gt)
    res.warnings.extend(warn)
    size = gt.rectified_size or pred.rectified_size
    if size is None:
        res.warnings.append(
            f"{pred.stem} : taille redressée inconnue, métriques géométriques ignorées."
        )
    else:
        for kind in POINT_KINDS:
            res.points[kind] = match_kind(p_el, gt.elements, kind, size, tol_ratio)[0]
        res.equipment = equipment_breakdown(p_el, gt.elements, size, tol_ratio)
        res.walls = wall_score(p_el, gt.elements, size, wall_tol_px)
        res.routes = route_iou(p_el, gt.elements, size)
    res.text = text_score(p_el, gt.elements)
    res.scale_error = scale_error(
        prediction_mpp_in_gt_space(pred, gt), pred.scale_method, gt.meters_per_pixel
    )
    res.corner_error = corner_error(pred.corners, gt.corners)
    return res


def find_annotation(annotations_dir: Path, stem: str) -> Path | None:
    candidate = annotations_dir / f"{stem}.json"
    return candidate if candidate.is_file() else None


def evaluate_dirs(
    annotations_dir: Path,
    predictions_dir: Path,
    tol_ratio: float = DEFAULT_TOL_RATIO,
    wall_tol_px: int = DEFAULT_WALL_TOL_PX,
) -> list[ImageResult]:
    results: list[ImageResult] = []
    for path in sorted(predictions_dir.glob("*.json")):
        pred = load_prediction(path)
        ann = find_annotation(annotations_dir, pred.stem)
        gt = load_ground_truth(ann, pred.stem) if ann else None
        results.append(evaluate_image(pred, gt, tol_ratio, wall_tol_px))
    return results


# ---------------------------------------------------------------------------
# Rapport Markdown
# ---------------------------------------------------------------------------


def pct(v: float | None) -> str:
    return "—" if v is None else f"{100 * v:.1f} %"


def num(v: float | None, digits: int = 1) -> str:
    return "—" if v is None else f"{v:.{digits}f}"


def table(headers: Sequence[str], rows: Sequence[Sequence[str]]) -> list[str]:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    out += ["| " + " | ".join(r) + " |" for r in rows]
    return out


def timing_status(total: float) -> str:
    if total > MAX_MS:
        return "**MAXIMUM DÉPASSÉ** (> 60 s)"
    if total > TARGET_MS:
        return "**objectif dépassé** (> 10 s)"
    return "OK"


def _display_path(p: Path) -> str:
    """Chemin relatif au dépôt (le rapport est versionné : pas de chemin personnel)."""
    repo_root = Path(__file__).resolve().parents[2]
    try:
        return Path(p).resolve().relative_to(repo_root).as_posix()
    except ValueError:
        return Path(p).name


def render_report(
    results: Sequence[ImageResult],
    annotations_dir: Path,
    predictions_dir: Path,
    now: datetime,
    tol_ratio: float = DEFAULT_TOL_RATIO,
    wall_tol_px: int = DEFAULT_WALL_TOL_PX,
) -> str:
    with_gt = [r for r in results if r.gt is not None]
    versions = sorted({r.pred.engine_version for r in results})
    lines: list[str] = [
        f"# Rapport d'évaluation — {now:%Y-%m-%d %H:%M}",
        "",
        f"- Date : {now:%Y-%m-%d %H:%M}",
        f"- Version(s) du moteur : {', '.join(versions) or '—'}",
        f"- Outil d'évaluation : reperage-ml {__version__}",
        f"- Prédictions : `{_display_path(predictions_dir)}` ({len(results)} fichier(s))",
        f"- Annotations : `{_display_path(annotations_dir)}`"
        f" ({len(with_gt)} image(s) avec vérité terrain)",
        f"- Tolérance points : {tol_ratio:g} × diagonale de l'image redressée ;"
        f" tolérance murs : {wall_tol_px} px",
        "",
    ]

    warnings = [w for r in results for w in r.warnings]
    if warnings:
        lines += ["## Avertissements", "", *[f"- {w}" for w in warnings], ""]

    if not with_gt:
        lines += [
            "> Aucune vérité terrain disponible : seuls les temps et les comptages sont rapportés.",
            "",
        ]

    # --- Résumé par image -------------------------------------------------
    lines += ["## Résumé par image", ""]
    headers = ["Image", "Vérité terrain", "Éléments préd.", "Éléments VT"]
    headers += [f"{KIND_FR[k]} P/R/F1" for k in POINT_KINDS]
    headers += ["Murs P/R", "Cheminements IoU", "OCR P/R", "Erreur échelle", "Erreur coins (px)"]
    rows = []
    for r in results:
        n_pred = sum(r.pred_counts.values())
        if r.gt is None:
            rows.append(
                [r.pred.stem, "pas de vérité terrain", str(n_pred), "—"]
                + ["—"] * (len(headers) - 4)
            )
            continue
        row = [r.pred.stem, "oui", str(n_pred), str(sum(r.gt_counts.values()))]
        for k in POINT_KINDS:
            m = r.points.get(k)
            row.append(
                "—"
                if m is None or (m.tp + m.fp + m.fn) == 0
                else f"{pct(m.precision)} / {pct(m.recall)} / {pct(m.f1)}"
            )
        row.append(f"{pct(r.walls.precision)} / {pct(r.walls.recall)}" if r.walls else "—")
        row.append(pct(r.routes.iou) if r.routes else "—")
        row.append(f"{pct(r.text.precision)} / {pct(r.text.recall)}" if r.text else "—")
        row.append("non estimée" if r.scale_error is None else pct(r.scale_error))
        row.append(num(r.corner_error))
        rows.append(row)
    lines += [*table(headers, rows), ""]

    # --- Comptages ---------------------------------------------------------
    lines += ["## Comptages par classe (prédits / vérité terrain)", ""]
    rows = []
    for r in results:
        cells = [r.pred.stem]
        for k in ALL_KINDS:
            g = str(r.gt_counts.get(k, 0)) if r.gt is not None else "—"
            cells.append(f"{r.pred_counts.get(k, 0)} / {g}")
        rows.append(cells)
    lines += [*table(["Image", *[KIND_FR[k] for k in ALL_KINDS]], rows), ""]

    # --- Agrégats ------------------------------------------------------------
    if with_gt:
        lines += _render_aggregates(with_gt)

    # --- Temps ------------------------------------------------------------
    lines += _render_timings(results)
    return "\n".join(lines).rstrip() + "\n"


def _render_aggregates(with_gt: Sequence[ImageResult]) -> list[str]:
    lines = ["## Agrégat (micro) par classe", ""]
    rows = []
    for k in POINT_KINDS:
        tp = sum(r.points[k].tp for r in with_gt if k in r.points)
        fp = sum(r.points[k].fp for r in with_gt if k in r.points)
        fn = sum(r.points[k].fn for r in with_gt if k in r.points)
        rows.append(
            [
                KIND_FR[k], str(tp), str(fp), str(fn),
                pct(safe_div(tp, tp + fp)), pct(safe_div(tp, tp + fn)), pct(f1_score(tp, fp, fn)),
            ]
        )  # fmt: skip
    lines += [*table(["Classe", "VP", "FP", "FN", "Précision", "Rappel", "F1"], rows), ""]

    # Matériel par type
    eqs = [r.equipment for r in with_gt if r.equipment is not None]
    matched = sum(e.matched for e in eqs)
    correct = sum(e.type_correct for e in eqs)
    lines += [
        "### Matériel par type",
        "",
        "Score global indépendant du type ci-dessus ; exactitude du type parmi les paires"
        f" appariées : **{pct(safe_div(correct, matched))}** ({correct}/{matched}).",
        "",
    ]
    types = sorted({t for e in eqs for t in e.per_type})
    if types:
        rows = []
        for t in types:
            ms = [e.per_type[t] for e in eqs if t in e.per_type]
            tp, fp, fn = (sum(m.tp for m in ms), sum(m.fp for m in ms), sum(m.fn for m in ms))
            rows.append(
                [
                    t, str(tp), str(fp), str(fn),
                    pct(safe_div(tp, tp + fp)), pct(safe_div(tp, tp + fn)),
                    pct(f1_score(tp, fp, fn)),
                ]
            )  # fmt: skip
        lines += [*table(["Type", "VP", "FP", "FN", "Précision", "Rappel", "F1"], rows), ""]

    walls = [r.walls for r in with_gt if r.walls is not None]
    routes = [r.routes for r in with_gt if r.routes is not None]
    texts = [r.text for r in with_gt if r.text is not None]
    scales = [r.scale_error for r in with_gt if r.scale_error is not None]
    corners = [r.corner_error for r in with_gt if r.corner_error is not None]
    wp = safe_div(sum(w.pred_hits for w in walls), sum(w.pred_pixels for w in walls))
    wr = safe_div(sum(w.gt_hits for w in walls), sum(w.gt_pixels for w in walls))
    iou = safe_div(sum(x.intersection for x in routes), sum(x.union for x in routes))
    tp_ = safe_div(sum(t.common for t in texts), sum(t.pred_words for t in texts))
    tr_ = safe_div(sum(t.common for t in texts), sum(t.gt_words for t in texts))
    rows = [
        ["Murs — précision pixel", pct(wp)],
        ["Murs — rappel pixel", pct(wr)],
        ["Cheminements — IoU", pct(iou)],
        ["OCR — précision mots", pct(tp_)],
        ["OCR — rappel mots", pct(tr_)],
        [
            "Échelle — erreur relative moyenne",
            f"{pct(sum(scales) / len(scales))} ({len(scales)} image(s))"
            if scales
            else "non estimée",
        ],
        [
            "Coins — erreur moyenne (px source)",
            f"{num(sum(corners) / len(corners))} ({len(corners)} image(s))" if corners else "—",
        ],
    ]
    lines += ["## Agrégat (micro) — autres métriques", "", *table(["Métrique", "Valeur"], rows), ""]
    return lines


def _render_timings(results: Sequence[ImageResult]) -> list[str]:
    steps: list[str] = []
    for r in results:
        for t in r.pred.timings:
            s = str(t.get("step", "?"))
            if s not in steps:
                steps.append(s)
    lines = [
        "## Temps de traitement (ms)",
        "",
        f"Objectif : ≤ {TARGET_MS:,} ms par image ; maximum : {MAX_MS:,} ms.".replace(",", " "),
        "",
    ]
    rows = []
    for r in results:
        by_step: dict[str, float] = {}
        for t in r.pred.timings:
            s = str(t.get("step", "?"))
            by_step[s] = by_step.get(s, 0.0) + float(t.get("ms", 0.0))
        total = r.total_ms
        rows.append(
            [r.pred.stem]
            + [num(by_step.get(s)) for s in steps]
            + [num(total), timing_status(total)]
        )
    lines += [*table(["Image", *steps, "Total", "Statut"], rows), ""]
    if results:
        totals = [r.total_ms for r in results]
        lines += [
            f"Moyenne : {num(sum(totals) / len(totals))} ms ; max : {num(max(totals))} ms ;"
            f" au-delà de l'objectif : {sum(t > TARGET_MS for t in totals)} ;"
            f" au-delà du maximum : {sum(t > MAX_MS for t in totals)}.",
            "",
        ]
    return lines


def write_report(report: str, out_dir: Path, now: datetime) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    dated = out_dir / f"rapport-{now:%Y-%m-%d-%H%M}.md"
    dated.write_text(report, encoding="utf-8")
    (out_dir / "latest.md").write_text(report, encoding="utf-8")
    return dated


def main(argv: Sequence[str] | None = None, now: datetime | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m eval.evaluate",
        description="Évalue les prédictions du moteur face aux annotations et écrit un rapport.",
    )
    parser.add_argument("--annotations", type=Path, default=DEFAULT_ANNOTATIONS)
    parser.add_argument("--predictions", type=Path, default=DEFAULT_PREDICTIONS)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--tol-ratio", type=float, default=DEFAULT_TOL_RATIO)
    parser.add_argument("--wall-tol-px", type=int, default=DEFAULT_WALL_TOL_PX)
    args = parser.parse_args(argv)

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # console Windows

    if not args.predictions.is_dir() or not any(args.predictions.glob("*.json")):
        print(
            f"Aucune prédiction trouvée dans « {args.predictions} ». Lancez d'abord la CLI du"
            " moteur TypeScript pour générer data/predictions/<image>.json. Rien à évaluer."
        )
        return 0

    now = now or datetime.now()
    results = evaluate_dirs(args.annotations, args.predictions, args.tol_ratio, args.wall_tol_px)
    report = render_report(
        results, args.annotations, args.predictions, now, args.tol_ratio, args.wall_tol_px
    )
    path = write_report(report, args.out, now)
    n_gt = sum(r.gt is not None for r in results)
    print(
        f"{len(results)} prédiction(s) évaluée(s), {n_gt} avec vérité terrain."
        f" Rapport : {path} (et {args.out / 'latest.md'})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
