/**
 * Détection par couleur (NF X 08-070 / ISO 7010) sans apprentissage :
 *  - VERT  → issues de secours (pictogrammes compacts) et cheminements (zones allongées/étendues) ;
 *  - ROUGE → matériel incendie (pictogrammes compacts, type à préciser) ;
 *  - BLEU  → pastille « Vous êtes ici » : elle n'est pas un élément du plan, sa position sert
 *            seulement à retirer des murs le trait qui la relie au dessin.
 *
 * Seuils HSV OpenCV (H ∈ [0,180]). Ils supposent une balance des blancs correcte.
 */
import { createAutoElement, type PlanElement, type Point } from "@reperage/plan-schema";
import { matFromRaster, withMats, type CV, type Mat } from "../cv/opencv";
import type { RasterImage } from "../types";

type HsvRange = { lo: [number, number, number]; hi: [number, number, number] };

export const COLOR_RANGES: Record<"green" | "red" | "blue", HsvRange[]> = {
  green: [{ lo: [35, 60, 50], hi: [90, 255, 255] }],
  red: [
    { lo: [0, 75, 60], hi: [10, 255, 255] },
    { lo: [165, 75, 60], hi: [180, 255, 255] },
  ],
  blue: [{ lo: [95, 90, 50], hi: [130, 255, 255] }],
};

export type Blob = {
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  /** Polygone du contour (px). */
  polygon: Point[];
  touchesBorder: boolean;
};

/** Classe un blob de couleur ; logique pure, testable sans OpenCV. */
export function classifyBlob(
  color: "green" | "red" | "blue",
  b: Blob,
  imgSide: number,
): { kind: "exit" | "route" | "equipment" | "marker" | "ignore"; confidence: number } {
  const longSide = Math.max(b.w, b.h);
  const shortSide = Math.max(1, Math.min(b.w, b.h));
  const aspect = longSide / shortSide;
  const fill = b.area / Math.max(1, b.w * b.h);
  const maxPicto = imgSide * 0.05;
  const isCompact = aspect <= 2.6 && fill >= 0.45 && longSide <= maxPicto;

  if (color === "green") {
    if (isCompact) return { kind: "exit", confidence: 0.35 + 0.4 * fill - 0.05 * (aspect - 1) };
    if (b.touchesBorder && longSide > imgSide * 0.3) return { kind: "ignore", confidence: 0 };
    // Cheminement : allongé (ligne, tirets) ou zone étendue (bande).
    if (aspect >= 2.6 || longSide > maxPicto)
      return {
        kind: "route",
        confidence: Math.min(0.8, 0.4 + Math.min(0.4, longSide / (imgSide * 0.5))),
      };
    return { kind: "ignore", confidence: 0 };
  }
  if (color === "red") {
    if (isCompact) return { kind: "equipment", confidence: 0.3 + 0.4 * fill - 0.05 * (aspect - 1) };
    return { kind: "ignore", confidence: 0 };
  }
  if (isCompact) return { kind: "marker", confidence: 0.25 };
  return { kind: "ignore", confidence: 0 };
}

/** Côté d'un coin examiné, en part du cadre. */
const CORNER = 0.18;
/** Part de vert pour qu'un coin appartienne au panneau. */
const CORNER_FILL = 0.5;

/**
 * Un panneau de secours est un carré vert (le dessin blanc est au centre) : ses coins sont verts. Une
 * flèche de circulation (dans les couloirs) laisse les coins de son cadre vides. `mask` : masque
 * du vert, `width` : sa largeur. Pur.
 */
export function isSignPanel(mask: Uint8Array, width: number, b: Shape): boolean {
  const share = (x0: number, y0: number, w: number, h: number) => {
    let on = 0;
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) if (mask[y * width + x]) on++;
    return on / (w * h);
  };
  const cw = Math.max(1, Math.round(b.w * CORNER));
  const ch = Math.max(1, Math.round(b.h * CORNER));
  const corners = [
    share(b.x, b.y, cw, ch),
    share(b.x + b.w - cw, b.y, cw, ch),
    share(b.x, b.y + b.h - ch, cw, ch),
    share(b.x + b.w - cw, b.y + b.h - ch, cw, ch),
  ];
  // Trois coins sur quatre : la photo peut en rogner un (reflet, panneau voisin).
  return corners.filter((v) => v >= CORNER_FILL).length >= 3;
}

/**
 * Pastille « Vous êtes ici » : la plus grande forme bleue compacte, seulement si elle domine
 * nettement les autres. Sur les plans E1, les pictogrammes bleus (sanitaires, PMR) sont de
 * même taille et la pastille est un bandeau : la plus grande forme était un pictogramme, et
 * le retrait du « trait de rappel » effaçait la façade voisine.
 */
export function pickMarker<B extends { area: number }>(blues: B[]): B | null {
  const sorted = [...blues].sort((a, b) => b.area - a.area);
  const [first, second] = sorted;
  if (!first) return null;
  return !second || first.area >= MARKER_DOMINANCE * second.area ? first : null;
}

/** Rapport de surface minimal entre la pastille et la forme bleue suivante. */
const MARKER_DOMINANCE = 1.8;

