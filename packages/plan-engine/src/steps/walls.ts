/**
 * Détection heuristique des murs (sans apprentissage).
 *
 * 1. Niveaux de gris ; les pixels COLORÉS (cheminements verts, pictogrammes
 *    rouges…) sont blanchis pour ne garder que le trait noir/gris.
 * 2. Binarisation (Otsu, plafonnée) : traits sombres = 1.
 * 3. Ouverture morphologique par des segments horizontaux et verticaux de
 *    longueur L : supprime texte, mobilier fin et pictogrammes.
 * 4. Chaque composante restante devient un segment (axe central + épaisseur).
 * 5. Les traits obliques longs sont récupérés par HoughLinesP (confiance plus faible).
 * 6. Nettoyage : texte barré, hachures, mobilier écartés (`wall-clean.ts`).
 */
import { createAutoElement, type PlanElement, type Point } from "@reperage/plan-schema";
import { matFromRaster, withMats, type CV, type Mat } from "../cv/opencv";
import type { RasterImage } from "../types";
import { dashesFromLabels, drawLinks, linkDashes, mergeDashes, type Dash } from "./dashes";
import { cleanWalls, type BinaryMask } from "./wall-clean";

export type WallDetectionOptions = {
  /** Longueur minimale d'un mur en px (défaut : 2 % du plus grand côté). */
  minLength?: number;
  /** Épaisseur maximale d'un trait de mur (défaut : 1,5 % du plus grand côté). */
  maxThickness?: number;
  /** Seuil de saturation au-delà duquel un pixel est considéré coloré. */
  colorSaturation?: number;
  /** Nettoyage des faux murs (texte, hachures, mobilier) : actif par défaut. */
  clean?: boolean;
};

type Segment = {
  a: Point;
  b: Point;
  thickness: number;
  confidence: number;
  /** Largeur occupée en travers du segment (trait incliné par la perspective), px. */
  span?: number;
};

export function detectWalls(
  cv: CV,
  img: RasterImage,
  opts: WallDetectionOptions = {},
): PlanElement[] {
  const { kept } = detectWallCandidates(cv, img, opts);
  return kept.map((s) =>
    createAutoElement({ kind: "wall", points: [s.a, s.b], thickness: s.thickness }, s.confidence),
  );
}

/**
 * Murs candidats (fusionnés), puis nettoyés (`wall-clean.ts`) : renvoie les murs gardés et
 * les rejets avec leur raison (diagnostic, `scripts/walls-diag.ts`).
 */
export function detectWallCandidates(
  cv: CV,
  img: RasterImage,
  opts: WallDetectionOptions = {},
): ReturnType<typeof cleanWalls> {
  const { side, L, maxThick, satThr } = wallParams(img, opts);

  let mask: BinaryMask = { width: 0, height: 0, data: new Uint8Array() };
  const segments = withMats((t) => {
    const bin = binarizeWalls(cv, t, img, {
      minLength: L,
      colorSaturation: satThr,
      bridgeDashes: true,
    });
    mask = { width: bin.cols, height: bin.rows, data: new Uint8Array(bin.data as Uint8Array) };

    const out: Segment[] = [];
    for (const dir of ["h", "v"] as const) {
      const kernel = t(
        cv.getStructuringElement(
          cv.MORPH_RECT,
          dir === "h" ? new cv.Size(L, 1) : new cv.Size(1, L),
        ),
      );
      const opened = t(new cv.Mat());
      cv.morphologyEx(bin, opened, cv.MORPH_OPEN, kernel);
      out.push(...componentsToSegments(cv, t, opened, dir, L, maxThick));
    }

    // Traits obliques : Hough sur ce qui reste après retrait des H/V.
    out.push(...diagonalSegments(cv, t, bin, out, L, side));
    return out;
  });

  const merged = mergeCollinear(segments, Math.max(3, L / 4));
  return opts.clean === false
    ? { kept: merged, rejected: [] }
    : cleanWalls(merged, mask, { minLength: L });
}

