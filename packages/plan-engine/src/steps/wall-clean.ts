/**
 * Nettoyage des murs candidats (sans apprentissage).
 *
 * L'ouverture morphologique de `walls.ts` garde tout trait long et droit : murs, mais aussi
 * texte barré, hachures d'escalier, cabines de sanitaires, tables. Trois critères les écartent :
 *
 * 1. **Isolement** : un mur a du blanc des deux côtés (la pièce). Un trait qui traverse du
 *    texte ou une zone hachurée a des pixels sombres des DEUX côtés. Mesuré sur le masque
 *    binaire, dans deux bandes parallèles au trait. Ne s'applique pas aux longs murs droits.
 * 2. **Peigne** : au moins trois traits parallèles, courts, de longueur voisine, côte à côte
 *    et régulièrement espacés = marches, cabines, rangée de tables. Un mur est rarement répété
 *    ainsi à l'identique.
 * 3. **Trait fin et court** : nettement plus fin que l'épaisseur dominante des murs du plan
 *    et court. Les cloisons fines mais longues sont gardées (sur les plans d'évacuation, les
 *    cloisons intérieures sont souvent plus fines que les murs de façade). Un trait fin et
 *    court accroché à un mur gardé est une cloison : il est rendu (le mobilier flotte).
 *
 * Fonctions pures (masque binaire en Uint8Array), testables sans OpenCV.
 */
import type { Point } from "@reperage/plan-schema";

export type WallSegment = {
  a: Point;
  b: Point;
  thickness: number;
  confidence: number;
  /** Largeur occupée en travers (trait incliné), px ; à défaut, l'épaisseur. */
  span?: number;
};
export type BinaryMask = { width: number; height: number; data: Uint8Array };
export type RejectReason = "notIsolated" | "comb" | "thinShort";

export type WallCleanOptions = {
  /** Longueur de référence L (px), celle de la détection des murs. */
  minLength: number;
  /** Densité sombre au-delà de laquelle un côté est « encombré » (0–1). */
  maxFlankDensity?: number;
  /** Un trait plus fin que cette fraction de l'épaisseur dominante est « fin ». */
  thinRatio?: number;
  /** Un trait fin plus court que `thinMaxLength × L` est écarté. */
  thinMaxLength?: number;
};

export const DEFAULT_MAX_FLANK_DENSITY = 0.22;
/** Longueur (en L) au-delà de laquelle un mur droit n'est jamais jugé sur l'encombrement. */
const LONG_WALL = 6;

const len = (s: WallSegment) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
const axial = (s: WallSegment) =>
  Math.abs(s.a[0] - s.b[0]) < 1e-6 || Math.abs(s.a[1] - s.b[1]) < 1e-6;

/**
 * Trait de rappel du « Vous êtes ici » : un trait plus fin que les murs qui aboutit au
 * repère. Renvoie les indices à écarter.
 */
export function leaderLines(segs: WallSegment[], marker: Point, radius: number): Set<number> {
  const dom = dominantThickness(segs);
  const out = new Set<number>();
  segs.forEach((s, i) => {
    const d = Math.min(
      Math.hypot(s.a[0] - marker[0], s.a[1] - marker[1]),
      Math.hypot(s.b[0] - marker[0], s.b[1] - marker[1]),
    );
    if (d <= radius && s.thickness < dom) out.add(i);
  });
  return out;
}

/**
 * Encombrement des deux côtés d'un segment : densité de pixels sombres dans deux bandes
 * parallèles, extrémités (jonctions) exclues.
 * - La bande commence après le corps du mur lui-même : son épaisseur réelle est mesurée de
 *   chaque côté (premier quartile de la largeur sombre contiguë, robuste aux trous du texte),
 *   ce qui compte pour les photos floues et les obliques dont l'épaisseur est conventionnelle.
 * - Si `ignoreParallel`, une rangée presque entièrement sombre est une ligne PARALLÈLE
 *   continue (mur doublé, contour voisin) : elle ne compte pas. Restent les traits qui
 *   croisent la bande : lettres, hachures, marches.
 * Renvoie [côté 1, côté 2].
 */
