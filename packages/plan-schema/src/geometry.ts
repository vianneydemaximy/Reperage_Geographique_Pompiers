/** Utilitaires géométriques purs sur les éléments du plan (aucune dépendance). */
import type { Building, Level, Matrix3, PlanElement, Point } from "./types";

export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

/** Applique `fn` à chaque point d'un élément et renvoie une copie. */
export function mapElementPoints(el: PlanElement, fn: (p: Point) => Point): PlanElement {
  const mapAll = (pts: Point[]) => pts.map(fn);
  switch (el.kind) {
    case "wall":
      return { ...el, points: mapAll(el.points) };
    case "room":
    case "stair":
    case "elevator":
      return { ...el, polygon: mapAll(el.polygon) };
    case "evacuationRoute":
      return {
        ...el,
        ...(el.polygon ? { polygon: mapAll(el.polygon) } : {}),
        ...(el.path ? { path: mapAll(el.path) } : {}),
      };
    case "door":
    case "emergencyExit":
    case "equipment":
    case "label":
    case "youAreHere":
      return { ...el, position: fn(el.position) };
  }
}

/** Points caractéristiques d'un élément (pour boîtes englobantes, sélection…). */
export function elementPoints(el: PlanElement): Point[] {
  switch (el.kind) {
    case "wall":
      return el.points;
    case "room":
    case "stair":
    case "elevator":
      return el.polygon;
    case "evacuationRoute":
      return [...(el.polygon ?? []), ...(el.path ?? [])];
    default:
      return [el.position];
  }
}

/** Multiplie toutes les longueurs d'un élément par `factor` (changement d'échelle). */
export function scaleElement(el: PlanElement, factor: number): PlanElement {
  const scaled = mapElementPoints(el, ([x, y]) => [x * factor, y * factor]);
  switch (scaled.kind) {
    case "wall":
      return { ...scaled, thickness: scaled.thickness * factor };
    case "door":
      return { ...scaled, width: scaled.width * factor };
    case "label":
      return scaled.height ? { ...scaled, height: scaled.height * factor } : scaled;
    default:
      return scaled;
  }
}

/**
 * Change l'échelle d'un niveau : toutes les géométries sont recalculées pour
 * que `newMetersPerPixel` s'applique. Les pixels de l'image redressée ne bougent pas.
 */
export function rescaleLevel(level: Level, newScale: Level["scale"]): Level {
  const factor = newScale.metersPerPixel / level.scale.metersPerPixel;
  return {
    ...level,
    scale: newScale,
    elements: level.elements.map((e) => scaleElement(e, factor)),
  };
}

export function bboxOfPoints(points: Point[]): BBox | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/** Étendue d'un niveau en mètres : l'image redressée si présente, sinon les éléments. */
export function levelExtent(level: Level): BBox {
  if (level.source) {
    return {
      minX: 0,
      minY: 0,
      maxX: level.source.rectifiedWidth * level.scale.metersPerPixel,
      maxY: level.source.rectifiedHeight * level.scale.metersPerPixel,
    };
  }
  return (
    bboxOfPoints(level.elements.flatMap(elementPoints)) ?? { minX: 0, minY: 0, maxX: 10, maxY: 10 }
  );
}

