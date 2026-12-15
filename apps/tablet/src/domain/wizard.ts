/**
 * Parcours de numérisation d'un niveau : toujours les mêmes cinq étapes, dans le même ordre.
 * Photo → Cadrage → Vérification → Repères → Prêt. Chaque étape pose une seule question.
 */
import { groupSymbols, type RasterImage } from "@reperage/plan-engine";
import {
  EQUIPMENT_SHORT,
  type Building,
  type ElementKind,
  type Level,
  type PlanElement,
  type Point,
} from "@reperage/plan-schema";

export type WizardStep = "photo" | "frame" | "review" | "landmarks" | "done";
/** Étape choisie par l'utilisateur une fois le plan analysé. */
export type EditStep = "review" | "landmarks" | "done";

export const WIZARD_STEPS: { id: WizardStep; label: string }[] = [
  { id: "photo", label: "Photo" },
  { id: "frame", label: "Cadrage" },
  { id: "review", label: "Vérification" },
  { id: "landmarks", label: "Repères" },
  { id: "done", label: "Prêt" },
];

/**
 * Étape courante d'un niveau. `workStage` vient des données de travail en mémoire :
 * « photo » quand l'utilisateur reprend une photo, « corners » pendant le cadrage.
 */
export function wizardStep(
  hasPlan: boolean,
  workStage: "photo" | "corners" | "ready" | undefined,
  editStep: EditStep,
): WizardStep {
  if (workStage === "corners") return "frame";
  if (workStage === "photo" || !hasPlan) return "photo";
  return editStep;
}

export const stepIndex = (s: WizardStep): number => WIZARD_STEPS.findIndex((x) => x.id === s);

/** Symbole repéré sur le plan mais dont le type reste à préciser (« ? »). */
export const isUnidentified = (e: PlanElement): boolean =>
  e.kind === "equipment" && EQUIPMENT_SHORT[e.equipmentType] === "?";

/** Catégories présentées dans la légende de la vérification, dans l'ordre de lecture. */
export const LEGEND_KINDS: ElementKind[] = [
  "wall",
  "door",
  "emergencyExit",
  "evacuationRoute",
  "stair",
  "equipment",
  "label",
];

export type LegendRow = {
  kind: ElementKind;
  count: number;
  /** Détections automatiques pas encore vérifiées. */
  unverified: number;
};

/** Ce que l'analyse a trouvé, par catégorie (catégories vides omises). */
export function legendRows(level: Level): LegendRow[] {
  return LEGEND_KINDS.map((kind) => {
    const els = level.elements.filter((e) => e.kind === kind && !isUnidentified(e));
    return {
      kind,
      count: els.length,
      unverified: els.filter((e) => e.status === "auto").length,
    };
  }).filter((r) => r.count > 0);
}

/** Symboles à identifier, de haut en bas puis de gauche à droite (ordre de lecture). */
export function unidentifiedQueue(level: Level): PlanElement[] {
  return level.elements.filter(isUnidentified).sort((a, b) => {
    const [ax, ay] = a.kind === "equipment" ? a.position : [0, 0];
    const [bx, by] = b.kind === "equipment" ? b.position : [0, 0];
    return Math.round(ay) - Math.round(by) || ax - bx;
  });
}

/**
 * Position d'un point du plan (mètres) dans l'image redressée en mémoire, qui peut avoir
 * été réduite par rapport à la taille enregistrée dans le plan.
 */
export function toRasterPx(level: Level, raster: RasterImage, p: Point): Point {
  const k = level.source ? raster.width / level.source.rectifiedWidth : 1;
  const mpp = level.scale.metersPerPixel;
  return [(p[0] / mpp) * k, (p[1] / mpp) * k];
}

/** Rayon de recherche d'un pictogramme autour de son centre (pixels de l'image redressée). */
export const symbolRadius = (raster: RasterImage): number =>
  Math.max(8, Math.round(Math.max(raster.width, raster.height) * 0.02));

/**
 * Symboles à identifier regroupés par ressemblance (une question par groupe). Sans image
 * redressée en mémoire (plan rouvert), un symbole par groupe, dans l'ordre de lecture.
 */
export function groupUnidentified(level: Level, raster?: RasterImage): string[][] {
  // Calcul lourd, demandé à chaque rendu (zoom, déplacement) : on garde le dernier résultat.
  if (lastGroups?.elements === level.elements && lastGroups.raster === raster)
    return lastGroups.groups;
  const groups = computeGroups(level, raster);
  lastGroups = { elements: level.elements, raster, groups };
  return groups;
}

let lastGroups:
  | { elements: PlanElement[]; raster: RasterImage | undefined; groups: string[][] }
  | undefined;

function computeGroups(level: Level, raster?: RasterImage): string[][] {
  const queue = unidentifiedQueue(level);
  if (!raster || queue.length < 2) return queue.map((e) => [e.id]);
  const centers = queue.map((e) =>
    toRasterPx(level, raster, e.kind === "equipment" ? e.position : [0, 0]),
  );
  return groupSymbols(raster, centers, symbolRadius(raster)).map((g) => g.map((i) => queue[i]!.id));
}

export type Landmarks = {
  /** Échelle réglée (autre que provisoire). */
  scale: boolean;
  /** Entrée des secours placée sur ce niveau. */
  entrance: boolean;
  /** Libellé de l'étage qui porte l'entrée, si ce n'est pas celui-ci. */
  entranceElsewhere?: string | undefined;
};

export function landmarks(building: Building, level: Level): Landmarks {
  return {
    scale: level.scale.method !== "provisional",
    entrance: building.referenceEntrance?.levelId === level.id,
    entranceElsewhere: building.levels.find(
      (l) => l.id !== level.id && l.id === building.referenceEntrance?.levelId,
    )?.label,
  };
}
