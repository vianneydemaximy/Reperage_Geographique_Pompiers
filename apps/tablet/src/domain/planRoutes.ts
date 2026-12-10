/**
 * Trajets simulés qui respectent le plan numérisé : les pompiers marchent dans l'espace libre
 * entre les murs détectés, passent par les portes, et vont fouiller des pièces choisies
 * automatiquement. Remplace les trajets écrits à la main (faits pour un bâtiment fictif) quand
 * on joue le simulateur sur un vrai plan.
 *
 * Tout est pur et déterministe (graine) : grille d'occupation, A*, lissage, choix des pièces.
 * Repère du plan : mètres, y vers le bas.
 */
import type { Level, Point } from "@reperage/plan-schema";

export type WalkGrid = {
  /** Coin haut-gauche de la grille (m). */
  x0: number;
  y0: number;
  /** Côté d'une case (m). */
  cell: number;
  cols: number;
  rows: number;
  /** 1 = case bloquée (mur trop proche). */
  blocked: Uint8Array;
  /** 1 = case à l'intérieur du bâtiment (murs dans les quatre directions). */
  inside: Uint8Array;
};

export type GridOptions = {
  /** Côté d'une case (m). Défaut 0,25. */
  cell?: number;
  /** Distance minimale entre l'axe de marche et la face d'un mur (m). Défaut 0,3. */
  clearance?: number;
  /** Murs détectés ignorés sous cette confiance (les murs confirmés ou manuels restent). */
  minWallConfidence?: number;
  /** Ne dégager que les portes confirmées ou ajoutées à la main. */
  confirmedDoorsOnly?: boolean;
};

type Seg = { a: Point; b: Point; half: number };

function distToSeg(p: Point, s: Seg): number {
  const [ax, ay] = s.a;
  const dx = s.b[0] - ax;
  const dy = s.b[1] - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
  return Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy);
}

/** Grille d'occupation du niveau : murs épaissis de la marge, portes et issues dégagées. */
export function buildWalkGrid(level: Level, opts: GridOptions = {}): WalkGrid | null {
  const cell = opts.cell ?? 0.25;
  const clearance = opts.clearance ?? 0.3;
  const segs: Seg[] = [];
  for (const e of level.elements) {
    if (e.kind !== "wall") continue;
    if (e.status === "auto" && e.confidence < (opts.minWallConfidence ?? 0)) continue;
    for (let i = 1; i < e.points.length; i++)
      segs.push({ a: e.points[i - 1]!, b: e.points[i]!, half: e.thickness / 2 });
  }
  if (segs.length === 0) return null;
  const xs = segs.flatMap((s) => [s.a[0], s.b[0]]);
  const ys = segs.flatMap((s) => [s.a[1], s.b[1]]);
  const margin = 2;
  const x0 = Math.min(...xs) - margin;
  const y0 = Math.min(...ys) - margin;
  const cols = Math.ceil((Math.max(...xs) + margin - x0) / cell);
  const rows = Math.ceil((Math.max(...ys) + margin - y0) / cell);
  const blocked = new Uint8Array(cols * rows);
  const center = (c: number, r: number): Point => [x0 + (c + 0.5) * cell, y0 + (r + 0.5) * cell];

  // Murs : chaque segment bloque les cases de sa boîte englobante proches de son axe.
  for (const s of segs) {
    const reach = s.half + clearance;
    const c0 = Math.max(0, Math.floor((Math.min(s.a[0], s.b[0]) - reach - x0) / cell));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(s.a[0], s.b[0]) + reach - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(s.a[1], s.b[1]) - reach - y0) / cell));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(s.a[1], s.b[1]) + reach - y0) / cell));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++)
        if (distToSeg(center(c, r), s) <= reach) blocked[r * cols + c] = 1;
  }

  // Portes et issues : un passage, même si un bout de mur a été détecté en travers.
  for (const e of level.elements) {
    if (opts.confirmedDoorsOnly && e.kind === "door" && e.status === "auto") continue;
    const open =
      e.kind === "door"
        ? { p: e.position, r: Math.max(0.45, e.width / 2) }
        : e.kind === "emergencyExit"
          ? { p: e.position, r: 0.6 }
          : null;
    if (!open) continue;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const q = center(c, r);
        if (Math.hypot(q[0] - open.p[0], q[1] - open.p[1]) <= open.r) blocked[r * cols + c] = 0;
      }
  }

  // Intérieur : une case est dedans si l'on rencontre un mur dans les quatre directions.
  const inside = new Uint8Array(cols * rows);
  const wall = (c: number, r: number) => blocked[r * cols + c] === 1;
  const left = new Uint8Array(cols * rows);
  const up = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      left[i] = wall(c, r) || (c > 0 && left[i - 1] === 1) ? 1 : 0;
      up[i] = wall(c, r) || (r > 0 && up[i - cols] === 1) ? 1 : 0;
    }
  const right = new Uint8Array(cols * rows);
  const down = new Uint8Array(cols * rows);
  for (let r = rows - 1; r >= 0; r--)
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      right[i] = wall(c, r) || (c < cols - 1 && right[i + 1] === 1) ? 1 : 0;
      down[i] = wall(c, r) || (r < rows - 1 && down[i + cols] === 1) ? 1 : 0;
      inside[i] = !wall(c, r) && left[i] && up[i] && right[i] && down[i] ? 1 : 0;
    }
  return { x0, y0, cell, cols, rows, blocked, inside };
}

