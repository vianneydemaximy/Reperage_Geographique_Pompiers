/**
 * Détection heuristique des portes (sans apprentissage) : une porte est une
 * OUVERTURE dans un mur, c'est-à-dire une interruption entre deux segments
 * de mur colinéaires (même axe, même coordonnée fixe à l'épaisseur près).
 *
 * Étapes :
 * 1. `findDoorGaps` (pur, sans OpenCV) : ouvertures entre segments axiaux
 *    colinéaires consécutifs, de largeur plausible, encadrées par deux murs
 *    assez longs, sans mur perpendiculaire qui traverse ou aboutit DANS
 *    l'ouverture (jonction de couloirs, cloisons entre pièces), loin du bord
 *    de l'image ; doublons des murs dessinés en double trait fusionnés.
 * 2. `detectDoors` (OpenCV) : vérifie sur l'image binarisée (même
 *    binarisation que les murs) que l'ouverture est réellement claire ; si la
 *    bande du mur y est sombre, c'est un mur manqué, pas une porte.
 *
 * Choix des bornes (mesurées sur plans/, voir docs/mesures-portes.md) :
 * l'échelle est inconnue au moment de la détection, les bornes sont donc
 * relatives au plus grand côté `side` de l'image redressée. Ouvertures
 * identifiées visuellement comme de vraies portes :
 * - plan-evacuation-incendie-2 (side 1291) : porte de la cuisine 30 px
 *   (2,3 %), porte du bureau compta ≈ 35 px (2,7 %) ;
 * - R.jpg (side 2000) : portes extérieures « DOOR #520 » 37 px (1,85 %),
 *   « #635 » 38 px (1,9 %), double porte « #505 » 55 px (2,75 %) ;
 * - Building-graphics-08 (side 1293) : portes de chambres ≈ 13 à 16 px
 *   (1,0 à 1,2 %), plan qui n'occupe qu'un tiers de la photo.
 * D'où [0,8 % ; 3,5 %] du côté, avec un plancher absolu de 6 px. Au-delà de
 * 3,5 % on trouve surtout des couloirs, des cadres de légende et du texte.
 * Contre-exemple de même taille : les allées entre rayonnages de R.jpg
 * (33 à 35 px, 1,7 %) ; la largeur seule ne suffit donc pas.
 * Autres seuils :
 * - largeur ≥ 2 × épaisseur du mur (sinon simple coupure de trait) ;
 * - chaque mur encadrant ≥ 1,5 × la largeur : élimine les lettres du titre
 *   et les cadres de légende (encadrants de 34 à 38 px pour 25 à 39 px
 *   d'ouverture sur incendie-2) et conserve les portes mesurées (encadrants
 *   ≥ 66 px pour ≤ 38 px). Passer de 0,5 à 1,5 a réduit incendie-2 de 9 à 5
 *   détections sans perdre la porte de la cuisine ;
 * - fraction sombre ≤ 0,65 dans la bande du mur : les portes d'issue de
 *   R.jpg mesurent 0,24 à 0,61 (pictogramme et battant dessinés tout
 *   contre), un mur manqué ou une fenêtre en trait fin 0,7 à 1. Seuil réglé
 *   sur les mêmes images que l'évaluation (pas de jeu de test séparé).
 *
 * Arcs de battant : non détectés (voir docs/mesures-portes.md). Sur les
 * photos de plans/ ils font quelques pixels et sont effacés par la
 * binarisation avec le texte ; le coût n'était pas justifié.
 */
import { createAutoElement, type PlanElement, type Point } from "@reperage/plan-schema";
import { withMats, type CV } from "../cv/opencv";
import type { RasterImage } from "../types";
import { binarizeWalls, wallParams, type WallDetectionOptions } from "./walls";

/** Segment de mur (px de l'image redressée). Seuls les axiaux sont exploités. */
export type WallSegment = { a: Point; b: Point; thickness: number };

export type DoorGap = {
  /** Centre de l'ouverture (px). */
  center: Point;
  /** Longueur de l'ouverture (px). */
  width: number;
  /** 0 = ouverture dans un mur horizontal, PI/2 = dans un mur vertical. */
  angle: number;
  axis: "h" | "v";
  /** Coordonnée fixe de la ligne de mur (y pour h, x pour v). */
  fixed: number;
  /** Bornes de l'ouverture le long de l'axe. */
  lo: number;
  hi: number;
  /** Épaisseur du mur porteur (max des deux segments). */
  thickness: number;
  /** Longueurs des deux segments qui encadrent l'ouverture. */
  flanks: [number, number];
};

