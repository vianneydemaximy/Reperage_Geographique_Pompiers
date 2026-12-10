/**
 * Recalage de la position affichée sur les murs du plan (« map matching »).
 *
 * Principe : on fait plus confiance aux mesures qu'au plan (le plan peut être
 * obsolète ou mal analysé, les mesures ont seulement une marge d'erreur).
 *
 * - Le point affiché ne traverse pas un mur, sauf par une porte, une issue ou
 *   une ouverture déjà apprise : s'il le ferait, il glisse le long du mur.
 * - MAIS le plan n'a le droit de déplacer le point que d'autant que la marge
 *   d'erreur des mesures (`budget`, le halo d'incertitude). Si la mesure va
 *   franchement au-delà du mur, la mesure gagne : le point passe et une
 *   ouverture non prévue par le plan est signalée (nouvelle porte, plan faux).
 *
 * Les mesures ne sont jamais modifiées : on garde seulement une `correction`
 * (position affichée − position mesurée) d'un pas à l'autre, qui absorbe la
 * dérive de la navigation à l'estime. Fonctions pures, repère du plan (m).
 */
import type { Level, Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";

export type WallSegment = { a: Point; b: Point };
export type Passage = { position: Point; radius: number };
export type LevelGeometry = { walls: WallSegment[]; passages: Passage[] };

export type MatchTrailPoint = { p: Point; at: number; gap: boolean };

export type MatchState = {
  levelId: string;
  /** Position affichée (m, repère du plan). */
  matched: Point;
  /** Position affichée − position mesurée. Bornée par la marge d'erreur. */
  correction: Point;
  /** Le point glisse actuellement contre un mur. */
  againstWall: boolean;
  trail: MatchTrailPoint[];
};

/** Ouverture non prévue : la mesure a franchi un mur hors de toute porte connue. */
export type DetectedOpening = { position: Point; angle: number };

type GeoCfg = Pick<TrackingConfig, "minWallConfidence" | "doorMarginM">;
type MatchCfg = Pick<TrackingConfig, "wallMarginM" | "learnedOpeningRadiusM" | "maxTrailPoints">;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const len = (a: Point) => Math.hypot(a[0], a[1]);
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];

/** Murs et passages d'un niveau, tels qu'utilisés par le recalage. */
export function levelGeometry(level: Level, cfg: GeoCfg): LevelGeometry {
  const walls: WallSegment[] = [];
  const passages: Passage[] = [];
  for (const el of level.elements) {
    if (el.kind === "wall") {
      if (el.status === "auto" && el.confidence < cfg.minWallConfidence) continue;
      for (let i = 1; i < el.points.length; i++) {
        const a = el.points[i - 1]!;
        const b = el.points[i]!;
        if (len(sub(b, a)) > 1e-6) walls.push({ a, b });
      }
    } else if (el.kind === "door") {
      // Une porte seulement détectée (non confirmée) est trop incertaine pour être franchie.
      if (el.status === "auto") continue;
      passages.push({ position: el.position, radius: el.width / 2 + cfg.doorMarginM });
    } else if (el.kind === "emergencyExit") {
      passages.push({ position: el.position, radius: 0.6 + cfg.doorMarginM });
    }
  }
  return { walls, passages };
}

/**
 * Pourquoi le recalage n'est pas possible sur ce niveau (null = possible).
 */
export function snapUnavailableReason(
  level: Level,
  geo: LevelGeometry,
  cfg: Pick<TrackingConfig, "wallSnapEnabled" | "maxScaleUncertaintyForSnap">,
): string | null {
  if (!cfg.wallSnapEnabled) return "Recalage sur les murs désactivé (config).";
  if (level.scale.uncertainty > cfg.maxScaleUncertaintyForSnap)
    return "Échelle du plan non étalonnée : recalage sur les murs inactif (mode Modifier → 📏 Étalonner).";
  if (geo.walls.length === 0) return "Aucun mur sur ce niveau : recalage inactif.";
  return null;
}

type Hit = { wall: WallSegment; t: number; point: Point };

