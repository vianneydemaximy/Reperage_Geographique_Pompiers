/**
 * @reperage/plan-engine — API indépendante de l'environnement (Node ou navigateur).
 * Côté application, utiliser `@reperage/plan-engine/browser` (Web Worker).
 */
export * from "./types";
export { STEP_LABELS_FR, StepTimer } from "./timing";
export {
  analyze,
  translateElements,
  pixelsToMeters,
  metersToPixels,
  runFullPipeline,
} from "./pipeline";
export type { FullPipelineOptions, FullPipelineResult } from "./pipeline";
export { orderQuad, imageQuad, rectifiedSize } from "./steps/geometry";
export { classifyBlob, COLOR_RANGES, pickMarker } from "./steps/colors";
export { mergeCollinear } from "./steps/walls";
export {
  findDoorGaps,
  defaultDoorBounds,
  doorConfidence,
  MAX_DOOR_CONFIDENCE,
} from "./steps/doors";
export type { DoorGap, DoorGapOptions, WallSegment } from "./steps/doors";
export { whiteBalance } from "./steps/preprocess";
export {
  groupSymbols,
  symbolBox,
  symbolPatch,
  patchSimilarity,
  dihedral,
  SAME_SYMBOL,
  SAME_GROUP,
} from "./steps/symbols";
export type { Box } from "./steps/symbols";
export { cleanOcrText, ocrLinesToLabels, findLevelLabel, mergeStackedLines } from "./ocr/labels";
export { MockPlanSource, PlanSourceRegistry } from "./sources/plan-source";
export type {
  PlanSource,
  BuildingQuery,
  FootprintResult,
  IndoorResult,
} from "./sources/plan-source";
export { loadOpenCv } from "./cv/opencv";