export function centroid(points: Point[]): Point {
  if (points.length === 0) return [0, 0];
  // Centroïde de polygone (formule de l'aire) avec repli sur la moyenne.
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[(i + 1) % points.length]!;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-12) {
    const sx = points.reduce((s, p) => s + p[0], 0);
    const sy = points.reduce((s, p) => s + p[1], 0);
    return [sx / points.length, sy / points.length];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Point d'ancrage d'un élément (centre). */
export function elementAnchor(el: PlanElement): Point {
  switch (el.kind) {
    case "wall": {
      const b = bboxOfPoints(el.points)!;
      return [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    }
    case "room":
    case "stair":
    case "elevator":
      return centroid(el.polygon);
    case "evacuationRoute":
      return centroid(el.polygon ?? el.path ?? []);
    default:
      return el.position;
  }
}

export function polygonArea(points: Point[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[(i + 1) % points.length]!;
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
}

/** Test point-dans-polygone (ray casting). */
export function pointInPolygon([px, py]: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Distance d'un point à un segment. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return distance(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Distance d'un point à un élément (0 si à l'intérieur d'un polygone). */
export function distanceToElement(p: Point, el: PlanElement): number {
  switch (el.kind) {
    case "wall": {
      let d = Infinity;
      for (let i = 0; i + 1 < el.points.length; i++) {
        d = Math.min(d, distanceToSegment(p, el.points[i]!, el.points[i + 1]!));
      }
      return Math.max(0, d - el.thickness / 2);
    }
    case "room":
    case "stair":
    case "elevator":
      return pointInPolygon(p, el.polygon) ? 0 : minDistanceToRing(p, el.polygon);
    case "evacuationRoute": {
      if (el.polygon) return pointInPolygon(p, el.polygon) ? 0 : minDistanceToRing(p, el.polygon);
      if (el.path) {
        let d = Infinity;
        for (let i = 0; i + 1 < el.path.length; i++) {
          d = Math.min(d, distanceToSegment(p, el.path[i]!, el.path[i + 1]!));
        }
        return d;
      }
      return Infinity;
    }
    default:
      return distance(p, el.position);
  }
}

function minDistanceToRing(p: Point, ring: Point[]): number {
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    d = Math.min(d, distanceToSegment(p, ring[i]!, ring[(i + 1) % ring.length]!));
  }
  return d;
}

/** Applique une homographie 3×3 (row-major) à un point. */
export function applyHomography(h: Matrix3 | number[], [x, y]: Point): Point {
  const w = h[6]! * x + h[7]! * y + h[8]!;
  return [(h[0]! * x + h[1]! * y + h[2]!) / w, (h[3]! * x + h[4]! * y + h[5]!) / w];
}

/** Inverse d'une matrice 3×3 (row-major). Lève une erreur si singulière. */
export function invertMatrix3(m: Matrix3 | number[]): Matrix3 {
  const [a, b, c, d, e, f, g, h, i] = m as Matrix3;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Matrice singulière");
  const inv = [
    A,
    -(b * i - c * h),
    b * f - c * e,
    B,
    a * i - c * g,
    -(a * f - c * d),
    C,
    -(a * h - b * g),
    a * e - b * d,
  ];
  return inv.map((v) => v / det) as Matrix3;
}

/**
 * Angle de rotation (radians) à appliquer à la vue pour que l'entrée de
 * référence apparaisse en bas de l'écran, vue depuis le centre du niveau.
 */
export function rotationForEntrance(level: Level, entrance: Point): number {
  const ext = levelExtent(level);
  const cx = (ext.minX + ext.maxX) / 2;
  const cy = (ext.minY + ext.maxY) / 2;
  const current = Math.atan2(entrance[1] - cy, entrance[0] - cx);
  // En repère écran (y vers le bas), « bas » correspond à +π/2.
  return normalizeAngle(Math.PI / 2 - current);
}

/**
 * Rotation de vue (radians) qui fait pointer la direction d'entrée `heading`
 * (repère du plan) vers le HAUT de l'écran : le pompier « monte » dans le plan,
 * l'entrée est en bas.
 */
export function rotationForHeading(heading: number): number {
  return normalizeAngle(-Math.PI / 2 - heading);
}

/** Rotation de référence d'un niveau : par la direction d'entrée si connue, sinon par sa position. */
export function entranceViewRotation(
  level: Level,
  entrance: { position: Point; heading?: number | undefined },
): number {
  return entrance.heading !== undefined
    ? rotationForHeading(entrance.heading)
    : rotationForEntrance(level, entrance.position);
}

/**
 * Direction d'entrée par défaut (radians, repère du plan) pour une entrée
 * placée en `p` : vers l'intérieur du niveau (centre de son étendue). Pour une
 * porte, perpendiculaire à la baie, du côté du centre ; sinon arrondie au
 * quart de tour le plus proche (les murs d'un plan redressé sont droits).
 * L'utilisateur l'ajuste ensuite.
 */
export function defaultEntranceHeading(level: Level, p: Point, el?: PlanElement): number {
  const ext = levelExtent(level);
  const toCenter = Math.atan2((ext.minY + ext.maxY) / 2 - p[1], (ext.minX + ext.maxX) / 2 - p[0]);
  const candidates =
    el?.kind === "door"
      ? [el.angle + Math.PI / 2, el.angle - Math.PI / 2]
      : [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const gap = (a: number) => Math.abs(normalizeAngle(a - toCenter));
  return normalizeAngle(candidates.reduce((best, a) => (gap(a) < gap(best) ? a : best)));
}

export function normalizeAngle(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}

/** Trouve le niveau d'un bâtiment par id. */
export function findLevel(b: Building, levelId: string): Level | undefined {
  return b.levels.find((l) => l.id === levelId);
}

/** Niveaux triés du plus haut au plus bas (affichage d'un sélecteur d'étage). */
export function levelsTopDown(b: Building): Level[] {
  return [...b.levels].sort((x, y) => y.order - x.order);
}

/**
 * Recale la position de l'entrée de référence sur la porte ou l'issue
 * désignée si celle-ci a été déplacée, et oublie un élément supprimé
 * (la position et la direction sont conservées). Renvoie `b` si rien ne change.
 */
export function syncReferenceEntrance(b: Building): Building {
  const e = b.referenceEntrance;
  if (!e?.elementId) return b;
  const el = findLevel(b, e.levelId)?.elements.find((x) => x.id === e.elementId);
  if (!el) {
    const { elementId: _gone, ...rest } = e;
    return { ...b, referenceEntrance: rest };
  }
  const [x, y] = elementAnchor(el);
  if (x === e.position[0] && y === e.position[1]) return b;
  return { ...b, referenceEntrance: { ...e, position: [x, y] } };
}