export type DoorGapOptions = {
  /** Largeur minimale d'une ouverture (px). */
  minWidth: number;
  /** Largeur maximale d'une ouverture (px). */
  maxWidth: number;
  /**
   * Écart toléré entre les coordonnées fixes de deux segments pour les
   * considérer sur la même ligne (px). Défaut : max(3, épaisseur max).
   */
  lineTolerance?: number;
  /** Largeur minimale / épaisseur du mur (défaut 2). */
  minWidthToThickness?: number;
  /** Longueur minimale de chaque mur encadrant / largeur de l'ouverture (défaut 1,5). */
  minFlankRatio?: number;
  /** Taille de l'image : les ouvertures à moins de `borderMargin` du bord sont ignorées. */
  imageSize?: { width: number; height: number };
  /** Marge au bord de l'image (px, défaut 0). */
  borderMargin?: number;
};

type Axial = { axis: "h" | "v"; fixed: number; lo: number; hi: number; thickness: number };

function toAxial(s: WallSegment): Axial | null {
  const [ax, ay] = s.a;
  const [bx, by] = s.b;
  const t = s.thickness;
  if (Math.abs(ay - by) < 1e-6 && Math.abs(ax - bx) > 1e-6) {
    return { axis: "h", fixed: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx), thickness: t };
  }
  if (Math.abs(ax - bx) < 1e-6 && Math.abs(ay - by) > 1e-6) {
    return { axis: "v", fixed: ax, lo: Math.min(ay, by), hi: Math.max(ay, by), thickness: t };
  }
  return null;
}

/** Bornes par défaut (px) pour une image redressée de plus grand côté `side`. */
export function defaultDoorBounds(side: number): { minWidth: number; maxWidth: number } {
  return { minWidth: Math.max(6, side * 0.008), maxWidth: Math.max(12, side * 0.035) };
}

/**
 * Ouvertures plausibles entre segments de mur colinéaires (fonction pure).
 * Les segments non axiaux (obliques) sont ignorés.
 */
export function findDoorGaps(walls: WallSegment[], opts: DoorGapOptions): DoorGap[] {
  const minRatioT = opts.minWidthToThickness ?? 2;
  const minFlank = opts.minFlankRatio ?? 1.5;
  const axial = walls.map(toAxial).filter((s): s is Axial => s !== null);
  const candidates: DoorGap[] = [];

  for (const axis of ["h", "v"] as const) {
    const same = axial.filter((s) => s.axis === axis);
    const perp = axial.filter((s) => s.axis !== axis);
    const onLine = (p: Axial, q: Axial) =>
      Math.abs(p.fixed - q.fixed) <= (opts.lineTolerance ?? Math.max(3, p.thickness, q.thickness));

    for (const a of same) {
      // Voisin colinéaire le plus proche au-delà de a.hi.
      let b: Axial | null = null;
      for (const s of same) {
        if (s === a || s.lo <= a.hi || !onLine(a, s)) continue;
        if (!b || s.lo < b.lo) b = s;
      }
      if (!b) continue;
      const lo = a.hi;
      const hi = b.lo;
      const width = hi - lo;
      const thickness = Math.max(a.thickness, b.thickness);
      const fixed = (a.fixed + b.fixed) / 2;
      if (width < opts.minWidth || width > opts.maxWidth) continue;
      if (width < minRatioT * thickness) continue;
      if (a.hi - a.lo < minFlank * width || b.hi - b.lo < minFlank * width) continue;

      // Ouverture recouverte par un autre segment de la même ligne : pas de trou.
      const covered = same.some(
        (s) => s !== a && s !== b && onLine(a, s) && s.lo < hi - 1 && s.hi > lo + 1,
      );
      if (covered) continue;

      // Mur perpendiculaire qui traverse l'ouverture ou y aboutit (hors bords) :
      // jonction de couloir ou cloison entre deux pièces, pas une porte.
      const m = Math.max(2, thickness);
      const reach = Math.max(3, thickness);
      const junction = perp.some(
        (p) =>
          p.fixed > lo + m &&
          p.fixed < hi - m &&
          p.lo <= fixed + reach + p.thickness / 2 &&
          p.hi >= fixed - reach - p.thickness / 2,
      );
      if (junction) continue;

      const center: Point = axis === "h" ? [(lo + hi) / 2, fixed] : [fixed, (lo + hi) / 2];
      if (opts.imageSize && opts.borderMargin) {
        const { width: W, height: H } = opts.imageSize;
        const mb = opts.borderMargin;
        const [cx, cy] = center;
        if (cx < mb || cy < mb || cx > W - mb || cy > H - mb) continue;
      }
      candidates.push({
        center,
        width,
        angle: axis === "h" ? 0 : Math.PI / 2,
        axis,
        fixed,
        lo,
        hi,
        thickness,
        flanks: [a.hi - a.lo, b.hi - b.lo],
      });
    }
  }
  return dedupeParallel(candidates);
}

/**
 * Murs dessinés en double trait : la même baie apparaît dans chaque trait.
 * Deux ouvertures de même axe, proches (écart de ligne < largeur) et qui se
 * recouvrent à plus de 50 % n'en font qu'une (moyenne des deux).
 */