/** Premier mur coupé par le déplacement p → q, hors passages. */
export function firstCrossing(
  p: Point,
  q: Point,
  walls: WallSegment[],
  passages: Passage[],
): Hit | null {
  const d = sub(q, p);
  if (len(d) < 1e-9) return null;
  let best: Hit | null = null;
  for (const wall of walls) {
    const e = sub(wall.b, wall.a);
    const denom = cross(d, e);
    if (Math.abs(denom) < 1e-12) continue; // parallèles
    const ap = sub(wall.a, p);
    const t = cross(ap, e) / denom; // position sur le déplacement
    const u = cross(ap, d) / denom; // position sur le mur
    if (t <= 1e-9 || t > 1 || u < 0 || u > 1) continue;
    const point: Point = [p[0] + d[0] * t, p[1] + d[1] * t];
    if (passages.some((o) => len(sub(point, o.position)) <= o.radius)) continue;
    if (!best || t < best.t) best = { wall, t, point };
  }
  return best;
}

/** Ramène `target` du côté de `from` par rapport au mur, à `margin` du mur. */
function slideAgainst(wall: WallSegment, from: Point, target: Point, margin: number): Point {
  const e = sub(wall.b, wall.a);
  const L = len(e);
  const n: Point = [-e[1] / L, e[0] / L];
  const side = Math.sign((from[0] - wall.a[0]) * n[0] + (from[1] - wall.a[1]) * n[1]) || 1;
  const dist = ((target[0] - wall.a[0]) * n[0] + (target[1] - wall.a[1]) * n[1]) * side;
  const push = margin - dist; // > 0 : le point est trop près du mur ou derrière
  return [target[0] + n[0] * side * push, target[1] + n[1] * side * push];
}

function startState(levelId: string, raw: Point, now: number): MatchState {
  return {
    levelId,
    matched: raw,
    correction: [0, 0],
    againstWall: false,
    trail: [{ p: raw, at: now, gap: true }],
  };
}

/**
 * Un pas de recalage.
 * @param raw position mesurée convertie dans le repère du plan
 * @param learned ouvertures déjà apprises sur ce niveau (franchissables)
 * @param budget correction maximale autorisée (m) = marge d'erreur des mesures
 */
export function matchStep(
  prev: MatchState | null,
  raw: Point,
  levelId: string,
  geo: LevelGeometry,
  learned: Point[],
  budget: number,
  now: number,
  cfg: MatchCfg,
): { state: MatchState; opening: DetectedOpening | null } {
  if (!prev || prev.levelId !== levelId)
    return { state: startState(levelId, raw, now), opening: null };

  const passages = [
    ...geo.passages,
    ...learned.map((position) => ({ position, radius: cfg.learnedOpeningRadiusM })),
  ];
  const candidate = add(raw, prev.correction);
  const from = prev.matched;
  const firstHit = firstCrossing(from, candidate, geo.walls, passages);

  let matched = candidate;
  let opening: DetectedOpening | null = null;
  let againstWall = false;

  if (firstHit) {
    // Glisser le long du ou des murs (coins : jusqu'à 3 murs successifs).
    let target = candidate;
    let hit: Hit | null = firstHit;
    for (let i = 0; i < 3 && hit; i++) {
      target = slideAgainst(hit.wall, from, target, cfg.wallMarginM);
      hit = firstCrossing(from, target, geo.walls, passages);
    }
    if (hit) target = from; // coincé dans un angle : on ne bouge pas
    if (len(sub(target, raw)) <= budget) {
      matched = target;
      againstWall = true;
    } else {
      // La mesure va au-delà du mur plus que sa marge d'erreur : on la croit.
      const e = sub(firstHit.wall.b, firstHit.wall.a);
      opening = { position: firstHit.point, angle: Math.atan2(e[1], e[0]) };
      matched = candidate;
    }
  }

  const last = prev.trail[prev.trail.length - 1];
  const trail =
    !last || len(sub(last.p, matched)) > 0.05
      ? [...prev.trail, { p: matched, at: now, gap: false }].slice(-cfg.maxTrailPoints)
      : prev.trail;
  return {
    state: {
      levelId,
      matched,
      correction: sub(matched, raw),
      againstWall,
      trail,
    },
    opening,
  };
}

/** Ajoute une ouverture apprise, sauf s'il en existe déjà une tout près. */
export function mergeOpening(list: Point[], p: Point, radius: number): Point[] {
  return list.some((q) => len(sub(p, q)) <= radius) ? list : [...list, p];
}

/** « Réinitialiser le tracé » : le trajet recalé repart de la position affichée. */
export function restartTrail(m: MatchState, now: number): MatchState {
  return { ...m, trail: [{ p: m.matched, at: now, gap: true }] };
}
