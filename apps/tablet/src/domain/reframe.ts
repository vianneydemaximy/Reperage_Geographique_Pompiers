/**
 * Échelle par défaut et changement de cadrage (pur). Les positions du plan sont en mètres
 * d'une image redressée : quand cette image change, corrections, échelle et entrée doivent
 * suivre, sinon elles tombent à côté.
 */
import {
  mapElementPoints,
  provisionalScale,
  rescaleLevel,
  type Level,
  type Point,
  type SourceImage,
} from "@reperage/plan-schema";
import { applyDoorScaleEstimate, estimateScaleFromDoors } from "./editing";

/**
 * En dessous, l'estimation par les portes est trop instable (plans-ece : 36 à 49 m pour un
 * même plan avec 5 portes ou plus ; 27 à 84 m avec 1 à 3).
 */
export const MIN_DOORS_FOR_SCALE = 5;
/** Profondeur d'une marche (giron) : 28 cm au moins dans un établissement recevant du public. */
const STAIR_TREAD_METERS = 0.28;
export const STAIR_UNCERTAINTY = 0.25;
/** Valeurs de repli : longueur supposée du dessin, ou du panneau entier s'il n'est pas isolé. */
const DEFAULT_DRAWING_METERS = 45;
const DEFAULT_PANEL_METERS = 60;
const DEFAULT_UNCERTAINTY = 0.5;

/** Échelle appliquée d'office tant que personne ne l'a réglée. */
export function withDefaultScale(level: Level): Level {
  if (level.scale.method !== "provisional" || !level.source) return level;
  const pitch = level.source.preprocessing?.stairPitch as number | undefined;
  if (pitch)
    return rescaleLevel(level, {
      metersPerPixel: STAIR_TREAD_METERS / pitch,
      method: "provisional",
      uncertainty: STAIR_UNCERTAINTY,
    });
  const doors = estimateScaleFromDoors(level);
  if (doors && doors.doorCount >= MIN_DOORS_FOR_SCALE) return applyDoorScaleEstimate(level, doors);
  const { rectifiedWidth, rectifiedHeight, preprocessing } = level.source;
  const zone = preprocessing?.drawingZone as number[] | undefined;
  const pixels = zone ? Math.max(zone[2]!, zone[3]!) : Math.max(rectifiedWidth, rectifiedHeight);
  const meters = zone ? DEFAULT_DRAWING_METERS : DEFAULT_PANEL_METERS;
  return rescaleLevel(level, {
    metersPerPixel: meters / pixels,
    method: "provisional",
    uncertainty: DEFAULT_UNCERTAINTY,
  });
}

/** Applique une homographie 3×3 (ligne par ligne). */
function project(h: readonly number[], [x, y]: Point): Point {
  const d = h[6]! * x + h[7]! * y + h[8]!;
  return [(h[0]! * x + h[1]! * y + h[2]!) / d, (h[3]! * x + h[4]! * y + h[5]!) / d];
}

function invert(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m as number[] as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [
    A * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    C * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
  ];
}

export type Reframed = {
  level: Level;
  /** Ancienne position → nouvelle (mètres), ou `null` si c'est une autre photo. */
  move: ((p: Point) => Point) | null;
};

/** Place le niveau dans le repère de sa nouvelle image redressée. */
export function reframeLevel(level: Level, source: SourceImage): Reframed {
  const old = level.source;
  const same = (p: Point): Point => p;
  if (!old) return { level: { ...level, source }, move: same };
  if (old.imageId !== source.imageId) {
    // Autre photo : rien ne permet de replacer les corrections, on repart de zéro.
    return { level: { ...level, source, elements: [], scale: provisionalScale() }, move: null };
  }
  if (!old.homography || !source.homography) return { level: { ...level, source }, move: same };
  const back = invert(old.homography);
  const to = source.homography;
  const px = (p: Point) => project(to, project(back, p));
  // La longueur réelle d'une diagonale est conservée : elle donne la nouvelle échelle.
  const corner: Point = [old.rectifiedWidth, old.rectifiedHeight];
  const [a, b] = [px([0, 0]), px(corner)];
  const ratio = Math.hypot(...corner) / Math.hypot(b[0] - a[0], b[1] - a[1]);
  const mpp = level.scale.metersPerPixel;
  const nextMpp = mpp * ratio;
  const move = ([x, y]: Point): Point => {
    const [u, v] = px([x / mpp, y / mpp]);
    return [u * nextMpp, v * nextMpp];
  };
  return {
    level: {
      ...level,
      source,
      scale: { ...level.scale, metersPerPixel: nextMpp },
      elements: level.elements.map((e) => mapElementPoints(e, move)),
    },
    move,
  };
}
