/**
 * Reconstruction des murs en pointillés (sans apprentissage).
 *
 * Sur certains plans (ex. plans Sicli de l'ECE, bâtiment E1), les façades sont dessinées en
 * tirets épais. Chaque tiret est une petite composante isolée : sans traitement, le filtre des
 * petites composantes l'efface et la façade disparaît.
 *
 * Un tiret est une tache allongée. Deux tirets sont reliés quand ils sont alignés sur leur
 * propre axe, de taille voisine et séparés d'un intervalle comparable à leur longueur. Une
 * chaîne d'au moins `MIN_CHAIN` tirets est redessinée en trait continu dans le masque.
 * Le texte (lettres de tailles variées, alignées perpendiculairement à leur axe), les
 * hachures et les pictogrammes ne forment pas de telles chaînes.
 *
 * Fonctions pures sur des étiquettes de composantes : testables sans OpenCV.
 */
import type { Point } from "@reperage/plan-schema";

export type Dash = {
  label: number;
  center: Point;
  /** Vecteur unitaire de l'axe principal. */
  axis: Point;
  length: number;
  width: number;
};

export type DashLink = { a: Dash; b: Dash };

/** Allongement minimal (longueur / largeur) d'un tiret. */
const MIN_ELONGATION = 2.2;
/** Écart d'orientation maximal entre deux tirets reliés, et avec la droite qui les joint. */
const MAX_ANGLE_DEG = 12;
/** Distance maximale entre centres, en longueurs de tiret. */
const MAX_GAP = 3.5;
/** Rapport de taille maximal entre deux tirets reliés. */
const MAX_SIZE_RATIO = 2;
/** Nombre minimal de tirets pour qu'une chaîne soit un mur. */
export const MIN_CHAIN = 3;

/**
 * Taches allongées candidates, à partir des moments de chaque composante.
 * `labels` : étiquette par pixel (0 = fond) ; `candidate[l]` : composante à examiner.
 */
export function dashesFromLabels(
  labels: Int32Array,
  width: number,
  n: number,
  candidate: (label: number) => boolean,
  minLength: number,
): Dash[] {
  const s = new Float64Array(n * 6); // count, sx, sy, sxx, syy, sxy
  for (let p = 0; p < labels.length; p++) {
    const l = labels[p]!;
    if (l === 0 || !candidate(l)) continue;
    const x = p % width;
    const y = (p - x) / width;
    const o = l * 6;
    s[o]!++;
    s[o + 1]! += x;
    s[o + 2]! += y;
    s[o + 3]! += x * x;
    s[o + 4]! += y * y;
    s[o + 5]! += x * y;
  }
  const out: Dash[] = [];
  for (let l = 1; l < n; l++) {
    const o = l * 6;
    const c = s[o]!;
    if (c < 4) continue;
    const mx = s[o + 1]! / c;
    const my = s[o + 2]! / c;
    const vxx = s[o + 3]! / c - mx * mx;
    const vyy = s[o + 4]! / c - my * my;
    const vxy = s[o + 5]! / c - mx * my;
    const tr = (vxx + vyy) / 2;
    const disc = Math.sqrt(Math.max(0, ((vxx - vyy) / 2) ** 2 + vxy * vxy));
    const l1 = tr + disc;
    const l2 = Math.max(tr - disc, 1 / 12);
    // Barre uniforme : variance = longueur² / 12.
    const length = Math.sqrt(12 * l1);
    const w = Math.sqrt(12 * l2);
    if (length < minLength || length / w < MIN_ELONGATION) continue;
    const theta = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
    out.push({
      label: l,
      center: [mx, my],
      axis: [Math.cos(theta), Math.sin(theta)],
      length,
      width: w,
    });
  }
  return out;
}

/**
 * Réunit les tirets de deux passes sur la même image. Un tiret vu par les deux passes n'est
 * compté qu'une fois : sinon deux tirets formeraient une chaîne de quatre et passeraient
 * `MIN_CHAIN`. Même tiret = centres plus proches qu'une demi-longueur (deux tirets distincts
 * sont séparés d'au moins une longueur).
 */
