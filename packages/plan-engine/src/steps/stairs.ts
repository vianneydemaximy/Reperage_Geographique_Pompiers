/**
 * Pas des marches d'escalier : le seul objet d'un plan d'évacuation dont la taille réelle varie
 * peu d'un bâtiment à l'autre (giron d'environ 28 cm). Sur le dessin, une volée est une suite de
 * traits parallèles, de même longueur et régulièrement espacés.
 */
import { matFromRaster, withMats, type CV } from "../cv/opencv";
import type { RasterImage } from "../types";

/** Un trait : position le long de l'axe perpendiculaire (`at`) et étendue le long du trait. */
export type Tread = { at: number; from: number; to: number };

/** Nombre minimal de traits d'une volée (les cloisons de sanitaires vont par 4 ou 5). */
const MIN_TREADS = 6;
/** Rapport espacement / longueur d'une marche (28 cm pour 0,8 à 3 m de large). */
const RATIO_MIN = 0.08;
const RATIO_MAX = 0.45;

/**
 * Espacements (px) des volées trouvées parmi des traits parallèles : chaînes d'au moins
 * `MIN_TREADS` traits superposés, à intervalles égaux. Pur, testable sans OpenCV.
 */
export function flightPitches(lines: Tread[]): { pitch: number; treads: number }[] {
  const sorted = [...lines].sort((a, b) => a.at - b.at);
  const used = new Set<Tread>();
  const out: { pitch: number; treads: number }[] = [];
  const overlaps = (a: Tread, b: Tread) => {
    const common = Math.min(a.to, b.to) - Math.max(a.from, b.from);
    return common > 0.75 * Math.max(a.to - a.from, b.to - b.from);
  };
  for (const first of sorted) {
    if (used.has(first)) continue;
    const chain = [first];
    let pitch = 0;
    for (const next of sorted) {
      const last = chain[chain.length - 1]!;
      const gap = next.at - last.at;
      const length = last.to - last.from;
      if (gap <= 2 || used.has(next) || !overlaps(last, next)) continue;
      if (gap > length * RATIO_MAX) continue;
      if (pitch && Math.abs(gap - pitch) > Math.max(1.5, pitch * 0.2)) continue;
      chain.push(next);
      pitch = (next.at - first.at) / (chain.length - 1);
    }
    const length = first.to - first.from;
    if (chain.length < MIN_TREADS || pitch < length * RATIO_MIN) continue;
    for (const l of chain) used.add(l);
    out.push({ pitch, treads: chain.length });
  }
  return out;
}

/** Espacement médian des marches de l'image, en px ; `undefined` sans volée reconnue. */
export function detectStairPitch(cv: CV, img: RasterImage): number | undefined {
  const side = Math.max(img.width, img.height);
  const minLength = Math.max(8, Math.round(side * 0.012));
  const maxThickness = Math.max(3, Math.round(side * 0.004));
  const flights = withMats((t) => {
    const src = t(matFromRaster(cv, img));
    const gray = t(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    const ink = t(new cv.Mat());
    const block = Math.max(11, Math.round(side * 0.012) | 1);
    cv.adaptiveThreshold(gray, ink, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, block, 8);
    const found: { pitch: number; treads: number }[] = [];
    for (const horizontal of [true, false]) {
      const size = horizontal ? new cv.Size(minLength, 1) : new cv.Size(1, minLength);
      const kernel = t(cv.getStructuringElement(cv.MORPH_RECT, size));
      const lines = t(new cv.Mat());
      cv.morphologyEx(ink, lines, cv.MORPH_OPEN, kernel);
      const labels = t(new cv.Mat());
      const stats = t(new cv.Mat());
      const centroids = t(new cv.Mat());
      const n = cv.connectedComponentsWithStats(lines, labels, stats, centroids, 8, cv.CV_32S);
      const treads: Tread[] = [];
      for (let i = 1; i < n; i++) {
        const x = stats.intAt(i, cv.CC_STAT_LEFT);
        const y = stats.intAt(i, cv.CC_STAT_TOP);
        const w = stats.intAt(i, cv.CC_STAT_WIDTH);
        const h = stats.intAt(i, cv.CC_STAT_HEIGHT);
        const [length, thickness] = horizontal ? [w, h] : [h, w];
        if (thickness > maxThickness || length > side * 0.12) continue;
        // Centre pondéré : précision inférieure au pixel sur l'espacement.
        treads.push(
          horizontal
            ? { at: centroids.doubleAt(i, 1), from: x, to: x + w }
            : { at: centroids.doubleAt(i, 0), from: y, to: y + h },
        );
      }
      found.push(...flightPitches(treads));
    }
    return found;
  });
  // Médiane pondérée par le nombre de marches : les grandes volées comptent davantage.
  const all = flights.flatMap((f) => Array<number>(f.treads).fill(f.pitch)).sort((a, b) => a - b);
  return all.length ? all[Math.floor(all.length / 2)] : undefined;
}
