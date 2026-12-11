/**
 * Recalage du cap d'un binôme sur les murs, en ligne droite.
 *
 * Le pied mesure un cap relatif à son allumage : même bien orienté au départ, le
 * trajet affiché peut être tourné de quelques dizaines de degrés. Or les couloirs
 * sont droits et parallèles aux murs : quand le binôme marche en ligne droite à
 * côté de murs alignés, sa direction doit suivre l'axe de ces murs. On mesure
 * l'écart et on tourne l'orientation du binôme d'autant (bornée : au-delà de
 * `alignMaxCorrectionDeg` on ne sait pas quel mur est suivi, on ne touche à rien).
 *
 * Fonctions pures. Positions du pied dans le repère du pied (m), murs dans celui
 * du plan (m).
 */
import { normalizeAngle, type Level, type Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";
import {
  beaconToPlan,
  dominantWallAxis,
  snapToAxis,
  type PlanFrame,
  type TeamCalibration,
} from "./beaconFrame";

export type Leg = { from: Point; to: Point };

type LegCfg = Pick<TrackingConfig, "alignMaxDevM">;
type AlignCfg = Pick<
  TrackingConfig,
  | "alignMinLegM"
  | "alignWallRadiusM"
  | "alignMaxCorrectionDeg"
  | "alignDeadbandDeg"
  | "minWallConfidence"
>;

/** Nombre de derniers points examinés (un point toutes les 0,3 m ou plus). */
const WINDOW = 60;

/**
 * Plus longue ligne droite qui se termine au dernier point : on remonte le
 * trajet tant que tous les points intermédiaires restent à moins de
 * `alignMaxDevM` de la droite départ → dernier point. null si trop court.
 */
export function straightLegEnding(points: Point[], cfg: LegCfg): Leg | null {
  const pts = points.slice(-WINDOW);
  if (pts.length < 2) return null;
  const end = pts[pts.length - 1]!;
  let best: Leg | null = null;
  for (let k = pts.length - 2; k >= 0; k--) {
    const start = pts[k]!;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    let straight = true;
    for (let j = k + 1; j < pts.length - 1; j++) {
      const dev = Math.abs((pts[j]![0] - start[0]) * dy - (pts[j]![1] - start[1]) * dx) / len;
      if (dev > cfg.alignMaxDevM) {
        straight = false;
        break;
      }
    }
    if (!straight) break;
    best = { from: start, to: end };
  }
  return best;
}

export type HeadingCheck = {
  /** Longueur de la ligne droite sur le plan (m). */
  lengthM: number;
  /** Rotation à ajouter (degrés, sens horaire) ; null = rien à corriger. */
  deltaDeg: number | null;
};

/**
 * Compare la direction d'une ligne droite à l'axe des murs voisins. La
 * correction est l'écart à la direction de la grille de murs la plus proche,
 * si elle est assez petite pour être crédible et assez grande pour compter.
 */
export function wallHeadingCheck(
  level: Level,
  leg: Leg,
  cal: TeamCalibration,
  frame: PlanFrame,
  cfg: AlignCfg,
): HeadingCheck {
  const a = beaconToPlan(leg.from, cal, frame);
  const b = beaconToPlan(leg.to, cal, frame);
  const lengthM = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (lengthM < cfg.alignMinLegM) return { lengthM, deltaDeg: null };
  const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const axis = dominantWallAxis(level, mid, cfg.alignWallRadiusM, cfg.minWallConfidence);
  if (axis === null) return { lengthM, deltaDeg: null };
  const theta = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const deltaDeg = (normalizeAngle(snapToAxis(theta, axis) - theta) * 180) / Math.PI;
  const abs = Math.abs(deltaDeg);
  const ok = abs >= cfg.alignDeadbandDeg && abs <= cfg.alignMaxCorrectionDeg;
  return { lengthM, deltaDeg: ok ? deltaDeg : null };
}
