/**
 * Types publics du moteur. L'interface utilisateur ne connaît que ces types,
 * l'API `PlanEngine` et les types de @reperage/plan-schema.
 *
 * Convention : toutes les géométries produites par le moteur sont en PIXELS
 * de l'image redressée. La conversion en mètres (échelle) est faite par
 * l'application via `pixelsToMeters()`.
 */
import type { Matrix3, PlanElement, Point } from "@reperage/plan-schema";

/** Image RGBA en mémoire (compatible ImageData, transférable entre threads). */
export type RasterImage = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

/** Quatre coins : haut-gauche, haut-droit, bas-droit, bas-gauche (px). */
export type Quad = [Point, Point, Point, Point];

export type StepTiming = { step: string; ms: number };

export type CornerDetection = {
  corners: Quad;
  /** Coins du dessin seul, à l'intérieur de `corners` (le reste est la légende). */
  drawing?: Quad;
  /** 0 = repli sur les bords de l'image, 1 = quadrilatère net. */
  confidence: number;
  timings: StepTiming[];
};

export type RectifyResult = {
  image: RasterImage;
  /** Homographie image source → image redressée. */
  homography: Matrix3;
  timings: StepTiming[];
};

/** Options des prétraitements ; chaque module est indépendant et désactivable. */
export type PreprocessOptions = {
  /** Balance des blancs « papier blanc » (corrige les dominantes jaunes/bleues). */
  whiteBalance: { enabled: boolean };
  /** Atténuation des reflets (inpainting des zones saturées et peu colorées). */
  glare: { enabled: boolean; threshold: number };
  /** Correction de luminosité/contraste locale (CLAHE sur la luminance). */
  clahe: { enabled: boolean; clipLimit: number; tileGrid: number };
  /** Débruitage préservant les contours (filtre bilatéral). */
  denoise: { enabled: boolean; strength: number };
  /** Accentuation (masque flou). */
  sharpen: { enabled: boolean; amount: number };
  /** Recadrage en px de l'image redressée [x, y, largeur, hauteur]. */
  crop: { enabled: boolean; rect: [number, number, number, number] | null };
  /** Zones masquées (peintes en blanc) : polygones en px de l'image redressée. */
  masks: Point[][];
};

export const DEFAULT_PREPROCESS: PreprocessOptions = {
  whiteBalance: { enabled: true },
  glare: { enabled: false, threshold: 245 },
  clahe: { enabled: true, clipLimit: 2, tileGrid: 8 },
  denoise: { enabled: false, strength: 5 },
  sharpen: { enabled: false, amount: 0.6 },
  crop: { enabled: false, rect: null },
  masks: [],
};

export type PreprocessResult = {
  image: RasterImage;
  /** Décalage introduit par le recadrage (px), à ajouter aux détections. */
  offset: Point;
  timings: StepTiming[];
};

export type AnalyzeOptions = {
  walls: boolean;
  /** Portes = ouvertures entre murs colinéaires (nécessite `walls`). */
  doors: boolean;
  colors: boolean;
  /** Épaisseur minimale d'un trait de mur en px (image redressée). */
  minWallLength?: number;
  /** Seuil de confiance en dessous duquel les détections sont ignorées. */
  minConfidence?: number;
  /** Zone à analyser [x, y, l, h] en px ; le reste (légende, consignes) est ignoré. */
  zone?: [number, number, number, number] | undefined;
};

export const DEFAULT_ANALYZE: AnalyzeOptions = {
  walls: true,
  doors: true,
  colors: true,
  minConfidence: 0.2,
};

export type AnalysisResult = {
  /** Éléments en px de l'image redressée. */
  elements: PlanElement[];
  /** Zone du dessin [x, y, l, h] si elle a pu être isolée (détections hors zone écartées). */
  zone?: [number, number, number, number];
  /** Espacement des marches d'escalier (px), repère de taille réelle. */
  stairPitch?: number;
  timings: StepTiming[];
};

/** Mot ou ligne reconnu par l'OCR (px de l'image passée à l'OCR). */
export type OcrLine = {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  /** Hauteur d'une ligne de texte (différente de la bbox après fusion de lignes). */
  lineHeight?: number;
};

export type OcrResult = { lines: OcrLine[]; timings: StepTiming[] };

/** API exposée par le Web Worker (toutes les méthodes sont asynchrones côté appelant). */
export interface PlanEngineApi {
  /** Charge OpenCV (≈ 1 s) ; idempotent. */
  init(): Promise<{ ms: number }>;
  detectCorners(image: RasterImage): Promise<CornerDetection>;
  rectify(image: RasterImage, corners: Quad, maxSide?: number): Promise<RectifyResult>;
  preprocess(image: RasterImage, options: PreprocessOptions): Promise<PreprocessResult>;
  analyze(image: RasterImage, options?: AnalyzeOptions): Promise<AnalysisResult>;
}
