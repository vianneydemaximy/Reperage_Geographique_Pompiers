/**
 * Zone du dessin du plan (sans apprentissage).
 *
 * Un plan d'évacuation contient le dessin, mais aussi un titre, une légende
 * et des encadrés de consignes. Sans recadrage, leur texte et leurs cadres
 * sont lus comme des murs et des équipements.
 *
 * Principe : les murs du dessin forment le plus gros réseau connexe de traits
 * sombres et épais. On binarise comme pour les murs, on referme les petits
 * trous (portes) puis on garde la composante qui porte le plus de traits.
 * Les encadrés de la légende sont des rectangles fins : ils pèsent peu.
 */
import { withMats, type CV, type Mat } from "../cv/opencv";
import { mapElementPoints, type PlanElement, type Point } from "@reperage/plan-schema";
import type { Quad, RasterImage } from "../types";
import { detectCorners, downscale, rectify } from "./geometry";
import { binarizeWalls, wallParams } from "./walls";

export type DrawingZone = {
  /** [x, y, largeur, hauteur] en px de l'image analysée. */
  rect: [number, number, number, number];
  /** Part des traits sombres portée par la composante retenue (0 à 1). */
  share: number;
};

/** Côté max de l'image sur laquelle la zone est cherchée (perf.). */
const WORK_SIDE = 700;
/** Marge ajoutée autour du réseau de murs, en part du plus grand côté. */
const MARGIN = 0.015;
/** Sous ce seuil, le plus gros réseau ne domine pas : on ne recadre pas. */
const MIN_SHARE = 0.3;
/** Au-delà de cette part de l'image, recadrer n'apporte rien. */
const MAX_AREA = 0.92;
/** En dessous, la zone est trop petite pour être un plan. */
const MIN_AREA = 0.06;
/** Un cadre : composante qui couvre presque toute l'image, concentrée sur les bords. */
const FRAME_SPAN = 0.85;
const FRAME_BAND = 0.1;
const FRAME_EDGE_SHARE = 0.5;

/**
 * Cherche le rectangle du dessin dans une image redressée. Renvoie `null`
 * quand rien de fiable n'est trouvé (l'image entière est alors analysée).
 */
export function detectDrawingZone(cv: CV, img: RasterImage): DrawingZone | null {
  const work = downscale(cv, img, WORK_SIDE);
  const small = work.image;
  const { L, satThr } = wallParams(small);
  return withMats((t) => {
    const bin = binarizeWalls(cv, t, small, { minLength: L, colorSaturation: satThr });
    return zoneFromBinary(cv, t, small, bin, work.factor, img);
  });
}

