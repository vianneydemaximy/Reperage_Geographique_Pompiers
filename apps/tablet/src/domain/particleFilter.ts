/**
 * Recalage par filtre particulaire (travail de Paul), l'une des deux méthodes
 * proposées dans l'interface ; l'autre est le glissement le long des murs
 * (mapMatching.ts).
 *
 * Un nuage d'hypothèses (particules) avance du déplacement mesuré, chacune avec
 * son propre biais de cap et de longueur de pas ; celles qui traversent un mur
 * sont éliminées, les autres sont dupliquées. La position affichée est la
 * moyenne des survivantes. Pur et déterministe (graine tirée de l'identifiant).
 * Voir docs/adr/0016-recalage-sur-les-murs.md et 0021.
 */
import type { Level, Point } from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../config/tracking";
import { buildWalkGrid, cellOf, lineOfSight, type WalkGrid } from "./planRoutes";

/** Nombre d'hypothèses par pompier. */
export const PARTICLES = 200;
/** Écart-type initial de la position (m), du biais de cap (rad) et de la longueur de pas. */
const INIT_POS_SD = 0.25;
const INIT_BIAS_SD = (3 * Math.PI) / 180;
const INIT_SCALE_SD = 0.03;
/**
 * Vitesse de dérive du cap (gyroscope) : écart-type initial et variation par mise à jour
 * (rad/s). Le biais de cap de chaque hypothèse avance à sa propre vitesse, comme un gyroscope.
 */
const DEG_PER_MIN = Math.PI / 180 / 60;
const INIT_RATE_SD = 4 * DEG_PER_MIN;
const RATE_WALK_SD = 0.3 * DEG_PER_MIN;
/** Variation aléatoire par mise à jour : biais de cap (rad) et facteur de longueur de pas. */
const BIAS_WALK_SD = (0.3 * Math.PI) / 180;
const SCALE_WALK_SD = 0.002;
/** Bruit de position ajouté à chaque déplacement : fixe + proportionnel (m). */
const MOVE_SD_FIXED = 0.03;
const MOVE_SD_RATIO = 0.05;
/** En dessous de ce déplacement (m), le pompier est considéré immobile : nuage inchangé. */
const STILL_M = 0.02;
/** Écart-type (m) du nuage relancé quand plus aucune hypothèse n'est cohérente avec les murs. */
const RECOVER_SD = 1;
/** Rayon (m) du groupe retenu quand la moyenne tombe dans un mur (nuage scindé en deux). */
const CLUSTER_M = 1;

export type MatchState = {
  levelId: string;
  /** Dernière position brute reçue (m, repère du plan). */
  lastRaw: Point;
  xs: Float64Array;
  ys: Float64Array;
  /** Heure (ms) de la dernière position brute prise en compte. */
  lastT: number;
  /** Biais de cap (rad), sa vitesse de dérive (rad/s) et facteur de longueur de pas. */
  bias: Float64Array;
  rate: Float64Array;
  scale: Float64Array;
  w: Float64Array;
  /** État du générateur pseudo-aléatoire. */
  rng: number;
  /** Position recalée (m) et correction de cap moyenne (rad). */
  estimate: Point;
  headingBias: number;
  /** Mises à jour où toutes les hypothèses traversaient un mur (plan probablement faux ici). */
  collapses: number;
};

// --- Générateur (mulberry32) à état explicite, pour un état sérialisable et rejouable. ---

type Rng = { next: () => number; gauss: () => number; state: () => number };

function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  return { next, gauss, state: () => a };
}

const seedOf = (id: string) => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
};

// --- Grille des murs, calculée une fois par niveau. ---

const grids = new WeakMap<Level, WalkGrid | null>();

/**
 * Grille de recalage : murs avec 10 cm de marge seulement (on ne recale que sur l'évident), assez
 * pour qu'un mur fin ou en biais forme une rangée continue de cases bloquées.
 */
export function matchGrid(level: Level): WalkGrid | null {
  if (!grids.has(level))
    grids.set(
      level,
      buildWalkGrid(level, {
        cell: 0.2,
        clearance: 0.1,
        // Mêmes règles que le recalage par glissement (mapMatching.ts).
        minWallConfidence: TRACKING_CONFIG.minWallConfidence,
        confirmedDoorsOnly: true,
      }),
    );
  return grids.get(level) ?? null;
}