export const cellOf = (g: WalkGrid, p: Point): number => {
  const c = Math.min(g.cols - 1, Math.max(0, Math.floor((p[0] - g.x0) / g.cell)));
  const r = Math.min(g.rows - 1, Math.max(0, Math.floor((p[1] - g.y0) / g.cell)));
  return r * g.cols + c;
};
export const pointOf = (g: WalkGrid, i: number): Point => [
  g.x0 + ((i % g.cols) + 0.5) * g.cell,
  g.y0 + (Math.floor(i / g.cols) + 0.5) * g.cell,
];

const NEIGHBORS: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Distances de marche (en cases) depuis `from` vers toutes les cases libres (Dijkstra). */
export function walkDistances(g: WalkGrid, from: number): Float64Array {
  const dist = new Float64Array(g.cols * g.rows).fill(Infinity);
  if (g.blocked[from]) return dist;
  dist[from] = 0;
  // File de priorité simple par tas binaire.
  const heap: [number, number][] = [[0, from]];
  const push = (d: number, i: number) => {
    heap.push([d, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p]![0] <= heap[k]![0]) break;
      [heap[p], heap[k]] = [heap[k]!, heap[p]!];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k]!, heap[m]!];
        k = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, i] = pop();
    if (d > dist[i]!) continue;
    const c = i % g.cols;
    const r = (i - c) / g.cols;
    for (const [dc, dr, w] of NEIGHBORS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
      const j = nr * g.cols + nc;
      if (g.blocked[j]) continue;
      // Pas de diagonale qui rase un coin de mur.
      if (dc && dr && (g.blocked[r * g.cols + nc] || g.blocked[nr * g.cols + c])) continue;
      const nd = d + w;
      if (nd < dist[j]!) {
        dist[j] = nd;
        push(nd, j);
      }
    }
  }
  return dist;
}

/** Chemin de cases de `from` à `to` en remontant les distances ; null si inaccessible. */
export function pathTo(g: WalkGrid, dist: Float64Array, to: number): number[] | null {
  if (!Number.isFinite(dist[to]!)) return null;
  const path = [to];
  let i = to;
  while (dist[i]! > 0) {
    const c = i % g.cols;
    const r = (i - c) / g.cols;
    let best = i;
    for (const [dc, dr] of NEIGHBORS) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
      const j = nr * g.cols + nc;
      if (dist[j]! < dist[best]!) best = j;
    }
    if (best === i) return null;
    path.push(best);
    i = best;
  }
  return path.reverse();
}

/** Vrai si le segment p→q ne traverse aucune case bloquée. */
export function lineOfSight(g: WalkGrid, p: Point, q: Point): boolean {
  const n = Math.ceil((Math.hypot(q[0] - p[0], q[1] - p[1]) / g.cell) * 2);
  for (let k = 0; k <= n; k++) {
    const t = n ? k / n : 0;
    if (g.blocked[cellOf(g, [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])]) return false;
  }
  return true;
}