/** À partir de ce nombre de formes à la suite sur une même ligne, c'est du texte. */
const TEXT_ROW = 5;

type Shape = Pick<Blob, "x" | "y" | "w" | "h">;

/**
 * Écarte les lettres d'un texte en couleur (« PLAN D'ÉVACUATION » en vert), prises sinon pour
 * des issues ou du matériel : des formes posées sur la même ligne de base, presque jointives.
 * Les lettres isolées du même titre (apostrophe, mot court) sont écartées avec leur ligne. Les
 * pictogrammes d'un plan ne se suivent jamais à cinq. Pur.
 */
export function withoutTextRows<T extends Shape>(all: T[]): T[] {
  const rows: T[][] = [];
  for (const b of [...all].sort((a, z) => a.x - z.x)) {
    const row = rows.find((r) => {
      const last = r[r.length - 1]!;
      const h = Math.max(last.h, b.h);
      return (
        Math.min(last.h, b.h) > h * 0.55 &&
        Math.abs(last.y + last.h - (b.y + b.h)) < h * 0.3 &&
        b.x - (last.x + last.w) < h * 0.9
      );
    });
    if (row) row.push(b);
    else rows.push([b]);
  }
  const lines = rows
    .filter((r) => r.length >= TEXT_ROW)
    .map((r) => ({
      left: Math.min(...r.map((b) => b.x)),
      right: Math.max(...r.map((b) => b.x + b.w)),
      top: Math.min(...r.map((b) => b.y)),
      bottom: Math.max(...r.map((b) => b.y + b.h)),
    }));
  return all.filter((b) => {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    return !lines.some((l) => {
      const reach = (l.bottom - l.top) * 3;
      return cy > l.top && cy < l.bottom && cx > l.left - reach && cx < l.right + reach;
    });
  });
}

export function detectColorElements(
  cv: CV,
  img: RasterImage,
): { elements: PlanElement[]; marker?: Point } {
  const side = Math.max(img.width, img.height);
  const minArea = Math.max(25, img.width * img.height * 0.000015);
  const elements: PlanElement[] = [];
  const blues: Blob[] = [];

  withMats((t) => {
    const rgba = t(matFromRaster(cv, img));
    const rgb = t(new cv.Mat());
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    const hsv = t(new cv.Mat());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    for (const color of ["green", "red", "blue"] as const) {
      const mask = t(colorMask(cv, hsv, COLOR_RANGES[color]));
      const kernel = t(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
      cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, kernel);
      for (const b of withoutTextRows(blobs(cv, mask, minArea))) {
        const { kind, confidence } = classifyBlob(color, b, side);
        const center: Point = [b.x + b.w / 2, b.y + b.h / 2];
        if (kind === "exit" && isSignPanel(mask.data as Uint8Array, mask.cols, b))
          elements.push(
            createAutoElement(
              { kind: "emergencyExit", position: center, angle: 0, isFinal: false },
              confidence,
            ),
          );
        else if (kind === "route")
          elements.push(
            createAutoElement(
              { kind: "evacuationRoute", polygon: b.polygon, alternate: false },
              confidence,
            ),
          );
        else if (kind === "equipment")
          elements.push(
            createAutoElement(
              { kind: "equipment", equipmentType: "unknownFire", position: center },
              confidence,
            ),
          );
        else if (kind === "marker") blues.push(b);
      }
    }
  });

  const blue = pickMarker(blues);
  return {
    elements,
    ...(blue ? { marker: [blue.x + blue.w / 2, blue.y + blue.h / 2] as Point } : {}),
  };
}

function colorMask(cv: CV, hsv: Mat, ranges: HsvRange[]): Mat {
  const out = cv.Mat.zeros(hsv.rows, hsv.cols, cv.CV_8U);
  withMats((t) => {
    for (const r of ranges) {
      const lo = t(new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(...r.lo)));
      const hi = t(new cv.Mat(hsv.rows, hsv.cols, hsv.type(), new cv.Scalar(...r.hi)));
      const m = t(new cv.Mat());
      cv.inRange(hsv, lo, hi, m);
      cv.bitwise_or(out, m, out);
    }
  });
  return out;
}

function blobs(cv: CV, mask: Mat, minArea: number): Blob[] {
  return withMats((t) => {
    const contours = t(new cv.MatVector());
    const hierarchy = t(new cv.Mat());
    cv.findContours(mask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    const out: Blob[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area >= minArea) {
        const r = cv.boundingRect(c);
        const approx = new cv.Mat();
        cv.approxPolyDP(c, approx, 2, true);
        const polygon: Point[] = [];
        for (let k = 0; k < approx.rows; k++)
          polygon.push([approx.data32S[k * 2], approx.data32S[k * 2 + 1]]);
        approx.delete();
        if (polygon.length >= 3) {
          out.push({
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            area,
            polygon,
            touchesBorder:
              r.x <= 1 ||
              r.y <= 1 ||
              r.x + r.width >= mask.cols - 1 ||
              r.y + r.height >= mask.rows - 1,
          });
        }
      }
      c.delete();
    }
    return out;
  });
}
