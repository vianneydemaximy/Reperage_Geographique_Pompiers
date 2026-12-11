/**
 * Orchestration du traitement d'un niveau côté application :
 * fichier → image source stockée → coins → redressement → prétraitements →
 * détection → conversion en mètres. Les textes du plan ne sont pas lus (ADR 0022).
 *
 * N'utilise que l'API publique de @reperage/plan-engine et les types de
 * @reperage/plan-schema. Toutes les étapes sont chronométrées.
 */
import {
  DEFAULT_ANALYZE,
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
  createAutoElement,
  newId,
  type Level,
  type PlanElement,
  type Matrix3,
  type Point,
  type SourceImage,
} from "@reperage/plan-schema";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { DETECTED_KINDS, mergeDetections } from "../domain/editing";
import {
  applyHomography,
  cutWallsAtDoors,
  doorGap,
  mergeDoors,
  type ReadGeometry,
} from "../domain/planReading";
import { reframeLevel, type Reframed } from "../domain/reframe";
import { putImage } from "./db";

setPdfWorkerSrc(pdfWorkerUrl);

/** Côté max de l'image de travail (coins) et de l'image redressée (analyse). */
export const WORK_MAX_SIDE = 3000;
// Le panneau entier est redressé : de la marge pour que le dessin garde sa définition.
export const RECTIFIED_MAX_SIDE = 2800;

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
  /** Déplacement des positions d'avant le recadrage (`null` : autre photo). */
  move: Reframed["move"];
  /** Zone du dessin dans l'image redressée, si isolée. */
  zone?: [number, number, number, number] | undefined;
  timings: StepTiming[];
};

/**
 * Rectangle du dessin dans l'image prétraitée, ou rien s'il occupe presque toute l'image
 * (pas de légende à écarter).
 */
function drawingZone(
  drawing: Quad,
  h: Matrix3,
  pre: { image: RasterImage; offset: Point },
): [number, number, number, number] | undefined {
  const pts = drawing.map(([x, y]) => {
    const d = h[6] * x + h[7] * y + h[8];
    return [(h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d] as Point;
  });
  const { width, height } = pre.image;
  const margin = Math.max(width, height) * 0.02;
  const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)));
  const xs = pts.map((p) => p[0] - pre.offset[0]);
  const ys = pts.map((p) => p[1] - pre.offset[1]);
  const x0 = clamp(Math.min(...xs) - margin, width);
  const y0 = clamp(Math.min(...ys) - margin, height);
  const w = clamp(Math.max(...xs) + margin, width) - x0;
  const ht = clamp(Math.max(...ys) + margin, height) - y0;
  if (w < 50 || ht < 50 || w * ht > width * height * 0.85) return undefined;
  return [x0, y0, w, ht];
}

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
  drawing?: Quad,
  read?: ReadGeometry,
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
  const zoneInPre = drawing && drawingZone(drawing, rect.homography, pre);
  const analysis = await eng.analyze(
    pre.image,
    zoneInPre ? { ...DEFAULT_ANALYZE, zone: zoneInPre } : DEFAULT_ANALYZE,
  );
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
    preprocessing: {
      ...(options as unknown as Record<string, unknown>),
      // Gardée avec les réglages pour retrouver la légende après réouverture du plan.
      ...(analysis.stairPitch ? { stairPitch: analysis.stairPitch } : {}),
      ...(analysis.zone
        ? {
            drawingZone: [
              analysis.zone[0] + pre.offset[0],
              analysis.zone[1] + pre.offset[1],
              analysis.zone[2],
              analysis.zone[3],
            ],
          }
        : {}),
    },
  };
  const { level: base, move } = reframeLevel(level, sourceInfo);
  const mpp = base.scale.metersPerPixel;
  let elements = translateElements(analysis.elements, pre.offset);
  if (read?.walls.length) elements = withRead(elements, read, rect.homography);
  const detected = pixelsToMeters(elements, mpp);
  // Les détections « auto » précédentes de ces types sont remplacées (portes comprises :
  // sinon chaque nouvelle analyse les dupliquerait) ; les éléments confirmés ou manuels restent.
  const merged = mergeDetections(base, detected, DETECTED_KINDS);
  const [dx, dy] = pre.offset;
  const z = analysis.zone;
  const zone: ProcessResult["zone"] = z && [z[0] + dx, z[1] + dy, z[2], z[3]];
  return { level: merged, rectified, preprocessed, move, zone, timings };
}

/**
 * Remplace les murs détectés par ceux lus par l'IA (ADR 0029), ramenés dans l'image
 * redressée (px), et les ouvre aux portes détectées localement.
 */
function withRead(elements: PlanElement[], read: ReadGeometry, h: Matrix3): PlanElement[] {
  const local = elements.filter((e) => e.kind === "wall");
  const thicknesses = local.map((w) => w.thickness).sort((a, b) => a - b);
  const thin = thicknesses[Math.floor(thicknesses.length / 2)] ?? 4;
  const localDoors = elements.flatMap((e) =>
    e.kind === "door" ? [{ position: e.position, width: e.width, angle: e.angle }] : [],
  );
  const readDoors = read.doors.map((d) =>
    doorGap({ a: applyHomography(h, d.a), b: applyHomography(h, d.b) }),
  );
  const doors = mergeDoors(readDoors, localDoors);
  const doorElements = readDoors.map((d) =>
    createAutoElement({ kind: "door", ...d, swing: "unknown" }, 0.8),
  );
  const projected = read.walls.map((w) => ({
    ...w,
    a: applyHomography(h, w.a),
    b: applyHomography(h, w.b),
  }));
  const walls = cutWallsAtDoors(projected, doors, Math.max(6, thin * 2)).map((w) =>
    createAutoElement(
      { kind: "wall", points: [w.a, w.b], thickness: w.exterior ? thin * 2 : thin },
      0.8,
    ),
  );
  // Portes locales gardées seulement si elles ne doublent pas une porte lue.
  const keptLocal = elements.filter(
    (e) =>
      e.kind !== "wall" &&
      (e.kind !== "door" ||
        doors.some((d) => d.position[0] === e.position[0] && d.position[1] === e.position[1])),
  );
  return [...keptLocal, ...doorElements, ...walls];
}

/** Aperçu des prétraitements (avant/après) sans analyse. */
export async function previewPreprocess(rectified: RasterImage, options: PreprocessOptions) {
  const copy = { ...rectified, data: new Uint8ClampedArray(rectified.data) };
  return getEngine().preprocess(copy, options);
}

/** Image redressée d'un plan rouvert (regroupement des symboles, vignettes). */
export async function loadRectified(blob: Blob): Promise<RasterImage> {
  return decodeImage(blob, RECTIFIED_MAX_SIDE);
}