export function mergeDashes(first: Dash[], second: Dash[]): Dash[] {
  const extra = second.filter((d) =>
    first.every(
      (f) =>
        Math.hypot(d.center[0] - f.center[0], d.center[1] - f.center[1]) >=
        Math.max(d.length, f.length) / 2,
    ),
  );
  return [...first, ...extra];
}

/** Liens entre tirets alignés ; seules les chaînes d'au moins `MIN_CHAIN` tirets sont gardées. */
export function linkDashes(dashes: Dash[]): DashLink[] {
  const cos = Math.cos((MAX_ANGLE_DEG * Math.PI) / 180);
  const maxLen = dashes.reduce((m, d) => Math.max(m, d.length), 0);
  const cell = Math.max(1, MAX_GAP * maxLen);
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  dashes.forEach((d, i) => {
    const k = key(d.center[0], d.center[1]);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });

  const parent = dashes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const links: [number, number][] = [];
  dashes.forEach((a, i) => {
    const cx = Math.floor(a.center[0] / cell);
    const cy = Math.floor(a.center[1] / cell);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const j of grid.get(`${gx},${gy}`) ?? []) {
          if (j <= i) continue;
          const b = dashes[j]!;
          if (!aligned(a, b, cos)) continue;
          links.push([i, j]);
          parent[find(i)] = find(j);
        }
      }
    }
  });

  const size = new Map<number, number>();
  dashes.forEach((_, i) => size.set(find(i), (size.get(find(i)) ?? 0) + 1));
  return links
    .filter(([i]) => size.get(find(i))! >= MIN_CHAIN)
    .map(([i, j]) => ({ a: dashes[i]!, b: dashes[j]! }));
}

function aligned(a: Dash, b: Dash, cos: number): boolean {
  if (Math.max(a.length, b.length) / Math.min(a.length, b.length) > MAX_SIZE_RATIO) return false;
  if (Math.max(a.width, b.width) / Math.min(a.width, b.width) > MAX_SIZE_RATIO) return false;
  if (Math.abs(a.axis[0] * b.axis[0] + a.axis[1] * b.axis[1]) < cos) return false;
  const dx = b.center[0] - a.center[0];
  const dy = b.center[1] - a.center[1];
  const d = Math.hypot(dx, dy);
  const len = (a.length + b.length) / 2;
  // Tirets disjoints (pas deux morceaux d'une même lettre) et pas trop éloignés.
  if (d < 0.8 * len || d > MAX_GAP * len) return false;
  // Sur le même axe : décalage latéral au plus d'une largeur de tiret, vu de chaque tiret.
  const off = Math.max(2, (a.width + b.width) / 2);
  return (
    Math.abs(dx * a.axis[1] - dy * a.axis[0]) <= off &&
    Math.abs(dx * b.axis[1] - dy * b.axis[0]) <= off
  );
}

/** Trace les liens dans le masque (255 = trait), épaisseur = largeur des tirets. En place. */
export function drawLinks(
  mask: Uint8Array,
  width: number,
  height: number,
  links: DashLink[],
): void {
  for (const { a, b } of links) {
    const r = Math.max(0.5, Math.min(a.width, b.width) / 2);
    const [x0, y0] = a.center;
    const [x1, y1] = b.center;
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    const ri = Math.ceil(r);
    for (let s = 0; s <= steps; s++) {
      const x = x0 + ((x1 - x0) * s) / Math.max(1, steps);
      const y = y0 + ((y1 - y0) * s) / Math.max(1, steps);
      for (let dy = -ri; dy <= ri; dy++) {
        for (let dx = -ri; dx <= ri; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const px = Math.round(x + dx);
          const py = Math.round(y + dy);
          if (px >= 0 && py >= 0 && px < width && py < height) mask[py * width + px] = 255;
        }
      }
    }
  }
}