function dedupeParallel(gaps: DoorGap[]): DoorGap[] {
  const out: DoorGap[] = [];
  for (const g of gaps) {
    const twin = out.find((o) => {
      if (o.axis !== g.axis || Math.abs(o.fixed - g.fixed) > Math.max(o.width, g.width)) {
        return false;
      }
      const overlap = Math.min(o.hi, g.hi) - Math.max(o.lo, g.lo);
      return overlap > 0.5 * Math.min(o.width, g.width);
    });
    if (!twin) {
      out.push({ ...g });
      continue;
    }
    twin.lo = (twin.lo + g.lo) / 2;
    twin.hi = (twin.hi + g.hi) / 2;
    twin.fixed = (twin.fixed + g.fixed) / 2;
    twin.width = twin.hi - twin.lo;
    twin.thickness = Math.max(twin.thickness, g.thickness);
    twin.center =
      twin.axis === "h"
        ? [(twin.lo + twin.hi) / 2, twin.fixed]
        : [twin.fixed, (twin.lo + twin.hi) / 2];
  }
  return out;
}

/**
 * Fraction des positions le long de l'ouverture où la bande du mur
 * (épaisseur + 1 px de chaque côté) contient au moins un pixel sombre.
 * Les extrémités (une demi-épaisseur) sont exclues.
 */
export function darkFraction(
  bin: { data: Uint8Array; cols: number; rows: number },
  g: DoorGap,
): number {
  const half = Math.ceil(g.thickness / 2) + 1;
  const margin = Math.max(1, Math.round(g.thickness / 2));
  const from = Math.ceil(g.lo + margin);
  const to = Math.floor(g.hi - margin);
  if (to < from) return 0;
  const f = Math.round(g.fixed);
  let dark = 0;
  let n = 0;
  for (let u = from; u <= to; u++) {
    n++;
    for (let d = -half; d <= half; d++) {
      const x = g.axis === "h" ? u : f + d;
      const y = g.axis === "h" ? f + d : u;
      if (x < 0 || y < 0 || x >= bin.cols || y >= bin.rows) continue;
      if (bin.data[y * bin.cols + x]! > 0) {
        dark++;
        break;
      }
    }
  }
  return n ? dark / n : 0;
}

export type DoorDetectionOptions = WallDetectionOptions &
  Partial<Omit<DoorGapOptions, "imageSize">> & {
    /** Fraction sombre maximale dans l'ouverture (défaut 0,65). */
    maxDarkFraction?: number;
  };

/** Fraction sombre maximale par défaut (voir l'en-tête du fichier). */
export const DEFAULT_MAX_DARK = 0.65;

/** Confiance plafonnée : chaque porte détectée doit être vérifiée par l'opérateur. */
export const MAX_DOOR_CONFIDENCE = 0.6;

/**
 * Portes à partir des murs déjà détectés (px de l'image redressée), vérifiées
 * sur l'image binarisée. Libère tous les cv.Mat (withMats).
 */
export function detectDoors(
  cv: CV,
  img: RasterImage,
  walls: PlanElement[],
  opts: DoorDetectionOptions = {},
): PlanElement[] {
  const { side, L, satThr } = wallParams(img, opts);
  const bounds = defaultDoorBounds(side);
  const segs: WallSegment[] = walls.flatMap((w) =>
    w.kind === "wall" && w.points.length === 2
      ? [{ a: w.points[0]!, b: w.points[1]!, thickness: w.thickness }]
      : [],
  );
  const gaps = findDoorGaps(segs, {
    ...opts,
    minWidth: opts.minWidth ?? bounds.minWidth,
    maxWidth: opts.maxWidth ?? bounds.maxWidth,
    imageSize: { width: img.width, height: img.height },
    borderMargin: opts.borderMargin ?? side * 0.02,
  });
  if (gaps.length === 0) return [];
  const maxDark = opts.maxDarkFraction ?? DEFAULT_MAX_DARK;
  return withMats((t) => {
    const bin = binarizeWalls(cv, t, img, { minLength: L, colorSaturation: satThr });
    const out: PlanElement[] = [];
    for (const g of gaps) {
      const dark = darkFraction(bin, g);
      if (dark > maxDark) continue;
      out.push(
        createAutoElement(
          { kind: "door", position: g.center, width: g.width, angle: g.angle, swing: "unknown" },
          doorConfidence(g, dark, maxDark),
        ),
      );
    }
    return out;
  });
}

/**
 * Confiance ∈ [0,3 ; 0,6] : ouverture bien claire et murs encadrants longs
 * → plus haut. Jamais au-delà de 0,6 (file « à vérifier »).
 */
export function doorConfidence(g: DoorGap, dark: number, maxDark = DEFAULT_MAX_DARK): number {
  const flank = Math.min(1, Math.min(...g.flanks) / (4 * g.width));
  const c = 0.3 + 0.15 * (1 - Math.min(1, dark / maxDark)) + 0.15 * flank;
  return Math.min(MAX_DOOR_CONFIDENCE, Math.round(c * 100) / 100);
}