const free = (g: WalkGrid, x: number, y: number) => !g.blocked[cellOf(g, [x, y])];

/** Nuage initial autour de `center`, sur des cases libres, avec un biais de cap de départ. */
function init(
  g: WalkGrid,
  levelId: string,
  raw: Point,
  t: number,
  center: Point,
  bias0: number,
  rng: Rng,
  collapses = 0,
): MatchState {
  const xs = new Float64Array(PARTICLES);
  const ys = new Float64Array(PARTICLES);
  const bias = new Float64Array(PARTICLES);
  const rate = new Float64Array(PARTICLES);
  const scale = new Float64Array(PARTICLES);
  for (let i = 0; i < PARTICLES; i++) {
    let x = center[0];
    let y = center[1];
    for (let k = 0; k < 10; k++) {
      const cx = center[0] + rng.gauss() * INIT_POS_SD;
      const cy = center[1] + rng.gauss() * INIT_POS_SD;
      if (free(g, cx, cy)) {
        [x, y] = [cx, cy];
        break;
      }
    }
    xs[i] = x;
    ys[i] = y;
    bias[i] = bias0 + rng.gauss() * INIT_BIAS_SD;
    rate[i] = rng.gauss() * INIT_RATE_SD;
    scale[i] = 1 + rng.gauss() * INIT_SCALE_SD;
  }
  const w = new Float64Array(PARTICLES).fill(1 / PARTICLES);
  return {
    levelId,
    lastRaw: raw,
    lastT: t,
    xs,
    ys,
    bias,
    rate,
    scale,
    w,
    rng: rng.state(),
    estimate: center,
    headingBias: bias0,
    collapses,
  };
}

/** Rééchantillonnage systématique : les hypothèses lourdes sont dupliquées, les légères partent. */
function resample(s: MatchState, rng: Rng): void {
  const n = PARTICLES;
  const idx = new Int32Array(n);
  let c = s.w[0]!;
  let j = 0;
  const u0 = rng.next() / n;
  for (let i = 0; i < n; i++) {
    const u = u0 + i / n;
    while (u > c && j < n - 1) c += s.w[++j]!;
    idx[i] = j;
  }
  for (const key of ["xs", "ys", "bias", "rate", "scale"] as const) {
    const src = s[key].slice();
    for (let i = 0; i < n; i++) s[key][i] = src[idx[i]!]!;
  }
  s.w.fill(1 / n);
}

/** Poids des hypothèses à moins de CLUSTER_M de l'hypothèse i. */
function neighborhood(s: MatchState, i: number): number {
  let sw = 0;
  for (let j = 0; j < PARTICLES; j++)
    if (Math.hypot(s.xs[j]! - s.xs[i]!, s.ys[j]! - s.ys[i]!) <= CLUSTER_M) sw += s.w[j]!;
  return sw;
}

/**
 * Moyenne pondérée ; si elle tombe dans un mur (nuage scindé de part et d'autre), moyenne du
 * groupe le plus lourd, cherché parmi 20 hypothèses réparties dans le nuage.
 */
function estimate(g: WalkGrid, s: MatchState): { p: Point; bias: number } {
  let x = 0;
  let y = 0;
  let b = 0;
  for (let i = 0; i < PARTICLES; i++) {
    x += s.w[i]! * s.xs[i]!;
    y += s.w[i]! * s.ys[i]!;
    b += s.w[i]! * s.bias[i]!;
  }
  if (free(g, x, y)) return { p: [x, y], bias: b };
  let best = 0;
  let bestW = -1;
  for (let i = 0; i < PARTICLES; i += PARTICLES / 20) {
    const w = neighborhood(s, i);
    if (w > bestW) [best, bestW] = [i, w];
  }
  let cx = 0;
  let cy = 0;
  let sw = 0;
  for (let i = 0; i < PARTICLES; i++) {
    if (Math.hypot(s.xs[i]! - s.xs[best]!, s.ys[i]! - s.ys[best]!) > CLUSTER_M) continue;
    cx += s.w[i]! * s.xs[i]!;
    cy += s.w[i]! * s.ys[i]!;
    sw += s.w[i]!;
  }
  return { p: [cx / sw, cy / sw], bias: b };
}

/**
 * Intègre une position brute (m, repère du plan) reçue sur `level` à l'heure `t` (ms). Renvoie
 * null si le niveau n'a pas de murs (pas de recalage possible : la position brute est affichée).
 */
