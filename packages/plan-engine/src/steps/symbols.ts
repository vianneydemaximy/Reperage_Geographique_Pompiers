/**
 * Regroupement des pictogrammes non reconnus par ressemblance visuelle.
 *
 * Sur un même plan, tous les pictogrammes d'un type sont imprimés à l'identique (même
 * fabricant, même taille, même flou de photo). Comparer les pictogrammes entre eux est donc
 * bien plus fiable que les comparer à une bibliothèque externe : on ne demande à
 * l'utilisateur qu'une réponse par groupe (« ces 7 symboles sont des portes coupe-feu »).
 *
 * Fonctions pures sur l'image redressée (RGBA), sans OpenCV : testables et utilisables
 * dans l'application comme dans les scripts de mesure.
 */
import type { Point } from "@reperage/plan-schema";
import type { RasterImage } from "../types";

export type Box = { x: number; y: number; w: number; h: number };

/** Taille (côté) des vignettes comparées, en pixels. */
export const PATCH = 20;
/** Ressemblance minimale (corrélation normalisée, −1…1) pour mettre deux symboles ensemble. */
export const SAME_SYMBOL = 0.62;
/** Ressemblance moyenne minimale pour fusionner deux groupes déjà formés. */
export const SAME_GROUP = 0.5;

const colored = (d: Uint8ClampedArray, i: number): boolean => {
  const r = d[i]!;
  const g = d[i + 1]!;
  const b = d[i + 2]!;
  return Math.max(r, g, b) - Math.min(r, g, b) > 55;
};

/**
 * Cadre du pictogramme coloré autour de (cx, cy) : croissance de région sur les pixels
 * saturés, limitée à `maxR` pixels du centre. Sans pixel coloré proche, carré de `maxR`.
 */
export function symbolBox(img: RasterImage, center: Point, maxR: number): Box {
  const { width: W, height: H, data } = img;
  const cx = Math.round(center[0]);
  const cy = Math.round(center[1]);
  const fallback = { x: cx - maxR / 2, y: cy - maxR / 2, w: maxR, h: maxR };
  // Point de départ : pixel coloré le plus proche du centre (rayon 3).
  let seed = -1;
  for (let r = 0; r <= 3 && seed < 0; r++)
    for (let dy = -r; dy <= r && seed < 0; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        if (colored(data, (y * W + x) * 4)) {
          seed = y * W + x;
          break;
        }
      }
  if (seed < 0) return fallback;

  let minX = cx;
  let maxX = cx;
  let minY = cy;
  let maxY = cy;
  const seen = new Set<number>([seed]);
  const stack = [seed];
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % W;
    const y = (p - x) / W;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (Math.abs(nx - cx) > maxR || Math.abs(ny - cy) > maxR) continue;
      const q = ny * W + nx;
      if (seen.has(q) || !colored(data, q * 4)) continue;
      seen.add(q);
      stack.push(q);
    }
  }
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (w < 3 || h < 3) return fallback;
  // Carré englobant (les pictogrammes ISO 7010 sont carrés), légère marge.
  const side = Math.max(w, h) * 1.1;
  return {
    x: (minX + maxX + 1) / 2 - side / 2,
    y: (minY + maxY + 1) / 2 - side / 2,
    w: side,
    h: side,
  };
}

/**
 * Vignette normalisée (luminance, moyenne nulle, norme 1) de `size + 2` de côté : la marge
 * d'un pixel permet de tolérer un léger décalage lors de la comparaison.
 */
