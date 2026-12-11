/**
 * Orchestration du pipeline. Fonctions pures (cv injecté) utilisables dans le
 * Web Worker, dans les tests Node et dans la CLI d'évaluation.
 */
import {
  mapElementPoints,
  scaleElement,
  type PlanElement,
  type Point,
} from "@reperage/plan-schema";
import type { CV } from "./cv/opencv";
import { detectColorElements } from "./steps/colors";
import { detectDoors } from "./steps/doors";
import { focusOnRoutes } from "./steps/focus";
import { corridorPoints } from "./steps/routes";
import { detectStairPitch } from "./steps/stairs";
import { downscale, rectify } from "./steps/geometry";
import { cropRaster, detectDrawingCorners, detectDrawingZone, keepInZone } from "./steps/zone";
import { preprocess } from "./steps/preprocess";
import { detectWalls } from "./steps/walls";
import { leaderLines } from "./steps/wall-clean";
import { StepTimer } from "./timing";
import {
  DEFAULT_ANALYZE,
  DEFAULT_PREPROCESS,
  type AnalysisResult,
  type AnalyzeOptions,
  type PreprocessOptions,
  type Quad,
  type RasterImage,
  type StepTiming,
} from "./types";

export function analyze(
  cv: CV,
  img: RasterImage,
  opts: AnalyzeOptions = DEFAULT_ANALYZE,
): AnalysisResult {
  // Zone imposée (dessin repéré au cadrage) : on n'analyse qu'elle.
  if (opts.zone) {
    const { zone, ...rest } = opts;
    const res = analyze(cv, cropRaster(img, zone), rest);
    return { ...res, elements: translateElements(res.elements, [zone[0], zone[1]]), zone };
  }
  const timer = new StepTimer();
  const elements: PlanElement[] = [];
  if (opts.walls) {
    const wallOpts = { minLength: opts.minWallLength };
    const walls = timer.measure("walls", () => detectWalls(cv, img, wallOpts));
    elements.push(...walls);
    if (opts.doors) {
      elements.push(...timer.measure("doors", () => detectDoors(cv, img, walls, wallOpts)));
    }
  }
  let marker: Point | undefined;
  if (opts.colors) {
    const found = timer.measure("colors", () => detectColorElements(cv, img));
    elements.push(...found.elements);
    marker = found.marker;
  }
  if (marker) removeLeaderLine(elements, marker, Math.max(img.width, img.height));
  const zone = timer.measure("zone", () => detectDrawingZone(cv, img));
  const side = Math.max(img.width, img.height);
  // Sans zone fiable, les cheminements indiquent où est le dessin (légende et consignes écartées).
  const routes = zone ? undefined : corridorPoints(img);
  const inDrawing = zone
    ? keepInZone(elements, zone.rect, side * 0.02)
    : routes
      ? focusOnRoutes(elements, routes, img)
      : elements;
  const stairPitch = opts.walls ? detectStairPitch(cv, img) : undefined;
  const minConf = opts.minConfidence ?? 0;
  return {
    elements: inDrawing.filter((e) => e.confidence >= minConf),
    ...(zone ? { zone: zone.rect } : {}),
    ...(stairPitch ? { stairPitch } : {}),
    timings: timer.timings,
  };
}

/**
 * Retire le trait qui relie la pastille « Vous êtes ici » au plan : il est pris pour un mur
 * (trait sombre, long et droit). En place.
 */
function removeLeaderLine(elements: PlanElement[], marker: Point, side: number): void {
  const walls = elements.flatMap((e, i) =>
    e.kind === "wall" && e.points.length === 2
      ? [{ i, a: e.points[0]!, b: e.points[1]!, thickness: e.thickness, confidence: 0 }]
      : [],
  );
  const drop = leaderLines(walls, marker, side * 0.04);
  const idx = new Set([...drop].map((k) => walls[k]!.i));
  for (let i = elements.length - 1; i >= 0; i--) if (idx.has(i)) elements.splice(i, 1);
}

/** Décale des éléments (px), ex. pour compenser un recadrage. */
export function translateElements(elements: PlanElement[], [dx, dy]: Point): PlanElement[] {
  if (dx === 0 && dy === 0) return elements;
  return elements.map((e) => mapElementPoints(e, ([x, y]) => [x + dx, y + dy]));
}

/** Convertit des éléments en px de l'image redressée vers des mètres. */
export function pixelsToMeters(elements: PlanElement[], metersPerPixel: number): PlanElement[] {
  return elements.map((e) => scaleElement(e, metersPerPixel));
}

export function metersToPixels(elements: PlanElement[], metersPerPixel: number): PlanElement[] {
  return elements.map((e) => scaleElement(e, 1 / metersPerPixel));
}

export type FullPipelineOptions = {
  /** Côté max de l'image analysée (perf. : ≈ 2000 px suffit). */
  maxSide?: number;
  /** Coins imposés (sinon détection automatique). */
  corners?: Quad;
  /** Taille redressée imposée (ex. reprise d'une annotation). */
  preprocess?: PreprocessOptions;
  analyze?: AnalyzeOptions;
};

export type FullPipelineResult = {
  corners: Quad;
  cornerConfidence: number;
  /** Facteur appliqué à l'image source avant détection des coins. */
  sourceFactor: number;
  rectified: RasterImage;
  homography: number[];
  elements: PlanElement[];
  timings: StepTiming[];
  totalMs: number;
};

/**
 * Pipeline complet photo → éléments (px redressés) : réduction, coins,
 * redressement, prétraitements, détection. Les coins renvoyés sont en px de
 * l'image SOURCE d'origine.
 */
export function runFullPipeline(
  cv: CV,
  source: RasterImage,
  opts: FullPipelineOptions = {},
): FullPipelineResult {
  const timer = new StepTimer();
  const maxSide = opts.maxSide ?? 2000;
  // On garde une image de travail un peu plus grande pour le redressement.
  const work = timer.measure("downscale", () => downscale(cv, source, Math.round(maxSide * 1.25)));
  const k = work.factor;

  let corners: Quad;
  let cornerConfidence = 1;
  if (opts.corners) {
    corners = opts.corners;
  } else {
    const det = timer.measure("corners", () => detectDrawingCorners(cv, work.image));
    corners = det.corners.map(([x, y]) => [x / k, y / k]) as Quad;
    cornerConfidence = det.confidence;
  }
  const workCorners = corners.map(([x, y]) => [x * k, y * k]) as Quad;
  const rect = timer.measure("rectify", () => rectify(cv, work.image, workCorners, maxSide));
  // Homographie exprimée depuis l'image SOURCE : H_src = H_work · diag(k, k, 1).
  const h = rect.homography;
  const homography = [h[0] * k, h[1] * k, h[2], h[3] * k, h[4] * k, h[5], h[6] * k, h[7] * k, h[8]];

  const pre = preprocess(cv, rect.image, opts.preprocess ?? DEFAULT_PREPROCESS);
  timer.timings.push(...pre.timings);
  const res = analyze(cv, pre.image, opts.analyze ?? DEFAULT_ANALYZE);
  timer.timings.push(...res.timings);

  return {
    corners,
    cornerConfidence,
    sourceFactor: k,
    rectified: rect.image,
    homography,
    elements: translateElements(res.elements, pre.offset),
    timings: timer.timings,
    totalMs: timer.total(),
  };
}
