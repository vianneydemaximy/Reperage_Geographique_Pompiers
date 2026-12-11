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
import { matFromRaster, withMats, type CV, type Mat } from "../cv/opencv";
import { mapElementPoints, type PlanElement, type Point } from "@reperage/plan-schema";
import type { Quad, RasterImage } from "../types";
import { detectCorners, downscale, orderQuad, rectify } from "./geometry";
import { routeCoverage } from "./routes";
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
  const zone = withMats((t) => {
    const bin = binarizeWalls(cv, t, small, { minLength: L, colorSaturation: satThr });
    return zoneFromBinary(cv, t, small, bin, work.factor, img);
  });
  // Veto : une zone qui laisse dehors les cheminements (aplats vert pâle des couloirs) est la
  // légende ou un encadré, pas le plan (plans E1 : la légende encadrée gagnait).
  if (zone) {
    const cover = routeCoverage(small);
    const f = work.factor;
    const [x, y, w, h] = zone.rect;
    if (cover && cover([x * f, y * f, w * f, h * f]) < MIN_ROUTE_COVER) return null;
  }
  return zone;
}

/** Part minimale des cheminements que la zone du dessin doit contenir. */
const MIN_ROUTE_COVER = 0.5;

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
 * sont ignorés). Un élément est jugé sur son centre.
 */
export function keepInZone(
  elements: PlanElement[],
  [x, y, w, h]: DrawingZone["rect"],
  margin: number,
): PlanElement[] {
  return elements.filter((e) => {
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

/** Aire d'un polygone. */
const polyArea = (q: Point[]): number =>
  Math.abs(
    q.reduce((a, [x, y], i) => {
      const [bx, by] = q[(i + 1) % q.length]!;
      return a + x * by - bx * y;
    }, 0),
  ) / 2;

/** Le point est-il dans le quadrilatère convexe (à `tol` près) ? */
const inQuad = (q: Quad, [x, y]: Point, tol: number): boolean =>
  q.every(([ax, ay], i) => {
    const [bx, by] = q[(i + 1) % 4]!;
    return ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / Math.hypot(bx - ax, by - ay) >= -tol;
  });

/** Le panneau fait au moins 1,3 fois et au plus 3,2 fois l'aire du dessin (mesuré sur plans-ece). */
const PANEL_MIN = 1.3;
const PANEL_MAX = 3.2;

/**
 * Plus petit quadrilatère (cadre, feuille) qui entoure le dessin avec de la place autour :
 * le panneau avec sa légende. `null` si on n'en trouve pas.
 */
export function findEnclosingPanel(cv: CV, img: RasterImage, drawing: Quad): Quad | null {
  const work = downscale(cv, img, 900);
  const small = work.image;
  const inner = drawing.map(([x, y]) => [x * work.factor, y * work.factor] as Point) as Quad;
  const inkArea = polyArea(inner);
  const found: Quad[] = [];
  withMats((t) => {
    const src = t(matFromRaster(cv, small));
    const gray = t(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    // Plusieurs seuils de contour : un cadre gris sur un mur clair est peu contrasté.
    for (const [low, high, dilations] of [
      [40, 120, 2],
      [20, 60, 1],
      [20, 60, 3],
      [10, 30, 2],
    ] as const) {
      const edges = t(new cv.Mat());
      cv.Canny(gray, edges, low, high);
      const kernel = t(cv.Mat.ones(3, 3, cv.CV_8U));
      cv.dilate(edges, edges, kernel, new cv.Point(-1, -1), dilations);
      const contours = t(new cv.MatVector());
      cv.findContours(edges, contours, t(new cv.Mat()), cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let n = 0; n < contours.size(); n++) {
        const c = t(contours.get(n));
        if (cv.contourArea(c) < inkArea * 1.1) continue;
        const hull = t(new cv.Mat());
        cv.convexHull(c, hull);
        for (const eps of [0.01, 0.02, 0.04]) {
          const approx = t(new cv.Mat());
          cv.approxPolyDP(hull, approx, eps * cv.arcLength(hull, true), true);
          if (approx.rows !== 4) continue;
          const p = approx.data32S as Int32Array;
          found.push(orderQuad([0, 1, 2, 3].map((j) => [p[j * 2]!, p[j * 2 + 1]!] as Point)));
        }
      }
    }
  });
  const imageArea = small.width * small.height;
  const panel = found
    .filter((q) => {
      const a = polyArea(q);
      return (
        a > inkArea * PANEL_MIN &&
        a < inkArea * PANEL_MAX &&
        a < imageArea * 0.95 &&
        inner.every((p) => inQuad(q, p, small.width * 0.01))
      );
    })
    .sort((a, b) => polyArea(a) - polyArea(b))[0];
  return panel
    ? (panel.map(([x, y]) => [x / work.factor, y / work.factor] as Point) as Quad)
    : null;
}

/**
 * Coins à redresser (le panneau, légende comprise) et coins du dessin (seule zone analysée).
 * Sans panneau trouvé, les deux sont ceux du dessin.
 */
export function detectPlanCorners(
  cv: CV,
  img: RasterImage,
): { corners: Quad; drawing: Quad; confidence: number } {
  const { corners: drawing, confidence } = detectDrawingCorners(cv, img);
  const panel = confidence > 0 ? findEnclosingPanel(cv, img, drawing) : null;
  return { corners: panel ?? drawing, drawing, confidence };
}

/** Découpe un rectangle [x, y, l, h] (entiers, dans l'image). */
export function cropRaster(img: RasterImage, [x, y, w, h]: DrawingZone["rect"]): RasterImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * img.width + x) * 4;
    data.set(img.data.subarray(from, from + w * 4), row * w * 4);
  }
  return { data, width: w, height: h };
}