export function symbolPatch(img: RasterImage, box: Box, size = PATCH): Float32Array {
  const n = size + 2;
  const out = new Float32Array(n * n);
  const { width: W, height: H, data } = img;
  const step = box.w / size;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      // Échantillonnage bilinéaire au centre de chaque case.
      const sx = Math.min(W - 1.001, Math.max(0, box.x + (i - 1 + 0.5) * step));
      const sy = Math.min(H - 1.001, Math.max(0, box.y + (j - 1 + 0.5) * (box.h / size)));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      let v = 0;
      for (const [ox, oy, wgt] of [
        [0, 0, (1 - fx) * (1 - fy)],
        [1, 0, fx * (1 - fy)],
        [0, 1, (1 - fx) * fy],
        [1, 1, fx * fy],
      ] as const) {
        const k = ((y0 + oy) * W + (x0 + ox)) * 4;
        v += wgt * (0.299 * data[k]! + 0.587 * data[k + 1]! + 0.114 * data[k + 2]!);
      }
      out[j * n + i] = v;
    }
  return out;
}

/** Corrélation normalisée de deux fenêtres `size × size` prises à des décalages donnés. */
function ncc(a: Float32Array, b: Float32Array, size: number, dx: number, dy: number): number {
  const n = size + 2;
  let sa = 0;
  let sb = 0;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      sa += a[(j + 1) * n + i + 1]!;
      sb += b[(j + 1 + dy) * n + i + 1 + dx]!;
    }
  const ma = sa / (size * size);
  const mb = sb / (size * size);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const va = a[(j + 1) * n + i + 1]! - ma;
      const vb = b[(j + 1 + dy) * n + i + 1 + dx]! - mb;
      num += va * vb;
      da += va * va;
      db += vb * vb;
    }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

/**
 * Les 8 symétries du carré (rotations d'un quart de tour, miroirs) d'une vignette : un même
 * pictogramme est imprimé tourné ou retourné selon le sens de la porte ou du plan.
 */
export function dihedral(p: Float32Array, size = PATCH): Float32Array[] {
  const n = size + 2;
  const map = (f: (i: number, j: number) => [number, number]) => {
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const [si, sj] = f(i, j);
        out[j * n + i] = p[sj * n + si]!;
      }
    return out;
  };
  const m = n - 1;
  return [
    p,
    map((i, j) => [j, m - i]),
    map((i, j) => [m - i, m - j]),
    map((i, j) => [m - j, i]),
    map((i, j) => [m - i, j]),
    map((i, j) => [i, m - j]),
    map((i, j) => [j, i]),
    map((i, j) => [m - j, m - i]),
  ];
}

/**
 * Ressemblance de deux vignettes : meilleure corrélation sur un décalage de ±1 pixel et,
 * si `bVariants` est fourni (voir `dihedral`), sur les rotations et miroirs de b.
 */
export function patchSimilarity(
  a: Float32Array,
  b: Float32Array | Float32Array[],
  size = PATCH,
): number {
  let best = -1;
  for (const v of Array.isArray(b) ? b : [b])
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) best = Math.max(best, ncc(a, v, size, dx, dy));
  return best;
}

/** Au-dessus, le dessin de gauche est un aplat blanc (porte) et non un objet fin (extincteur). */
export const SOLID_FILL = 0.45;

/** Cadre resserré sur le carré rouge, si on le distingue. */
function redSquare(img: RasterImage, box: Box): Box {
  const { width: W, height: H, data } = img;
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(W - 1, Math.round(box.x + box.w));
  const y1 = Math.min(H - 1, Math.round(box.y + box.h));
  const red = (x: number, y: number) => {
    const k = (y * W + x) * 4;
    return data[k]! - data[k + 1]! > 35 && data[k]! - data[k + 2]! > 25;
  };
  const cols: number[] = [];
  const rows: number[] = [];
  for (let x = x0; x <= x1; x++) {
    let c = 0;
    for (let y = y0; y <= y1; y++) if (red(x, y)) c++;
    if (c > (y1 - y0) * 0.4) cols.push(x);
  }
  for (let y = y0; y <= y1; y++) {
    let c = 0;
    for (let x = x0; x <= x1; x++) if (red(x, y)) c++;
    if (c > (x1 - x0) * 0.4) rows.push(y);
  }
  if (cols.length <= 3 || rows.length <= 3) return box;
  const x = cols[0]!;
  const y = rows[0]!;
  return { x, y, w: cols[cols.length - 1]! - x + 1, h: rows[rows.length - 1]! - y + 1 };
}