/**
 * Binarisation commune aux murs et aux portes : pixels colorés blanchis,
 * Otsu plafonné (traits sombres = 255), petites composantes effacées.
 * Le Mat renvoyé est suivi par `t` (libéré par l'appelant via withMats).
 */
export function binarizeWalls(
  cv: CV,
  t: <M>(m: M) => M,
  img: RasterImage,
  opts: { minLength: number; colorSaturation: number; bridgeDashes?: boolean },
): Mat {
  const rgba = t(matFromRaster(cv, img));
  const rgb = t(new cv.Mat());
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const gray = t(new cv.Mat());
  cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
  const hsv = t(new cv.Mat());
  cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

  // Blanchir les pixels colorés.
  const g = gray.data as Uint8Array;
  const h = hsv.data as Uint8Array;
  for (let p = 0, q = 0; p < g.length; p++, q += 3) {
    if (h[q + 1]! > opts.colorSaturation && h[q + 2]! > 60) g[p] = 255;
  }
  const bin = t(new cv.Mat());
  const otsu = cv.threshold(gray, bin, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU);
  if (otsu > 170) cv.threshold(gray, bin, 170, 255, cv.THRESH_BINARY_INV);
  const maxSmall = Math.round(opts.minLength * 2.5);
  // Murs en tirets (façades) : raccordés avant d'effacer les petites composantes. Réservé aux
  // murs : la zone du dessin et les portes gardent la binarisation d'origine.
  // Un tiret est court (≈ L/2 sur les plans E1) : au-delà de L, ce sont des cloisons, qu'on ne
  // raccorde pas d'une pièce à l'autre par-dessus le couloir.
  if (opts.bridgeDashes)
    bridgeDashes(cv, t, bin, opts.minLength, Math.max(4, opts.minLength * 0.15));
  removeSmallComponents(cv, t, bin, maxSmall);
  return bin;
}

/** Paramètres effectifs de la détection des murs pour une image donnée. */
export function wallParams(
  img: { width: number; height: number },
  opts: WallDetectionOptions = {},
): { side: number; L: number; maxThick: number; satThr: number } {
  const side = Math.max(img.width, img.height);
  return {
    side,
    L: Math.max(12, Math.round(opts.minLength ?? side * 0.02)),
    maxThick: Math.max(4, opts.maxThickness ?? side * 0.015),
    satThr: opts.colorSaturation ?? 70,
  };
}

/**
 * Murs en pointillés : les tirets alignés (petites composantes allongées) sont reliés en un
 * trait continu avant le filtre des petites composantes, qui les effacerait (`dashes.ts`).
 */
function bridgeDashes(cv: CV, t: <M>(m: M) => M, bin: Mat, maxSide: number, minDash: number): void {
  let dashes = smallDashes(cv, t, bin, maxSide, minDash);
  // Un tiret collé à une cloison fine forme avec elle une tache non allongée : on cherche
  // aussi les tirets dans le masque des seuls traits épais (ouverture carrée).
  // Au moins 3 px : sur une photo de faible définition, les piliers entre deux fenêtres restent
  // sinon soudés aux cloisons fines, puis sont effacés car trop courts.
  const k = Math.max(3, Math.round(minDash * 0.5));
  {
    const thick = t(new cv.Mat());
    const kernel = t(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
    cv.morphologyEx(bin, thick, cv.MORPH_OPEN, kernel);
    dashes = mergeDashes(dashes, smallDashes(cv, t, thick, maxSide, minDash));
  }
  drawLinks(bin.data as Uint8Array, bin.cols, bin.rows, linkDashes(dashes));
}

function smallDashes(
  cv: CV,
  t: <M>(m: M) => M,
  mask: Mat,
  maxSide: number,
  minDash: number,
): Dash[] {
  const labels = t(new cv.Mat());
  const stats = t(new cv.Mat());
  const centroids = t(new cv.Mat());
  const n = cv.connectedComponentsWithStats(mask, labels, stats, centroids, 8, cv.CV_32S);
  const small = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const w = stats.intAt(i, cv.CC_STAT_WIDTH);
    const h = stats.intAt(i, cv.CC_STAT_HEIGHT);
    small[i] = Math.max(w, h) < maxSide ? 1 : 0;
  }
  return dashesFromLabels(
    labels.data32S as Int32Array,
    mask.cols,
    n,
    (l) => small[l] === 1,
    minDash,
  );
}