/** Réduit un chemin de cases à quelques points de passage en lignes droites libres. */
export function smoothPath(g: WalkGrid, cells: number[]): Point[] {
  const pts = cells.map((i) => pointOf(g, i));
  if (pts.length <= 2) return pts;
  const out = [pts[0]!];
  let k = 0;
  while (k < pts.length - 1) {
    let far = k + 1;
    for (let j = pts.length - 1; j > k + 1; j--)
      if (lineOfSight(g, pts[k]!, pts[j]!)) {
        far = j;
        break;
      }
    out.push(pts[far]!);
    k = far;
  }
  return out;
}

/** Distance (m) de chaque case à la case bloquée la plus proche (transformée en distance). */
export function clearanceMap(g: WalkGrid): Float32Array {
  const n = g.cols * g.rows;
  const d = new Float32Array(n).fill(Infinity);
  const queue: number[] = [];
  for (let i = 0; i < n; i++)
    if (g.blocked[i]) {
      d[i] = 0;
      queue.push(i);
    }
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h]!;
    const c = i % g.cols;
    const r = (i - c) / g.cols;
    for (const [dc, dr] of NEIGHBORS.slice(0, 4)) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
      const j = nr * g.cols + nc;
      if (d[j]! > d[i]! + g.cell) {
        d[j] = d[i]! + g.cell;
        queue.push(j);
      }
    }
  }
  return d;
}

/**
 * Pièces à fouiller : cases intérieures accessibles, au large (loin des murs : le milieu d'une
 * pièce plutôt qu'un couloir), éloignées les unes des autres (tirage du plus éloigné).
 */
export function pickTargets(
  g: WalkGrid,
  dist: Float64Array,
  count: number,
  rand: () => number,
): number[] {
  const clear = clearanceMap(g);
  const candidates: number[] = [];
  let maxClear = 0;
  for (let i = 0; i < dist.length; i++)
    if (Number.isFinite(dist[i]!) && g.inside[i]) maxClear = Math.max(maxClear, clear[i]!);
  const minClear = Math.min(1, maxClear * 0.6);
  for (let i = 0; i < dist.length; i++)
    if (Number.isFinite(dist[i]!) && g.inside[i] && clear[i]! >= minClear && dist[i]! > 8 / g.cell)
      candidates.push(i);
  if (candidates.length === 0) return [];
  const chosen: number[] = [];
  // Premier : tiré au hasard parmi le tiers le plus éloigné de l'entrée.
  const sorted = [...candidates].sort((a, b) => dist[b]! - dist[a]!);
  chosen.push(sorted[Math.floor(rand() * Math.max(1, sorted.length / 3))]!);
  while (chosen.length < count) {
    let best = -1;
    let bestD = -1;
    for (const i of candidates) {
      const p = pointOf(g, i);
      const d = Math.min(
        ...chosen.map((j) => {
          const q = pointOf(g, j);
          return Math.hypot(p[0] - q[0], p[1] - q[1]);
        }),
      );
      // Un peu de hasard pour que deux tirages ne donnent pas toujours les mêmes pièces.
      const score = d * (0.8 + 0.4 * rand());
      if (score > bestD) {
        bestD = score;
        best = i;
      }
    }
    if (best < 0 || bestD < 3) break;
    chosen.push(best);
  }
  return chosen;
}

/** Case libre la plus proche d'un point (recherche en anneaux), ou -1. */
export function nearestFree(g: WalkGrid, p: Point, maxM = 3): number {
  const start = cellOf(g, p);
  if (!g.blocked[start]) return start;
  const c0 = start % g.cols;
  const r0 = (start - c0) / g.cols;
  const maxR = Math.ceil(maxM / g.cell);
  for (let rad = 1; rad <= maxR; rad++)
    for (let dr = -rad; dr <= rad; dr++)
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) continue;
        if (!g.blocked[r * g.cols + c]) return r * g.cols + c;
      }
  return -1;
}