export function matchStep(
  prev: MatchState | null,
  raw: Point,
  t: number,
  level: Level,
  deviceId: string,
): MatchState | null {
  const g = matchGrid(level);
  if (!g) return null;
  if (!prev || prev.levelId !== level.id) {
    // Premier message, ou changement d'étage : on repart de la position brute, corrigée de
    // l'écart déjà mesuré sur le niveau précédent (même repère métrique).
    const offset: Point = prev
      ? [prev.estimate[0] - prev.lastRaw[0], prev.estimate[1] - prev.lastRaw[1]]
      : [0, 0];
    const rng = makeRng(prev ? prev.rng : seedOf(deviceId));
    return init(
      g,
      level.id,
      raw,
      t,
      [raw[0] + offset[0], raw[1] + offset[1]],
      prev?.headingBias ?? 0,
      rng,
      prev?.collapses ?? 0,
    );
  }

  const dx = raw[0] - prev.lastRaw[0];
  const dy = raw[1] - prev.lastRaw[1];
  const step = Math.hypot(dx, dy);
  // Immobile : rien ne change ; le petit déplacement éventuel compte au prochain pas.
  if (step < STILL_M) return prev;
  const dt = Math.min(10, Math.max(0, (t - prev.lastT) / 1000));

  const rng = makeRng(prev.rng);
  const s: MatchState = {
    ...prev,
    lastRaw: raw,
    lastT: t,
    xs: prev.xs.slice(),
    ys: prev.ys.slice(),
    bias: prev.bias.slice(),
    rate: prev.rate.slice(),
    scale: prev.scale.slice(),
    w: prev.w.slice(),
  };
  const sd = MOVE_SD_FIXED + MOVE_SD_RATIO * step;
  const fromX = prev.xs;
  const fromY = prev.ys;
  let sum = 0;
  for (let i = 0; i < PARTICLES; i++) {
    s.rate[i] = s.rate[i]! + rng.gauss() * RATE_WALK_SD;
    s.bias[i] = s.bias[i]! + s.rate[i]! * dt + rng.gauss() * BIAS_WALK_SD;
    s.scale[i] = s.scale[i]! + rng.gauss() * SCALE_WALK_SD;
    const c = Math.cos(s.bias[i]!);
    const sn = Math.sin(s.bias[i]!);
    const k = s.scale[i]!;
    s.xs[i] = fromX[i]! + k * (dx * c - dy * sn) + rng.gauss() * sd;
    s.ys[i] = fromY[i]! + k * (dx * sn + dy * c) + rng.gauss() * sd;
    if (!lineOfSight(g, [fromX[i]!, fromY[i]!], [s.xs[i]!, s.ys[i]!])) s.w[i] = 0;
    sum += s.w[i]!;
  }

  if (sum === 0) {
    // Toutes les hypothèses traversent un mur : soit le nuage s'est égaré, soit le plan est
    // faux ici (mur fantôme, porte manquée). On élargit la recherche autour de la position
    // attendue (cases libres à ~1 m) ; sans case libre, on suit le déplacement mesuré plutôt
    // que de bloquer le pompier.
    const c = Math.cos(prev.headingBias);
    const sn = Math.sin(prev.headingBias);
    const ex = prev.estimate[0] + dx * c - dy * sn;
    const ey = prev.estimate[1] + dx * sn + dy * c;
    for (let i = 0; i < PARTICLES; i++) {
      let px = ex;
      let py = ey;
      for (let k = 0; k < 10; k++) {
        const cx = ex + rng.gauss() * RECOVER_SD;
        const cy = ey + rng.gauss() * RECOVER_SD;
        if (free(g, cx, cy)) {
          px = cx;
          py = cy;
          break;
        }
      }
      s.xs[i] = px;
      s.ys[i] = py;
    }
    s.w.fill(1 / PARTICLES);
    s.collapses += 1;
  } else {
    let n2 = 0;
    for (let i = 0; i < PARTICLES; i++) {
      s.w[i] = s.w[i]! / sum;
      n2 += s.w[i]! * s.w[i]!;
    }
    if (1 / n2 < PARTICLES / 2) resample(s, rng);
  }
  const e = estimate(g, s);
  s.estimate = e.p;
  s.headingBias = e.bias;
  s.rng = rng.state();
  return s;
}