/**
 * Efface les composantes connexes dont la boîte englobante est petite dans
 * les deux dimensions (lettres, chiffres, pictogrammes, mobilier) : les murs
 * forment en général un réseau connexe étendu. En place.
 */
function removeSmallComponents(
  cv: CV,
  t: <M>(m: M) => M,
  bin: { data: Uint8Array },
  maxSide: number,
): void {
  const labels = t(new cv.Mat());
  const stats = t(new cv.Mat());
  const centroids = t(new cv.Mat());
  const n = cv.connectedComponentsWithStats(bin, labels, stats, centroids, 8, cv.CV_32S);
  const erase = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const w = stats.intAt(i, cv.CC_STAT_WIDTH);
    const h = stats.intAt(i, cv.CC_STAT_HEIGHT);
    erase[i] = Math.max(w, h) < maxSide ? 1 : 0;
  }
  const lab = labels.data32S as Int32Array;
  const d = bin.data;
  for (let p = 0; p < lab.length; p++) if (erase[lab[p]!]) d[p] = 0;
}

function componentsToSegments(
  cv: CV,
  t: <M>(m: M) => M,
  mask: unknown,
  dir: "h" | "v",
  L: number,
  maxThick: number,
): Segment[] {
  const labels = t(new cv.Mat());
  const stats = t(new cv.Mat());
  const centroids = t(new cv.Mat());
  const n = cv.connectedComponentsWithStats(mask, labels, stats, centroids, 8, cv.CV_32S);
  const segs: Segment[] = [];
  for (let i = 1; i < n; i++) {
    const x = stats.intAt(i, cv.CC_STAT_LEFT);
    const y = stats.intAt(i, cv.CC_STAT_TOP);
    const w = stats.intAt(i, cv.CC_STAT_WIDTH);
    const hh = stats.intAt(i, cv.CC_STAT_HEIGHT);
    const area = stats.intAt(i, cv.CC_STAT_AREA);
    const length = dir === "h" ? w : hh;
    const thick = Math.max(1, area / Math.max(1, length));
    if (length < L || thick > maxThick) continue;
    // Une composante très « pleine » et épaisse est une zone, pas un trait.
    const confidence = Math.min(0.9, 0.35 + 0.55 * Math.min(1, length / (8 * L)));
    // Un trait un peu incliné (perspective) occupe plus que son épaisseur en travers : le
    // nettoyage doit juger ses abords au-delà de cette largeur, pas au-delà de l'épaisseur.
    const span = Math.min(dir === "h" ? hh : w, thick + 0.12 * length);
    if (dir === "h") {
      const cy = y + hh / 2;
      segs.push({ a: [x, cy], b: [x + w, cy], thickness: thick, confidence, span });
    } else {
      const cx = x + w / 2;
      segs.push({ a: [cx, y], b: [cx, y + hh], thickness: thick, confidence, span });
    }
  }
  return segs;
}