function zoneFromBinary(
  cv: CV,
  t: <M>(m: M) => M,
  small: RasterImage,
  bin: Mat,
  factor: number,
  img: RasterImage,
): DrawingZone | null {
  const side = Math.max(small.width, small.height);
  const closed = t(new cv.Mat());
  const k = Math.max(3, Math.round(side * 0.03));
  const kernel = t(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
  cv.morphologyEx(bin, closed, cv.MORPH_CLOSE, kernel);

  const labels = t(new cv.Mat());
  const stats = t(new cv.Mat());
  const centroids = t(new cv.Mat());
  const n = cv.connectedComponentsWithStats(closed, labels, stats, centroids, 8, cv.CV_32S);
  if (n < 2) return null;

  // Poids d'une composante = nombre de pixels de trait d'origine qu'elle contient,
  // dont ceux de la bande de bord (pour reconnaître un cadre).
  const mass = new Float64Array(n);
  const edgeMass = new Float64Array(n);
  const lab = labels.data32S as Int32Array;
  const b = bin.data as Uint8Array;
  const bw = small.width;
  const bx = Math.round(small.width * FRAME_BAND);
  const by = Math.round(small.height * FRAME_BAND);
  for (let p = 0; p < b.length; p++) {
    if (!b[p]) continue;
    const l = lab[p]!;
    mass[l]!++;
    const x = p % bw;
    const y = (p - x) / bw;
    if (x < bx || x >= small.width - bx || y < by || y >= small.height - by) edgeMass[l]!++;
  }

  const isFrame = (i: number): boolean =>
    stats.intAt(i, cv.CC_STAT_WIDTH) >= small.width * FRAME_SPAN &&
    stats.intAt(i, cv.CC_STAT_HEIGHT) >= small.height * FRAME_SPAN &&
    edgeMass[i]! / mass[i]! > FRAME_EDGE_SHARE;

  let best = 0;
  let content = 0; // poids total hors cadre
  for (let i = 1; i < n; i++) {
    if (isFrame(i)) continue;
    content += mass[i]!;
    if (best === 0 || mass[i]! > mass[best]!) best = i;
  }
  if (best === 0) return null;
  const share = mass[best]! / content;
  if (share < MIN_SHARE) return null;

  const left = stats.intAt(best, cv.CC_STAT_LEFT);
  const top = stats.intAt(best, cv.CC_STAT_TOP);
  const m = Math.round(side * MARGIN);
  const x0 = Math.max(0, left - m);
  const y0 = Math.max(0, top - m);
  const x1 = Math.min(small.width, left + stats.intAt(best, cv.CC_STAT_WIDTH) + m);
  const y1 = Math.min(small.height, top + stats.intAt(best, cv.CC_STAT_HEIGHT) + m);
  const area = ((x1 - x0) * (y1 - y0)) / (small.width * small.height);
  if (area > MAX_AREA || area < MIN_AREA) return null;

  const inv = 1 / factor;
  const rect: [number, number, number, number] = [
    Math.round(x0 * inv),
    Math.round(y0 * inv),
    Math.min(img.width, Math.round((x1 - x0) * inv)),
    Math.min(img.height, Math.round((y1 - y0) * inv)),
  ];
  return { rect, share };
}

/**
 * Ne garde que les détections situées dans le dessin (légende, consignes, titre et logo
 * sont ignorés). Un élément est jugé sur son centre. « Vous êtes ici » est toujours gardé :
 * sa pastille est souvent imprimée à côté du dessin.
 */
export function keepInZone(
  elements: PlanElement[],
  [x, y, w, h]: DrawingZone["rect"],
  margin: number,
): PlanElement[] {
  return elements.filter((e) => {
    if (e.kind === "youAreHere") return true;
    const pts: Point[] = [];
    mapElementPoints(e, (p) => {
      pts.push(p);
      return p;
    });
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    return cx >= x - margin && cx <= x + w + margin && cy >= y - margin && cy <= y + h + margin;
  });
}

/** Inverse d'une matrice 3×3 (ligne par ligne) ; `null` si elle est singulière. */
function invert3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m as [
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
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const k = 1 / det;
  return [
    A * k,
    -(b * i - c * h) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    -(a * f - c * d) * k,
    C * k,
    -(a * h - b * g) * k,
    (a * e - b * d) * k,
  ];
}

/**
 * Resserre un quadrilatère (panneau) sur le dessin qu'il contient : redresse le
 * panneau, cherche la zone du dessin, puis ramène ses 4 coins dans l'image
 * d'origine par l'homographie inverse. `null` si le dessin n'est pas isolé.
 */
export function refineToDrawing(cv: CV, img: RasterImage, panel: Quad): Quad | null {
  const rect = rectify(cv, img, panel, 1000);
  const zone = detectDrawingZone(cv, rect.image);
  const inv = invert3(rect.homography);
  if (!zone || !inv) return null;
  const [x, y, w, h] = zone.rect;
  const back = (px: number, py: number): Point => {
    const d = inv[6]! * px + inv[7]! * py + inv[8]!;
    return [
      (inv[0]! * px + inv[1]! * py + inv[2]!) / d,
      (inv[3]! * px + inv[4]! * py + inv[5]!) / d,
    ];
  };
  return [back(x, y), back(x + w, y), back(x + w, y + h), back(x, y + h)];
}

/**
 * Coins du DESSIN du plan (et non du panneau entier avec titre, légende et
 * cadre). Retombe sur le panneau quand le dessin n'est pas isolé.
 */
export function detectDrawingCorners(
  cv: CV,
  img: RasterImage,
): { corners: Quad; confidence: number; refined: boolean } {
  const panel = detectCorners(cv, img);
  const drawing = refineToDrawing(cv, img, panel.corners);
  return drawing
    ? { corners: drawing, confidence: panel.confidence, refined: true }
    : { ...panel, refined: false };
}
