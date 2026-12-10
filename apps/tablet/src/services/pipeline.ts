/**
 * Orchestration du traitement d'un niveau côté application :
 * fichier → image source stockée → coins → redressement → prétraitements →
 * détection → conversion en mètres. Les textes du plan ne sont pas lus (ADR 0022).
 *
 * N'utilise que l'API publique de @reperage/plan-engine et les types de
 * @reperage/plan-schema. Toutes les étapes sont chronométrées.
 */
import {
  DEFAULT_PREPROCESS,
  pixelsToMeters,
  translateElements,
  type PreprocessOptions,
  type Quad,
  type RasterImage,
  type StepTiming,
} from "@reperage/plan-engine";
import {
  createEngine,
  decodeImage,
  getPdfPageCount,
  isPdf,
  rasterToBlob,
  renderPdfPage,
  setPdfWorkerSrc,
  type PlanEngine,
} from "@reperage/plan-engine/browser";
import {
  newId,
  type Level,
  type Matrix3,
  type Point,
  type SourceImage,
} from "@reperage/plan-schema";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { DETECTED_KINDS, mergeDetections } from "../domain/editing";
import { putImage } from "./db";

setPdfWorkerSrc(pdfWorkerUrl);

/** Côté max de l'image de travail (coins) et de l'image redressée (analyse). */
export const WORK_MAX_SIDE = 3000;
export const RECTIFIED_MAX_SIDE = 2000;

let engine: PlanEngine | null = null;

export function getEngine(): PlanEngine {
  engine ??= createEngine();
  return engine;
}

/** Préchauffe OpenCV dans le worker dès l'ouverture de l'application. */
export async function warmUp(): Promise<number> {
  return (await getEngine().init()).ms;
}

/** Image source importée, gardée en mémoire le temps du traitement. */
export type ImportedSource = {
  imageId: string;
  fileName: string;
  pdfPage?: number;
  /** Image de travail (réduite). */
  raster: RasterImage;
  originalWidth: number;
  originalHeight: number;
  /** Facteur original → travail (≤ 1). */
  factor: number;
};

export async function pdfPageCount(file: File): Promise<number> {
  return getPdfPageCount(file);
}

export { isPdf };

export async function importFile(
  file: File,
  pdfPage = 1,
): Promise<{ source: ImportedSource; timings: StepTiming[] }> {
  const t0 = performance.now();
  const imageId = newId();
  let raster: RasterImage;
  let originalWidth: number;
  let originalHeight: number;
  if (isPdf(file)) {
    raster = await renderPdfPage(file, pdfPage, WORK_MAX_SIDE);
    originalWidth = raster.width;
    originalHeight = raster.height;
    await putImage(imageId, await rasterToBlob(raster, "image/png"), "source");
  } else {
    const bitmap = await createImageBitmap(file);
    originalWidth = bitmap.width;
    originalHeight = bitmap.height;
    bitmap.close();
    raster = await decodeImage(file, WORK_MAX_SIDE);
    await putImage(imageId, file, "source");
  }
  const source: ImportedSource = {
    imageId,
    fileName: file.name,
    ...(isPdf(file) ? { pdfPage } : {}),
    raster,
    originalWidth,
    originalHeight,
    factor: raster.width / originalWidth,
  };
  return { source, timings: [{ step: "decode", ms: Math.round(performance.now() - t0) }] };
}

/** Recharge l'image source d'un niveau existant (après redémarrage de l'app). */
export async function reloadSource(level: Level, blob: Blob): Promise<ImportedSource> {
  const raster = await decodeImage(blob, WORK_MAX_SIDE);
  const src = level.source!;
  return {
    imageId: src.imageId,
    fileName: src.fileName ?? "image",
    ...(src.pdfPage ? { pdfPage: src.pdfPage } : {}),
    raster,
    originalWidth: src.width,
    originalHeight: src.height,
    factor: raster.width / src.width,
  };
}

export async function detectCorners(source: ImportedSource) {
  return getEngine().detectCorners(source.raster);
}