function diagonalSegments(
  cv: CV,
  t: <M>(m: M) => M,
  bin: unknown,
  axis: Segment[],
  L: number,
  side: number,
): Segment[] {
  const residual = t((bin as { clone(): unknown }).clone());
  // Effacer les murs H/V déjà trouvés (épaissis) pour ne garder que l'oblique.
  for (const s of axis) {
    cv.line(
      residual,
      new cv.Point(s.a[0], s.a[1]),
      new cv.Point(s.b[0], s.b[1]),
      new cv.Scalar(0),
      Math.ceil(s.thickness) + 4,
    );
  }
  const lines = t(new cv.Mat());
  cv.HoughLinesP(residual, lines, 1, Math.PI / 180, Math.round(L), L * 2, 3);
  const segs: Segment[] = [];
  const d = lines.data32S as Int32Array;
  for (let i = 0; i < lines.rows; i++) {
    const a: Point = [d[i * 4]!, d[i * 4 + 1]!];
    const b: Point = [d[i * 4 + 2]!, d[i * 4 + 3]!];
    const ang = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) % (Math.PI / 2);
    // Ignorer les quasi-horizontaux/verticaux (déjà traités).
    if (ang < 0.12 || ang > Math.PI / 2 - 0.12) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({
      a,
      b,
      thickness: Math.max(2, side * 0.002),
      confidence: Math.min(0.6, 0.25 + len / (20 * L)),
    });
  }
  return segs;
}

/**
 * Fusionne les segments axiaux alignés et proches (même direction, même
 * ligne à ±tol, extrémités séparées de moins de tol). Réduit la fragmentation.
 */
export function mergeCollinear(segs: Segment[], tol: number): Segment[] {
  const horiz = (s: Segment) => Math.abs(s.a[1] - s.b[1]) < 1e-6;
  const vert = (s: Segment) => Math.abs(s.a[0] - s.b[0]) < 1e-6;
  const others = segs.filter((s) => !horiz(s) && !vert(s));
  const mergeAxis = (list: Segment[], isH: boolean): Segment[] => {
    // Coordonnée fixe (y pour H, x pour V) et intervalle [lo, hi].
    const items = list
      .map((s) => {
        const fixed = isH ? s.a[1] : s.a[0];
        const lo = Math.min(isH ? s.a[0] : s.a[1], isH ? s.b[0] : s.b[1]);
        const hi = Math.max(isH ? s.a[0] : s.a[1], isH ? s.b[0] : s.b[1]);
        const half = (s.span ?? s.thickness) / 2;
        return {
          fixed,
          lo,
          hi,
          thickness: s.thickness,
          confidence: s.confidence,
          across: [fixed - half, fixed + half] as [number, number],
          spanned: s.span !== undefined,
        };
      })
      .sort((p, q) => p.fixed - q.fixed || p.lo - q.lo);
    const merged: typeof items = [];
    for (const it of items) {
      const m = merged.find(
        (o) => Math.abs(o.fixed - it.fixed) <= tol && it.lo <= o.hi + tol && it.hi >= o.lo - tol,
      );
      if (m) {
        const wA = m.hi - m.lo;
        const wB = it.hi - it.lo;
        m.fixed = (m.fixed * wA + it.fixed * wB) / Math.max(1, wA + wB);
        m.lo = Math.min(m.lo, it.lo);
        m.hi = Math.max(m.hi, it.hi);
        m.thickness = Math.max(m.thickness, it.thickness);
        m.confidence = Math.max(m.confidence, it.confidence);
        m.across = [Math.min(m.across[0], it.across[0]), Math.max(m.across[1], it.across[1])];
        m.spanned ||= it.spanned;
      } else merged.push({ ...it, across: [...it.across] });
    }
    return merged.map((m) => ({
      a: (isH ? [m.lo, m.fixed] : [m.fixed, m.lo]) as Point,
      b: (isH ? [m.hi, m.fixed] : [m.fixed, m.hi]) as Point,
      thickness: m.thickness,
      confidence: m.confidence,
      ...(m.spanned ? { span: m.across[1] - m.across[0] } : {}),
    }));
  };
  return [
    ...mergeAxis(segs.filter(horiz), true),
    ...mergeAxis(segs.filter(vert), false),
    ...others,
  ];
}
