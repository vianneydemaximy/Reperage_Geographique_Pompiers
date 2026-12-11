/**
 * Recentrage sur le dessin quand la zone n'a pas été trouvée, pour les panneaux découpés en
 * colonnes (consignes et légende séparées du dessin par un long trait vertical). Sans ce
 * découpage (plan recadré, affiche à plusieurs étages), rien n'est retiré : les couloirs ne
 * sont pas toujours tous repérés, et filtrer ferait perdre de vrais murs. Le dessin est là où sont les cheminements vert pâle : on garde les murs proches
 * d'eux, puis de proche en proche les murs qui les touchent (ailes sans couloir marqué). Les
 * encadrés de la légende, loin des couloirs et détachés du dessin, sont écartés avec leur
 * contenu. Pur (testable sans OpenCV).
 */
import { mapElementPoints, type PlanElement, type Point } from "@reperage/plan-schema";

/** Distance maximale à un cheminement, en part du plus grand côté. */
const NEAR_ROUTE = 0.055;
/** Un trait qui traverse presque toute l'image est le cadre du panneau, pas un mur. */
const FRAME_SPAN = 0.75;
/** Écart maximal entre deux murs qui se touchent, en part du plus grand côté. */
const TOUCH = 0.02;
/**
 * Les cadres et la légende sont droits : un mur en biais est une façade du bâtiment (combles,
 * bout d'aile), gardée même plus loin des couloirs.
 */
const NEAR_OBLIQUE = 0.12;
/** Un séparateur de colonnes est à l'intérieur de l'image, pas sur son bord. */
const EDGE = 0.08;
/** Si moins de cette part des murs resterait, les cheminements sont mal lus : on ne filtre pas. */
const MIN_KEPT = 0.25;

export function focusOnRoutes(
  elements: PlanElement[],
  routes: Point[],
  { width, height }: { width: number; height: number },
): PlanElement[] {
  const side = Math.max(width, height);
  const near = NEAR_ROUTE * side;
  const touch = TOUCH * side;
  const all = elements.flatMap((e) => (e.kind === "wall" ? [e] : []));
  const walls = all.filter((w) => {
    const xs = w.points.map((p) => p[0]);
    const ys = w.points.map((p) => p[1]);
    return (
      Math.max(...xs) - Math.min(...xs) < FRAME_SPAN * width &&
      Math.max(...ys) - Math.min(...ys) < FRAME_SPAN * height
    );
  });
  const separated = all.some((w) => {
    const [x, y] = [w.points.map((p) => p[0]), w.points.map((p) => p[1])];
    const mid = (Math.min(...x) + Math.max(...x)) / 2;
    return (
      Math.max(...y) - Math.min(...y) >= FRAME_SPAN * height &&
      mid > EDGE * width &&
      mid < (1 - EDGE) * width
    );
  });
  if (!separated) return elements;
  const isNear = (p: Point, reach = near) =>
    routes.some(([x, y]) => Math.hypot(p[0] - x, p[1] - y) <= reach);

  const kept = new Set(
    walls.filter((w) => {
      const reach = isOblique(w.points) ? NEAR_OBLIQUE * side : near;
      return samples(w.points, near / 2).some((p) => isNear(p, reach));
    }),
  );
  const queue = [...kept];
  while (queue.length) {
    const a = queue.pop()!;
    for (const b of walls) {
      if (!kept.has(b) && touching(a.points, b.points, touch)) {
        kept.add(b);
        queue.push(b);
      }
    }
  }
  if (kept.size < MIN_KEPT * walls.length) return elements;

  return elements.filter((e) => {
    if (e.kind === "wall") return kept.has(e);
    const pts: Point[] = [];
    mapElementPoints(e, (p) => {
      pts.push(p);
      return p;
    });
    const c: Point = [
      pts.reduce((s, p) => s + p[0], 0) / pts.length,
      pts.reduce((s, p) => s + p[1], 0) / pts.length,
    ];
    return isNear(c) || [...kept].some((w) => distanceTo(c, w.points) <= 3 * touch);
  });
}

/** Ni horizontal ni vertical, à 10° près. */
function isOblique(line: Point[]): boolean {
  const [ax, ay] = line[0]!;
  const [bx, by] = line[line.length - 1]!;
  const a = Math.abs(Math.atan2(by - ay, bx - ax)) % (Math.PI / 2);
  return Math.min(a, Math.PI / 2 - a) > Math.PI / 18;
}

/** Points répartis le long d'une ligne brisée, extrémités comprises. */
function samples(line: Point[], step: number): Point[] {
  const out: Point[] = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}

function touching(a: Point[], b: Point[], tol: number): boolean {
  return (
    [a[0]!, a[a.length - 1]!].some((p) => distanceTo(p, b) <= tol) ||
    [b[0]!, b[b.length - 1]!].some((p) => distanceTo(p, a) <= tol)
  );
}

function distanceTo([x, y]: Point, line: Point[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const dx = line[i]![0] - ax;
    const dy = line[i]![1] - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