/** Coins en px de l'image ORIGINALE ↔ image de travail. */
export const toWorkCorners = (q: Quad, k: number) => q.map(([x, y]) => [x * k, y * k]) as Quad;
export const toOriginalCorners = (q: Quad, k: number) => q.map(([x, y]) => [x / k, y / k]) as Quad;

export type ProcessResult = {
  level: Level;
  rectified: RasterImage;
  preprocessed: RasterImage;
  /** Zone du dessin dans l'image redressée, si isolée. */
  zone?: [number, number, number, number] | undefined;
  timings: StepTiming[];
};

/**
 * Redresse, prétraite et analyse un niveau. `corners` en px de l'image de
 * travail. Les détections auto précédentes sont remplacées ; le travail
 * manuel et confirmé est conservé.
 */
export async function processLevel(
  level: Level,
  source: ImportedSource,
  corners: Quad,
  options: PreprocessOptions = DEFAULT_PREPROCESS,
  onStage?: (stage: string) => void,
): Promise<ProcessResult> {
  const eng = getEngine();
  const timings: StepTiming[] = [];
  onStage?.("Redressement…");
  // Copie : le buffer est transféré au worker.
  const work = { ...source.raster, data: new Uint8ClampedArray(source.raster.data) };
  const rect = await eng.rectify(work, corners, RECTIFIED_MAX_SIDE);
  timings.push(...rect.timings);
  const rectified = { ...rect.image, data: new Uint8ClampedArray(rect.image.data) };

  onStage?.("Prétraitements…");
  const pre = await eng.preprocess(rect.image, options);
  timings.push(...pre.timings);
  const preprocessed = { ...pre.image, data: new Uint8ClampedArray(pre.image.data) };

  onStage?.("Détection des murs, portes, issues et équipements…");
  const analysis = await eng.analyze(pre.image);
  timings.push(...analysis.timings);

  // Homographie depuis l'image ORIGINALE : H · diag(k, k, 1).
  const k = source.factor;
  const h = rect.homography;
  const homography = [
    h[0] * k,
    h[1] * k,
    h[2],
    h[3] * k,
    h[4] * k,
    h[5],
    h[6] * k,
    h[7] * k,
    h[8],
  ] as Matrix3;

  const t0 = performance.now();
  const rectifiedImageId = level.source?.rectifiedImageId ?? newId();
  await putImage(rectifiedImageId, await rasterToBlob(rectified, "image/jpeg", 0.85), "rectified");
  timings.push({ step: "store", ms: Math.round(performance.now() - t0) });

  const sourceInfo: SourceImage = {
    imageId: source.imageId,
    fileName: source.fileName,
    ...(source.pdfPage ? { pdfPage: source.pdfPage } : {}),
    width: source.originalWidth,
    height: source.originalHeight,
    corners: toOriginalCorners(corners, k) as Point[],
    homography,
    rectifiedImageId,
    rectifiedWidth: rectified.width,
    rectifiedHeight: rectified.height,
    preprocessing: options as unknown as Record<string, unknown>,
  };
  const mpp = level.scale.metersPerPixel;
  const detected = pixelsToMeters(translateElements(analysis.elements, pre.offset), mpp);
  // Les détections « auto » précédentes de ces types sont remplacées (portes comprises :
  // sinon chaque nouvelle analyse les dupliquerait) ; les éléments confirmés ou manuels restent.
  const merged = mergeDetections({ ...level, source: sourceInfo }, detected, DETECTED_KINDS);
  const [dx, dy] = pre.offset;
  const z = analysis.zone;
  const zone: ProcessResult["zone"] = z && [z[0] + dx, z[1] + dy, z[2], z[3]];
  return { level: merged, rectified, preprocessed, zone, timings };
}

/** Aperçu des prétraitements (avant/après) sans analyse. */
export async function previewPreprocess(rectified: RasterImage, options: PreprocessOptions) {
  const copy = { ...rectified, data: new Uint8ClampedArray(rectified.data) };
  return getEngine().preprocess(copy, options);
}