/** Part de pixels clairs dans la moitié gauche du pictogramme (là où est le dessin). */
export function whiteFill(img: RasterImage, box: Box): number {
  const patch = symbolPatch(img, redSquare(img, box));
  const n = PATCH + 2;
  const values: number[] = [];
  for (let y = 3; y <= 18; y++) for (let x = 2; x <= 12; x++) values.push(patch[y * n + x]!);
  const cut = (Math.min(...values) + Math.max(...values)) / 2;
  return values.filter((v) => v > cut).length / values.length;
}

/**
 * Regroupe des pictogrammes (centres en pixels de l'image redressée) par ressemblance.
 * Regroupement par lien complet simplifié : un symbole rejoint le premier groupe dont il
 * ressemble à TOUS les membres (évite qu'un groupe dérive de proche en proche).
 * Renvoie les indices des centres, groupes les plus grands d'abord.
 */
export function groupSymbols(
  img: RasterImage,
  centers: Point[],
  maxR: number,
  threshold = SAME_SYMBOL,
  mergeThreshold = SAME_GROUP,
): number[][] {
  // Même taille de vignette pour tous (médiane) : un cadre trop petit (pictogramme pâle)
  // ou trop grand (collé à un mur rouge) ne fausse pas la comparaison.
  const boxes = centers.map((c) => symbolBox(img, c, maxR));
  const side = median(boxes.map((b) => b.w));
  const patches = boxes.map((b) =>
    symbolPatch(img, {
      x: b.x + b.w / 2 - side / 2,
      y: b.y + b.h / 2 - side / 2,
      w: side,
      h: side,
    }),
  );
  const variants = patches.map((p) => dihedral(p));
  const groups: number[][] = [];
  for (let i = 0; i < centers.length; i++) {
    const g = groups.find((members) =>
      members.every((m) => patchSimilarity(patches[i]!, variants[m]!) >= threshold),
    );
    if (g) g.push(i);
    else groups.push([i]);
  }
  // Fusion par ressemblance moyenne : le flou d'une photo peut couper un même type en
  // plusieurs groupes serrés, qui restent très proches en moyenne.
  // Mémorisée : la fusion compare les mêmes paires à chaque tour.
  const cache = new Map<number, number>();
  const sim = (i: number, j: number) => {
    const key = i * centers.length + j;
    let v = cache.get(key);
    if (v === undefined) {
      v = Math.max(
        patchSimilarity(patches[i]!, variants[j]!),
        patchSimilarity(patches[j]!, variants[i]!),
      );
      cache.set(key, v);
    }
    return v;
  };
  const avg = (a: number[], b: number[]) => {
    let t = 0;
    for (const i of a) for (const j of b) t += sim(i, j);
    return t / (a.length * b.length);
  };
  for (;;) {
    let best = { v: mergeThreshold, a: -1, b: -1 };
    for (let a = 0; a < groups.length; a++)
      for (let b = a + 1; b < groups.length; b++) {
        const v = avg(groups[a]!, groups[b]!);
        if (v >= best.v) best = { v, a, b };
      }
    if (best.a < 0) break;
    groups[best.a]!.push(...groups[best.b]!);
    groups.splice(best.b, 1);
  }
  // Deux formes proches (extincteur / porte coupe-feu) se confondent à cette résolution :
  // la part de blanc les sépare. Mieux vaut une question de plus qu'un type faux.
  const fills = boxes.map((b) => whiteFill(img, b));
  const split = groups.flatMap((g) =>
    [g.filter((i) => fills[i]! < SOLID_FILL), g.filter((i) => fills[i]! >= SOLID_FILL)].filter(
      (part) => part.length > 0,
    ),
  );
  groups.splice(0, groups.length, ...split);
  for (const g of groups) g.sort((x, y) => x - y);
  return groups.sort((a, b) => b.length - a.length || a[0]! - b[0]!);
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
}
