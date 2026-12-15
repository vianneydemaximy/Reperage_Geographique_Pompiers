/**
 * Étages d'un bâtiment : nom d'un nouvel étage, correspondance des positions entre deux
 * plans et trajets propres à un étage. Fonctions pures.
 *
 * Chaque étage a son propre repère (sa photo, son échelle). On suppose les plans pris dans
 * la même orientation : une position se reporte à la même place relative dans le contour.
 */
import { levelExtent, type Building, type Level, type Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";
import { planFrameFor, type PlanFrame } from "./beaconFrame";
import type { TrailPoint } from "./tracking";

/** Libellé d'un étage selon son rang (0 = rez-de-chaussée). */
export function floorLabel(order: number): string {
  if (order === 0) return "RDC";
  if (order > 0) return `R+${order}`;
  return order === -1 ? "Sous-sol" : `Sous-sol ${-order}`;
}

/** Prochain étage libre au-dessus (`step` = 1) ou en dessous (−1) de ceux du bâtiment. */
export function nextFloor(levels: Level[], step: 1 | -1): { label: string; order: number } {
  const orders = levels.map((l) => l.order);
  const order = orders.length === 0 ? 0 : (step > 0 ? Math.max : Math.min)(...orders) + step;
  return { label: floorLabel(order), order };
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** Rectangle englobant les murs : le contour du bâtiment, quelle que soit la photo. */
function wallBox(level: Level): Box | null {
  const points = level.elements.flatMap((e) => (e.kind === "wall" ? e.points : []));
  if (points.length < 4) return null;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const box = {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
  return box.maxX > box.minX && box.maxY > box.minY ? box : null;
}

/** Même endroit du bâtiment sur le plan d'un autre étage. */
export function mapBetweenLevels([x, y]: Point, from: Level, to: Level): Point {
  const fromWalls = wallBox(from);
  const toWalls = wallBox(to);
  // Les murs des deux étages, sinon les deux images entières : jamais un mélange.
  const [a, b] = fromWalls && toWalls ? [fromWalls, toWalls] : [levelExtent(from), levelExtent(to)];
  const scale = (v: number, min: number, max: number, min2: number, max2: number) =>
    min2 + ((v - min) / (max - min || 1)) * (max2 - min2);
  return [scale(x, a.minX, a.maxX, b.minX, b.maxX), scale(y, a.minY, a.maxY, b.minY, b.maxY)];
}

/**
 * Repère de suivi d'un étage. Sur l'étage de l'entrée, celui calculé d'habitude ; sur les
 * autres, la même direction d'entrée et le même point reporté, pour que les caps restent
 * justes quand un binôme change d'étage.
 */
export function frameForFloor(
  building: Building | null,
  level: Level,
  cfg: Parameters<typeof planFrameFor>[2] & Pick<TrackingConfig, "mirror">,
): PlanFrame {
  const entrance = building?.referenceEntrance;
  const reference = building?.levels.find((l) => l.id === entrance?.levelId);
  if (!entrance || !reference || reference.id === level.id)
    return planFrameFor(level, entrance?.position, cfg, entrance?.heading);
  const frame = planFrameFor(reference, entrance.position, cfg, entrance.heading);
  return { ...frame, entrance: mapBetweenLevels(entrance.position, reference, level) };
}

/** Trajet à dessiner sur un étage : mesuré avant le début du recalage, recalé ensuite. */
export function trailSegments(
  trail: TrailPoint[],
  levelId: string,
  toPlan: (p: Point) => Point,
  match: { levelId: string; trail: { p: Point; at: number; gap: boolean }[] } | null,
  /** Points antérieurs ignorés : déjà figés lors d'un changement d'étage. */
  after = -Infinity,
): Point[][] {
  const segments: Point[][] = [];
  let current: Point[] = [];
  const flush = () => {
    if (current.length > 1) segments.push(current);
    current = [];
  };
  const matched = match?.levelId === levelId ? match.trail : [];
  const matchedSince = matched[0]?.at ?? Infinity;
  for (const point of trail) {
    if (point.at >= matchedSince) break;
    if (point.at <= after) continue;
    if (point.levelId === levelId) current.push(toPlan(point.p));
    else flush();
  }
  for (const point of matched) {
    if (point.gap) flush();
    current.push(point.p);
  }
  flush();
  return segments;
}
