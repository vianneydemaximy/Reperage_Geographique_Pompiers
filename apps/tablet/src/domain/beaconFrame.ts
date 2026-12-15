/**
 * Passage du repère du pied (balise) au repère du plan.
 *
 * Repère du pied : origine = point d'allumage, axe x = direction du pompier à
 * l'allumage, cap croissant dans le sens horaire (x += cos(cap), y += sin(cap)).
 * C'est donc un repère « y vers le bas » comme celui du plan : une simple
 * rotation suffit, sauf si le capteur est monté à l'envers (miroir).
 *
 *   plan = entrée + R(angleEntrée + rotation) · M · s · (pied − origine) + décalage
 *
 * - angleEntrée : direction sur le plan du cap 0° : de l'entrée vers
 *   l'intérieur, alignée sur les murs proches de l'entrée (voir
 *   config/tracking.ts) ;
 * - rotation : correction fine propre au binôme (jauge d'orientation) ;
 * - M : miroir facultatif (y → −y) ;
 * - s : facteur d'étalonnage des distances ;
 * - décalage : recalage manuel du chef (glisser le point à sa vraie place).
 */
import { levelExtent, normalizeAngle, type Level, type Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";

/** Paramètres communs à tous les binômes d'un niveau. */
export type PlanFrame = {
  /** Point du plan (m) correspondant à l'origine du pied. */
  entrance: Point;
  /** Direction sur le plan (rad, sens horaire, 0 = +x) du cap 0° du pied. */
  entryAngle: number;
  mirror: boolean;
  distanceScale: number;
  /** false si le plan n'a pas d'entrée de secours : position approximative. */
  hasEntrance: boolean;
  /** Origine de la direction d'entrée : réglage du chef, config, murs ou centre du plan. */
  entrySource: "chief" | "config" | "walls" | "center";
};

/** Calage propre à un binôme. */
export type TeamCalibration = {
  /** Point du repère du pied considéré comme l'entrée (remis à zéro par « Engager »). */
  origin: Point;
  /** Élévation du pied (m) au moment de l'engagement, pour mesurer +3 m relatifs. */
  originZ?: number;
  /** Décalage (m, repère du plan) posé par « Recaler ». */
  offset: Point;
  /** Distance parcourue (m, repère du pied) au moment du dernier calage. */
  distanceAtCalibration: number;
  /** Correction d'orientation du binôme (degrés, sens horaire) : jauge du chef. */
  rotationDeg: number;
  /** Direction pas encore connue : les premiers pas la fixeront (voir `initHeading`). */
  awaitingHeading?: boolean;
};

export const DEFAULT_CALIBRATION: TeamCalibration = {
  origin: [0, 0],
  originZ: 0,
  offset: [0, 0],
  distanceAtCalibration: 0,
  rotationDeg: 0,
};

const deg = (d: number) => (d * Math.PI) / 180;

/** Distance d'un point à un segment. */
function distToSegment(p: Point, a: Point, b: Point): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const l2 = ex * ex + ey * ey;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2));
  return Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey);
}

/**
 * Orientation dominante (rad, définie à 90° près) des murs proches d'un point.
 * Les murs d'une entrée sont parallèles à la façade ou perpendiculaires (couloir) :
 * on moyenne 4θ, pondéré par longueur, confiance et proximité. null si aucun
 * mur proche ou si leurs directions ne s'accordent pas.
 */
export function dominantWallAxis(
  level: Level,
  at: Point,
  radius: number,
  minConfidence: number,
): number | null {
  for (const r of [radius, radius * 2]) {
    let c = 0;
    let s = 0;
    let total = 0;
    for (const el of level.elements) {
      if (el.kind !== "wall") continue;
      if (el.status === "auto" && el.confidence < minConfidence) continue;
      const conf = el.status === "auto" ? el.confidence : 1;
      for (let i = 1; i < el.points.length; i++) {
        const a = el.points[i - 1]!;
        const b = el.points[i]!;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const d = distToSegment(at, a, b);
        if (len < 1e-6 || d > r) continue;
        const w = Math.min(len, 2 * r) * conf * (1 - (0.5 * d) / r);
        const th = Math.atan2(b[1] - a[1], b[0] - a[0]);
        c += w * Math.cos(4 * th);
        s += w * Math.sin(4 * th);
        total += w;
      }
    }
    // Accord des directions : 1 = toutes alignées sur la même grille.
    if (total > 0) return Math.hypot(c, s) / total >= 0.3 ? Math.atan2(s, c) / 4 : null;
  }
  return null;
}

/** Parmi les 4 directions de la grille `axis`, celle la plus proche de `approx`. */
export function snapToAxis(approx: number, axis: number): number {
  const k = Math.round(normalizeAngle(approx - axis) / (Math.PI / 2));
  return normalizeAngle(axis + (k * Math.PI) / 2);
}