export function flankDensity(
  mask: BinaryMask,
  s: WallSegment,
  band: number,
  ignoreParallel = true,
): [number, number] {
  const L = len(s);
  if (L < 1) return [0, 0];
  const ux = (s.b[0] - s.a[0]) / L;
  const uy = (s.b[1] - s.a[1]) / L;
  const nx = -uy;
  const ny = ux;
  const half = Math.max(s.thickness, s.span ?? 0) / 2;
  const margin = Math.min(L / 4, s.thickness + 3);
  const dark = (t: number, sign: number, d: number): boolean | null => {
    const x = Math.round(s.a[0] + ux * t + sign * nx * d);
    const y = Math.round(s.a[1] + uy * t + sign * ny * d);
    if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return null;
    return mask.data[y * mask.width + x]! > 0;
  };
  const result: [number, number] = [0, 0];
  for (let side = 0; side < 2; side++) {
    const sign = side === 0 ? 1 : -1;
    // Largeur sombre contiguë au-delà de l'axe, par position (plafonnée à une bande).
    const runs: number[] = [];
    for (let t = margin; t <= L - margin; t += 1) {
      let r = 0;
      while (r < band && dark(t, sign, half + 1 + r)) r++;
      runs.push(r);
    }
    runs.sort((p, q) => p - q);
    const body = runs.length ? runs[Math.floor(runs.length / 4)]! : 0;
    let darkCount = 0;
    let total = 0;
    for (let d = half + 1 + body; d <= half + 1 + body + band; d += 1) {
      let rowDark = 0;
      let rowTotal = 0;
      for (let t = margin; t <= L - margin; t += 1) {
        const v = dark(t, sign, d);
        if (v === null) continue;
        rowTotal++;
        if (v) rowDark++;
      }
      total += rowTotal;
      const parallel = rowTotal > 0 && rowDark / rowTotal > PARALLEL_ROW;
      if (!ignoreParallel || !parallel) darkCount += rowDark;
    }
    result[side] = total ? darkCount / total : 0;
  }
  return result;
}

/** Rangée de bande sombre sur plus de cette fraction = ligne parallèle, ignorée. */
const PARALLEL_ROW = 0.85;

/** Épaisseur dominante (médiane pondérée par la longueur) des segments. */
export function dominantThickness(segs: WallSegment[]): number {
  const items = segs.map((s) => ({ t: s.thickness, w: len(s) })).sort((p, q) => p.t - q.t);
  const total = items.reduce((acc, i) => acc + i.w, 0);
  let acc = 0;
  for (const i of items) {
    acc += i.w;
    if (acc >= total / 2) return i.t;
  }
  return items.at(-1)?.t ?? 0;
}

/**
 * Écart maximal entre deux dents d'un peigne, en L. Marches, hachures et cabines sont
 * serrées (≤ 0,9 L) ; des cloisons de bureaux identiques sont espacées d'une largeur de pièce
 * (≥ 1 L sur les plans E1). À 1,6 L, les rangées de bureaux étaient écartées comme un escalier.
 */
const COMB_GAP = 1.0;
/**
 * Écart maximal entre dents, rapporté à leur longueur. Marches, hachures et cabines sont
 * serrées par rapport à leur longueur (≤ 0,6) ; des bureaux sont à peu près aussi larges que
 * profonds (≥ 0,75). Indépendant de l'échelle : sur une affiche où le plan est petit, des
 * bureaux tombent sous 1 L d'écart (aile sud des plans E1).
 */
const COMB_RATIO = 0.7;

/**
 * Indices des segments qui forment un « peigne » : ≥ 3 traits axiaux parallèles, courts
 * (< 4 L), de longueur voisine (±35 %), qui se recouvrent, serrés (écart < 1 L et < 0,7 fois
 * leur longueur) et régulièrement espacés (écarts à ±40 % de leur médiane).
 */
