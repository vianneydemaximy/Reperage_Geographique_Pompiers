/// <reference lib="webworker" />
/**
 * Web Worker du moteur : tout le calcul OpenCV s'exécute ici, jamais sur le
 * thread de l'interface. Exposé via Comlink (voir browser/client.ts).
 */
import * as Comlink from "comlink";
import { loadOpenCv } from "../cv/opencv";
import { analyze } from "../pipeline";
import { rectify } from "../steps/geometry";
import { detectDrawingCorners } from "../steps/zone";
import { preprocess } from "../steps/preprocess";
import { StepTimer } from "../timing";
import type {
  AnalysisResult,
  AnalyzeOptions,
  CornerDetection,
  PlanEngineApi,
  PreprocessOptions,
  PreprocessResult,
  Quad,
  RasterImage,
  RectifyResult,
} from "../types";

const transferImage = <T extends { image: RasterImage }>(res: T): T =>
  Comlink.transfer(res, [res.image.data.buffer as ArrayBuffer]);

const api: PlanEngineApi = {
  async init() {
    const t0 = performance.now();
    await loadOpenCv();
    return { ms: Math.round(performance.now() - t0) };
  },

  async detectCorners(image: RasterImage): Promise<CornerDetection> {
    const { cv } = await loadOpenCv();
    const timer = new StepTimer();
    const res = timer.measure("corners", () => detectDrawingCorners(cv, image));
    return { ...res, timings: timer.timings };
  },

  async rectify(image: RasterImage, corners: Quad, maxSide?: number): Promise<RectifyResult> {
    const { cv } = await loadOpenCv();
    const timer = new StepTimer();
    const res = timer.measure("rectify", () => rectify(cv, image, corners, maxSide));
    return transferImage({ ...res, timings: timer.timings });
  },

  async preprocess(image: RasterImage, options: PreprocessOptions): Promise<PreprocessResult> {
    const { cv } = await loadOpenCv();
    return transferImage(preprocess(cv, image, options));
  },

  async analyze(image: RasterImage, options?: AnalyzeOptions): Promise<AnalysisResult> {
    const { cv } = await loadOpenCv();
    return analyze(cv, image, options);
  },
};

Comlink.expose(api);