/** Repère d'un niveau à partir de son entrée de secours et de la config. */
export function planFrameFor(
  level: Level,
  entrance: Point | undefined,
  cfg: Pick<
    TrackingConfig,
    | "entryHeadingDeg"
    | "headingOffsetDeg"
    | "mirror"
    | "distanceScale"
    | "entryAlignToWalls"
    | "entryWallRadiusM"
    | "minWallConfidence"
  >,
  /** Direction d'entrée réglée dans le plan (rad) : prioritaire sur tout le reste. */
  chiefHeading?: number,
): PlanFrame {
  const ext = levelExtent(level);
  const center: Point = [(ext.minX + ext.maxX) / 2, (ext.minY + ext.maxY) / 2];
  const origin = entrance ?? center;
  let inward = entrance ? Math.atan2(center[1] - entrance[1], center[0] - entrance[0]) : 0;
  let entrySource: PlanFrame["entrySource"] = "center";
  if (entrance && chiefHeading !== undefined) {
    inward = chiefHeading;
    entrySource = "chief";
  } else if (cfg.entryHeadingDeg !== null) {
    inward = deg(cfg.entryHeadingDeg);
    entrySource = "config";
  } else if (entrance && cfg.entryAlignToWalls) {
    const axis = dominantWallAxis(level, entrance, cfg.entryWallRadiusM, cfg.minWallConfidence);
    if (axis !== null) {
      inward = snapToAxis(inward, axis);
      entrySource = "walls";
    }
  }
  return {
    entrance: origin,
    // La correction de la config ne s'ajoute pas à une direction choisie par le chef.
    entryAngle: normalizeAngle(inward + (entrySource === "chief" ? 0 : deg(cfg.headingOffsetDeg))),
    mirror: cfg.mirror,
    distanceScale: cfg.distanceScale,
    hasEntrance: Boolean(entrance),
    entrySource,
  };
}

/** Position du pied → position sur le plan (m). */
export function beaconToPlan(p: Point, cal: TeamCalibration, f: PlanFrame): Point {
  const dx = (p[0] - cal.origin[0]) * f.distanceScale;
  const dy = (p[1] - cal.origin[1]) * f.distanceScale * (f.mirror ? -1 : 1);
  const angle = f.entryAngle + deg(cal.rotationDeg);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    f.entrance[0] + c * dx - s * dy + cal.offset[0],
    f.entrance[1] + s * dx + c * dy + cal.offset[1],
  ];
}

/** Cap du pied (rad, repère du pied) → direction sur le plan (rad). */
export function headingToPlan(
  heading: number,
  f: PlanFrame,
  cal: Pick<TeamCalibration, "rotationDeg"> = DEFAULT_CALIBRATION,
): number {
  return normalizeAngle(f.entryAngle + deg(cal.rotationDeg) + (f.mirror ? -heading : heading));
}

/**
 * Recalage : nouveau calage pour que la position actuelle `p` (repère du
 * pied) s'affiche en `target` (repère du plan). Le trajet passé est décalé
 * d'autant ; l'incertitude repart de zéro.
 */
export function recalibrate(
  p: Point,
  target: Point,
  cal: TeamCalibration,
  f: PlanFrame,
  distance: number,
): TeamCalibration {
  const shown = beaconToPlan(p, cal, f);
  return {
    ...cal,
    offset: [cal.offset[0] + target[0] - shown[0], cal.offset[1] + target[1] - shown[1]],
    distanceAtCalibration: distance,
  };
}

/**
 * Nouvelle orientation du binôme sans déplacer son point actuel `p` (repère du
 * pied) : le trajet passé pivote autour de lui, le point affiché ne saute pas.
 * Sert au recalage automatique du cap en cours de route.
 */
export function withRotation(
  p: Point,
  cal: TeamCalibration,
  f: PlanFrame,
  rotationDeg: number,
): TeamCalibration {
  const shown = beaconToPlan(p, cal, f);
  const next = { ...cal, rotationDeg };
  const moved = beaconToPlan(p, next, f);
  return {
    ...next,
    offset: [cal.offset[0] + shown[0] - moved[0], cal.offset[1] + shown[1] - moved[1]],
  };
}

/**
 * « Engager » : la position actuelle du pied devient l'entrée. La correction
 * d'orientation est gardée : elle dépend du pied, pas de l'endroit.
 */
export function engageAt(
  p: Point,
  distance: number,
  rotationDeg = 0,
  originZ = 0,
): TeamCalibration {
  return {
    origin: [p[0], p[1]],
    originZ,
    offset: [0, 0],
    distanceAtCalibration: distance,
    rotationDeg,
  };
}

/** Correction d'orientation pour que le cap `heading` (rad, repère du pied) suive la flèche. */
export function rotationToArrow(heading: number, mirror: boolean): number {
  const d = normalizeAngle(mirror ? heading : -heading);
  return Math.round((d * 180) / Math.PI);
}

/**
 * Le zéro du cap du pied est son orientation à l'allumage, inconnue de la tablette. Les
 * premiers pas après l'engagement sont donc pris comme « le sens de la flèche » : dès que le
 * pied s'est éloigné de `minM`, renvoie le calage orienté ; null tant qu'il est trop près.
 */
export function initHeading(
  p: Point,
  cal: TeamCalibration,
  mirror: boolean,
  minM: number,
): TeamCalibration | null {
  const dx = p[0] - cal.origin[0];
  const dy = p[1] - cal.origin[1];
  if (Math.hypot(dx, dy) < minM) return null;
  return {
    ...cal,
    rotationDeg: rotationToArrow(Math.atan2(dy, dx), mirror),
    awaitingHeading: false,
  };
}

/** Élévation relative (m) depuis l'engagement du binôme, null si non mesurée. */
export function relativeElevation(
  elevation: number | null,
  cal: Pick<TeamCalibration, "originZ">,
): number | null {
  return elevation === null ? null : elevation - (cal.originZ ?? 0);
}

/** Rayon du halo d'incertitude (m) : la dérive croît avec la distance parcourue. */
export function uncertaintyRadius(
  distance: number,
  cal: TeamCalibration,
  cfg: Pick<TrackingConfig, "driftRatio" | "minUncertaintyM" | "distanceScale">,
): number {
  const walked = Math.max(0, distance - cal.distanceAtCalibration) * cfg.distanceScale;
  return Math.max(cfg.minUncertaintyM, walked * cfg.driftRatio);
}