export function findCombs(segs: WallSegment[], L: number): Set<number> {
  const out = new Set<number>();
  for (const horizontal of [true, false]) {
    const items = segs
      .map((s, i) => {
        const dx = Math.abs(s.b[0] - s.a[0]);
        const dy = Math.abs(s.b[1] - s.a[1]);
        const isH = dy < 1e-6 && dx > 0;
        const isV = dx < 1e-6 && dy > 0;
        if (horizontal ? !isH : !isV) return null;
        const fixed = horizontal ? s.a[1] : s.a[0];
        const lo = Math.min(horizontal ? s.a[0] : s.a[1], horizontal ? s.b[0] : s.b[1]);
        const hi = Math.max(horizontal ? s.a[0] : s.a[1], horizontal ? s.b[0] : s.b[1]);
        return { i, fixed, lo, hi, l: hi - lo };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null && x.l < 4 * L)
      .sort((p, q) => p.fixed - q.fixed);
    for (let start = 0; start < items.length; start++) {
      const seed = items[start]!;
      const chain = [seed];
      for (const it of items.slice(start + 1)) {
        const last = chain.at(-1)!;
        if (it.fixed - last.fixed > COMB_GAP * L) break;
        if (it.fixed - last.fixed < 2) continue;
        const similar = Math.abs(it.l - seed.l) <= 0.35 * Math.max(it.l, seed.l);
        const overlap = Math.min(it.hi, seed.hi) - Math.max(it.lo, seed.lo);
        if (similar && overlap > 0.6 * Math.min(it.l, seed.l)) chain.push(it);
      }
      if (chain.length < 3) continue;
      const gaps = chain.slice(1).map((c, k) => c.fixed - chain[k]!.fixed);
      const med = [...gaps].sort((p, q) => p - q)[Math.floor(gaps.length / 2)]!;
      const teeth = chain.map((c) => c.l).sort((p, q) => p - q);
      if (med > COMB_RATIO * teeth[Math.floor(teeth.length / 2)]!) continue;
      if (gaps.every((g) => Math.abs(g - med) <= 0.4 * med)) chain.forEach((c) => out.add(c.i));
    }
  }
  return out;
}

/** Écarte les murs candidats qui n'en sont pas. Renvoie aussi les rejets (diagnostic). */
export function cleanWalls(
  segs: WallSegment[],
  mask: BinaryMask,
  opts: WallCleanOptions,
): { kept: WallSegment[]; rejected: { seg: WallSegment; reason: RejectReason }[] } {
  const L = opts.minLength;
  const maxDensity = opts.maxFlankDensity ?? DEFAULT_MAX_FLANK_DENSITY;
  const thinRatio = opts.thinRatio ?? 0.6;
  const thinMaxLength = opts.thinMaxLength ?? 5;
  const dom = dominantThickness(segs);
  // Bande étroite : assez pour couvrir la moitié d'une lettre barrée en son milieu, pas
  // assez pour atteindre un mur parallèle voisin (double trait, cloison doublée).
  const band = Math.max(3, Math.round(dom));
  const combs = findCombs(segs, L);
  const kept: WallSegment[] = [];
  const rejected: { seg: WallSegment; reason: RejectReason }[] = [];
  segs.forEach((s, i) => {
    let reason: RejectReason | null = null;
    if (combs.has(i)) reason = "comb";
    // Les obliques (Hough) ont une épaisseur conventionnelle : seul l'isolement les juge.
    else if (axial(s) && s.thickness < thinRatio * dom && len(s) < thinMaxLength * L)
      reason = "thinShort";
    // Un long mur droit (≥ 6 L) n'est pas du texte barré : on le garde même encombré
    // (escalier d'un côté, légende de l'autre, photo floue).
    else if (!(axial(s) && len(s) >= LONG_WALL * L)) {
      // Obliques : pas de murs doublés à épargner, mais des hachures parallèles à repérer.
      const [d1, d2] = flankDensity(mask, s, band, axial(s));
      if (Math.min(d1, d2) > maxDensity) reason = "notIsolated";
    }
    if (reason) rejected.push({ seg: s, reason });
    else kept.push(s);
  });
  rescueAnchored(kept, rejected, mask, { L, dom, band, maxDensity });
  return { kept, rejected };
}

/**
 * Cloisons fines : un trait fin et court dont une extrémité touche un mur gardé est une
 * cloison (accrochée à la structure), pas du mobilier (qui flotte dans la pièce). On le rend,
 * de proche en proche, s'il est bien isolé (pas du texte barré). En place.
 */
/** Longueur (en L) à partir de laquelle une cloison accrochée est rendue sans test d'isolement. */
const RESCUE_LONG = 1.5;

function rescueAnchored(
  kept: WallSegment[],
  rejected: { seg: WallSegment; reason: RejectReason }[],
  mask: BinaryMask,
  p: { L: number; dom: number; band: number; maxDensity: number },
): void {
  const tol = Math.max(4, 2 * p.dom, p.L * 0.35);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = rejected.length - 1; i >= 0; i--) {
      const { seg, reason } = rejected[i]!;
      if (reason !== "thinShort") continue;
      const anchored = kept.some(
        (k) => pointSegDistance(seg.a, k) <= tol || pointSegDistance(seg.b, k) <= tol,
      );
      if (!anchored) continue;
      // Assez long, c'est une cloison même si le flou de la photo épaissit ses bords ; plus
      // court, on vérifie qu'il est isolé (pas du texte barré collé à un mur).
      if (len(seg) < RESCUE_LONG * p.L) {
        const [d1, d2] = flankDensity(mask, seg, p.band, true);
        if (Math.min(d1, d2) > p.maxDensity) continue;
      }
      kept.push(seg);
      rejected.splice(i, 1);
      changed = true;
    }
  }
}

function pointSegDistance(q: Point, s: WallSegment): number {
  const dx = s.b[0] - s.a[0];
  const dy = s.b[1] - s.a[1];
  const l2 = dx * dx + dy * dy;
  const t =
    l2 === 0 ? 0 : Math.max(0, Math.min(1, ((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2));
  return Math.hypot(q[0] - s.a[0] - t * dx, q[1] - s.a[1] - t * dy);
}
