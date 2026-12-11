/**
 * Cheminements d'évacuation (aplats vert pâle des couloirs, ISO 23601) : ils ne sont que dans
 * le dessin. La légende et les consignes ont des pictogrammes vert foncé, saturés et sombres.
 * Sert de contrôle à la zone du dessin : une zone qui ne contient pas les cheminements est la
 * légende ou un encadré, pas le plan. Pur (testable sans OpenCV).
 */
import type { RasterImage } from "../types";

/** Teinte OpenCV 20–90 : jaune-vert (plans Desautel) à vert (plans Sicli). */
const HUE: [number, number] = [20, 90];
/** Au-delà, c'est un aplat franc (bandeau de titre, pictogramme), pas un cheminement pâle. */
const MAX_SAT = 110;
/** Pixels trop sombres (texte, traits) ignorés. */
const MIN_VAL = 100;
/** Écart minimal au papier : saturation (0–255) et teinte (0–180). */
const SAT_GAP = 10;
const HUE_GAP = 8;
/** Maille de la grille, en part du plus grand côté. */
const CELL = 0.01;
/** Une maille est verte si au moins cette part de ses pixels l'est. */
const FILL = 0.25;
/** Moins de mailles vertes que ça : pas de cheminement exploitable (plan sans couleur). */
const MIN_CELLS = 6;
/** Plage qui traverse presque toute l'image : un bandeau de titre, ignoré. */
const BAND = 0.85;

type Rect = [number, number, number, number];

/**
 * Part des cheminements contenue dans un rectangle `[x, y, largeur, hauteur]` (px de `img`).
 * `undefined` si l'image n'a pas de cheminement (le contrôle ne s'applique pas).
 */
export function routeCoverage(img: RasterImage): ((rect: Rect) => number) | undefined {
  const side = Math.max(img.width, img.height);
  const c = Math.max(2, Math.round(side * CELL));
  const gw = Math.ceil(img.width / c);
  const gh = Math.ceil(img.height / c);
  const count = new Uint32Array(gw * gh);
  const paper = paperColor(img);
  const d = img.data;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      if (isRouteColor(d[o]!, d[o + 1]!, d[o + 2]!, paper))
        count[Math.floor(y / c) * gw + Math.floor(x / c)]!++;
    }
  }
  const cells = new Uint8Array(gw * gh);
  for (let i = 0; i < cells.length; i++) cells[i] = count[i]! >= FILL * c * c ? 1 : 0;
  const kept = withoutBands(cells, gw, gh);
  if (kept.length < MIN_CELLS) return undefined;
  return ([x, y, w, h]) => {
    let inside = 0;
    for (const k of kept) {
      const cx = ((k % gw) + 0.5) * c;
      const cy = (Math.floor(k / gw) + 0.5) * c;
      if (cx >= x && cx <= x + w && cy >= y && cy <= y + h) inside++;
    }
    return inside / kept.length;
  };
}

/** Mailles vertes, hors plages qui traversent toute l'image (bandeaux). */
function withoutBands(cells: Uint8Array, gw: number, gh: number): number[] {
  const seen = new Uint8Array(cells.length);
  const out: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i] || seen[i]) continue;
    const comp: number[] = [];
    const stack = [i];
    seen[i] = 1;
    let [x0, y0, x1, y1] = [gw, gh, 0, 0];
    while (stack.length) {
      const k = stack.pop()!;
      comp.push(k);
      const kx = k % gw;
      const ky = (k - kx) / gw;
      [x0, y0, x1, y1] = [Math.min(x0, kx), Math.min(y0, ky), Math.max(x1, kx), Math.max(y1, ky)];
      for (const [nx, ny] of [
        [kx - 1, ky],
        [kx + 1, ky],
        [kx, ky - 1],
        [kx, ky + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const n = ny * gw + nx;
        if (cells[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (x1 - x0 + 1 >= BAND * gw || y1 - y0 + 1 >= BAND * gh) continue;
    out.push(...comp);
  }
  return out;
}

type Hsv = { h: number; s: number; v: number };

/** HSV à l'échelle OpenCV (teinte 0–180, saturation et valeur 0–255). */
function hsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return { h: 0, s: 0, v: max };
  let h: number;
  if (max === r) h = ((g - b) / (max - min)) % 6;
  else if (max === g) h = (b - r) / (max - min) + 2;
  else h = (r - g) / (max - min) + 4;
  return { h: ((h * 60 + 360) % 360) / 2, s: ((max - min) * 255) / max, v: max };
}

/** Couleur du papier : médianes de teinte et de saturation des pixels clairs (échantillonnés). */
export function paperColor(img: RasterImage): { h: number; s: number } {
  const hs: number[] = [];
  const ss: number[] = [];
  const step = Math.max(1, Math.floor((img.width * img.height) / 40000));
  for (let i = 0; i < img.width * img.height; i += step) {
    const o = i * 4;
    const c = hsv(img.data[o]!, img.data[o + 1]!, img.data[o + 2]!);
    if (c.v < MIN_VAL) continue;
    hs.push(c.h);
    ss.push(c.s);
  }
  const med = (a: number[]) => (a.length ? a.sort((x, y) => x - y)[a.length >> 1]! : 0);
  return { h: med(hs), s: med(ss) };
}

/**
 * Pixel de cheminement : jaune-vert à vert, clair, nettement plus saturé que le papier et
 * d'une autre teinte (un papier jauni sous un éclairage chaud n'est pas un cheminement).
 */
export function isRouteColor(
  r: number,
  g: number,
  b: number,
  paper: { h: number; s: number },
): boolean {
  const c = hsv(r, g, b);
  if (c.v < MIN_VAL || c.s > MAX_SAT || c.s < paper.s + SAT_GAP) return false;
  if (c.h < HUE[0] || c.h > HUE[1]) return false;
  return Math.abs(c.h - paper.h) >= HUE_GAP;
}
