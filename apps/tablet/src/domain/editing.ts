/**
 * Logique d'édition (pure) : outils, création d'éléments à partir des points
 * saisis, sélection, déplacement, étalonnage. Aucune dépendance React.
 */
import {
  createManualElement,
  distance,
  distanceToElement,
  mapElementPoints,
  rescaleLevel,
  scaleElement,
  type Building,
  type Door,
  type ElementKind,
  type EquipmentType,
  type Level,
  type PlanElement,
  type Point,
  type Scale,
} from "@reperage/plan-schema";

export type ToolId =
  | "select"
  | "pan"
  | "wall"
  | "door"
  | "emergencyExit"
  | "equipment"
  | "room"
  | "stair"
  | "route"
  | "label"
  | "calibrate"
  | "doorScale"
  | "entrance"
  | "entranceHeading";

/** Nombre de points nécessaires (null = polyligne/polygone libre, terminée par l'utilisateur). */
export const TOOL_POINTS: Record<ToolId, number | null> = {
  select: 0,
  pan: 0,
  wall: null,
  door: 2,
  emergencyExit: 1,
  equipment: 1,
  room: null,
  stair: null,
  route: null,
  label: 1,
  calibrate: 2,
  doorScale: 2,
  entrance: 1,
  entranceHeading: 1,
};

/** Minimum de points pour terminer un tracé libre. */
export const MIN_FREE_POINTS: Partial<Record<ToolId, number>> = {
  wall: 2,
  route: 2,
  room: 3,
  stair: 3,
};

export const TOOL_LABELS_FR: Record<ToolId, string> = {
  select: "Sélection",
  pan: "Déplacer la vue",
  wall: "Mur",
  door: "Porte",
  emergencyExit: "Issue de secours",
  equipment: "Équipement",
  room: "Pièce",
  stair: "Escalier",
  route: "Cheminement",
  label: "Texte",
  calibrate: "Étalonner l'échelle",
  doorScale: "Échelle par porte",
  entrance: "Entrée de référence",
  entranceHeading: "Direction d'entrée",
};

export const TOOL_HINTS_FR: Record<ToolId, string> = {
  select: "Touchez un élément pour le sélectionner, faites-le glisser pour le déplacer.",
  pan: "Faites glisser pour déplacer la vue.",
  wall: "Touchez les points du mur, puis « Terminer ».",
  door: "Touchez les deux montants de la porte.",
  emergencyExit: "Touchez l'emplacement de l'issue.",
  equipment: "Choisissez le type, puis touchez son emplacement.",
  room: "Touchez les coins de la pièce, puis « Terminer ».",
  stair: "Touchez les coins de l'escalier, puis « Terminer ».",
  route: "Touchez les points du cheminement, puis « Terminer ».",
  label: "Touchez l'emplacement du texte.",
  calibrate: "Touchez deux points dont vous connaissez la distance réelle.",
  doorScale: "Touchez le bord gauche puis le bord droit d'une porte (porte standard : 90 cm).",
  entrance: "Touchez la porte ou l'issue par laquelle arrivent les secours.",
  entranceHeading: "Touchez un point à l'intérieur, dans la direction où le pompier entre.",
};

export type ToolOptions = {
  equipmentType: EquipmentType;
  wallThickness: number;
  doorWidthDefault: number;
};

export const DEFAULT_TOOL_OPTIONS: ToolOptions = {
  equipmentType: "fireExtinguisher",
  wallThickness: 0.2,
  doorWidthDefault: 0.9,
};

/**
 * Construit l'élément correspondant aux points saisis. `text` est requis pour
 * l'outil Texte (et optionnel pour Pièce). Renvoie null si incomplet.
 */
export function buildElement(
  tool: ToolId,
  points: Point[],
  opts: ToolOptions,
  text?: string,
): PlanElement | null {
  const p0 = points[0];
  switch (tool) {
    case "wall":
      return points.length >= 2
        ? createManualElement({ kind: "wall", points, thickness: opts.wallThickness })
        : null;
    case "door": {
      if (points.length < 2) return null;
      const [a, b] = points as [Point, Point];
      return createManualElement({
        kind: "door",
        position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        width: Math.max(0.3, distance(a, b)),
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
        swing: "unknown",
      });
    }
    case "emergencyExit":
      return p0
        ? createManualElement({ kind: "emergencyExit", position: p0, angle: 0, isFinal: false })
        : null;
    case "equipment":
      return p0
        ? createManualElement({
            kind: "equipment",
            equipmentType: opts.equipmentType,
            position: p0,
          })
        : null;
    case "label":
      return p0 && text ? createManualElement({ kind: "label", position: p0, text }) : null;
    case "room":
      return points.length >= 3
        ? createManualElement({ kind: "room", polygon: points, ...(text ? { name: text } : {}) })
        : null;
    case "stair":
      return points.length >= 3
        ? createManualElement({ kind: "stair", polygon: points, connectsLevelIds: [] })
        : null;
    case "route":
      return points.length >= 2
        ? createManualElement({ kind: "evacuationRoute", path: points, alternate: false })
        : null;
    default:
      return null;
  }
}

/**
 * Élément le plus proche du point (mètres) dans la tolérance, en privilégiant
 * les symboles ponctuels puis les traits, enfin les surfaces.
 */
export function hitTest(
  elements: PlanElement[],
  p: Point,
  tolerance: number,
  visible: (el: PlanElement) => boolean = () => true,
): PlanElement | null {
  const priority: Record<ElementKind, number> = {
    equipment: 0,
    emergencyExit: 0,
    label: 1,
    door: 1,
    wall: 2,
    evacuationRoute: 3,
    stair: 3,
    elevator: 3,
    room: 4,
  };
  let best: { el: PlanElement; score: number } | null = null;
  for (const el of elements) {
    if (!visible(el)) continue;
    const d = distanceToElement(p, el);
    if (d > tolerance) continue;
    const score = priority[el.kind] * tolerance * 2 + d;
    if (!best || score < best.score) best = { el, score };
  }
  return best?.el ?? null;
}

/** Translation d'un élément ; une modification manuelle confirme l'élément. */
export function moveElement(el: PlanElement, dx: number, dy: number): PlanElement {
  return confirm(mapElementPoints(el, ([x, y]) => [x + dx, y + dy]));
}

/** Un élément auto vérifié par l'utilisateur passe au statut « confirmed ». */
export function confirm(el: PlanElement): PlanElement {
  return el.status === "auto" ? { ...el, status: "confirmed" } : el;
}

/** Largeur d'une porte standard (m) : base de l'échelle « par porte » (EF-P5). */
export const STANDARD_DOOR_WIDTH = 0.9;

/**
 * Incertitude minimale d'une échelle déduite d'une porte : les portes réelles
 * vont de 73 à 93 cm (cahier des charges ENF-9, erreur d'environ 10 % acceptée).
 */
export const DOOR_SCALE_UNCERTAINTY = 0.1;

export type CalibrationOptions = {
  /** `manual` (distance mesurée) ou `doorWidth` (porte supposée standard). */
  method?: "manual" | "doorWidth";
  /** Incertitude minimale (ex. 0,1 pour une porte). */
  minUncertainty?: number;
};

/**
 * Étalonnage à deux points : deux points (mètres, échelle actuelle) et la
 * distance réelle. Renvoie le niveau ré-échelonné avec méthode et incertitude.
 * Incertitude : ±2 px de pointage aux deux extrémités + 1 % de saisie, au
 * moins `minUncertainty` (porte : ±10 %).
 */
export function calibrateLevel(
  level: Level,
  a: Point,
  b: Point,
  realDistance: number,
  opts: CalibrationOptions = {},
): Level {
  const mpp = level.scale.metersPerPixel;
  const pixels = distance(a, b) / mpp;
  if (pixels < 1 || !(realDistance > 0))
    throw new Error("Étalonnage impossible : points trop proches");
  const newMpp = realDistance / pixels;
  const scale: Scale = {
    metersPerPixel: newMpp,
    method: opts.method ?? "manual",
    uncertainty: Math.min(1, Math.max(opts.minUncertainty ?? 0, 4 / pixels + 0.01)),
    calibration: {
      p1: [a[0] / mpp, a[1] / mpp],
      p2: [b[0] / mpp, b[1] / mpp],
      distanceMeters: realDistance,
    },
  };
  return rescaleLevel(level, scale);
}

/** Échelle « porte » : les deux montants touchés sont supposés distants de `doorWidth`. */
export function calibrateFromDoor(
  level: Level,
  a: Point,
  b: Point,
  doorWidth = STANDARD_DOOR_WIDTH,
): Level {
  return calibrateLevel(level, a, b, doorWidth, {
    method: "doorWidth",
    minUncertainty: DOOR_SCALE_UNCERTAINTY,
  });
}

export type DoorScaleEstimate = {
  metersPerPixel: number;
  /** Médiane des largeurs de portes en pixels de l'image redressée. */
  medianPixels: number;
  doorCount: number;
  /** Portes utilisées encore « à vérifier » (détection non confirmée). */
  unverifiedCount: number;
  uncertainty: number;
};

/** Incertitude d'une estimation qui inclut des portes non vérifiées (précision ≈ 15 %, A2). */
export const UNVERIFIED_DOOR_SCALE_UNCERTAINTY = 0.3;

const median = (sorted: number[]) => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * Estimation automatique de l'échelle par la médiane des largeurs (px) des
 * portes détectées du niveau, supposées standard (90 cm).
 * - au moins 3 portes confirmées : médiane des confirmées, ±10 % ;
 * - sinon médiane de toutes les portes détectées : ±20 % si elles sont toutes confirmées,
 *   ±30 % dès qu'une porte n'est pas vérifiée (la détection A2 a ≈ 15 % de précision,
 *   docs/mesures-portes.md).
 * Renvoie null s'il n'y a aucune porte exploitable.
 */
export function estimateScaleFromDoors(
  level: Level,
  doorWidth = STANDARD_DOOR_WIDTH,
): DoorScaleEstimate | null {
  const mpp = level.scale.metersPerPixel;
  // Portes DÉTECTÉES seulement (PRD A1) : l'outil manuel borne la largeur à 0,30 m,
  // ce qui fausserait la médiane sur une photo de faible résolution.
  const doors = level.elements
    .filter((e): e is Door => e.kind === "door" && e.source === "auto")
    .map((d) => ({ px: d.width / mpp, confirmed: d.status === "confirmed" }))
    .filter((d) => Number.isFinite(d.px) && d.px >= 2);
  if (doors.length === 0) return null;
  const confirmed = doors.filter((d) => d.confirmed);
  const used = confirmed.length >= 3 ? confirmed : doors;
  const widths = used.map((d) => d.px).sort((x, y) => x - y);
  const unverifiedCount = used.length - used.filter((d) => d.confirmed).length;
  const medianPixels = median(widths);
  return {
    metersPerPixel: doorWidth / medianPixels,
    medianPixels,
    doorCount: used.length,
    unverifiedCount,
    uncertainty:
      unverifiedCount > 0
        ? UNVERIFIED_DOOR_SCALE_UNCERTAINTY
        : used.length >= 3
          ? DOOR_SCALE_UNCERTAINTY
          : 0.2,
  };
}

/** Applique une estimation par les portes au niveau (méthode `doorWidth`). */
export function applyDoorScaleEstimate(level: Level, est: DoorScaleEstimate): Level {
  return rescaleLevel(level, {
    metersPerPixel: est.metersPerPixel,
    method: "doorWidth",
    uncertainty: est.uncertainty,
  });
}

/**
 * Étalonne le niveau `levelId` du bâtiment À JOUR à partir de deux points exprimés en
 * pixels de l'image redressée (indépendants de l'échelle). Les points sont saisis avant
 * la fenêtre de saisie de la distance : entre-temps l'OCR peut avoir modifié le niveau,
 * qu'il ne faut pas écraser avec une copie périmée.
 */
export function calibrateBuildingLevel(
  b: Building,
  levelId: string,
  aPx: Point,
  bPx: Point,
  realDistance: number,
  door: boolean,
): Building {
  const level = b.levels.find((l) => l.id === levelId);
  if (!level) return b;
  const mpp = level.scale.metersPerPixel;
  const a: Point = [aPx[0] * mpp, aPx[1] * mpp];
  const c: Point = [bPx[0] * mpp, bPx[1] * mpp];
  const next = door
    ? calibrateFromDoor(level, a, c, realDistance)
    : calibrateLevel(level, a, c, realDistance);
  return replaceRescaledLevel(b, next);
}

/**
 * Convertit des éléments calculés à l'échelle `fromMpp` vers l'échelle `toMpp` (ex. OCR
 * lancé avant un étalonnage et terminé après).
 */
export function rescaleElementsBetween(
  elements: PlanElement[],
  fromMpp: number,
  toMpp: number,
): PlanElement[] {
  if (fromMpp === toMpp) return elements;
  const factor = toMpp / fromMpp;
  return elements.map((e) => scaleElement(e, factor));
}

/**
 * Remplace un niveau ré-échelonné dans le bâtiment et garde l'entrée de
 * référence cohérente (sa position est en mètres du niveau : elle doit suivre
 * le changement d'échelle, sinon elle « glisse » sur le plan).
 */
export function replaceRescaledLevel(b: Building, next: Level): Building {
  const prev = b.levels.find((l) => l.id === next.id);
  const e = b.referenceEntrance;
  const factor = prev ? next.scale.metersPerPixel / prev.scale.metersPerPixel : 1;
  return {
    ...b,
    levels: b.levels.map((l) => (l.id === next.id ? next : l)),
    ...(e && e.levelId === next.id && factor !== 1
      ? {
          referenceEntrance: {
            ...e,
            position: [e.position[0] * factor, e.position[1] * factor] as Point,
          },
        }
      : {}),
  };
}

/** Éléments à vérifier en priorité : détections auto, confiance croissante. */
export function reviewQueue(elements: PlanElement[], maxConfidence = 1): PlanElement[] {
  return elements
    .filter((e) => e.status === "auto" && e.confidence <= maxConfidence)
    .sort((a, b) => a.confidence - b.confidence);
}

/** Types d'éléments produits par l'analyse (remplacés à chaque nouvelle analyse). */
export const DETECTED_KINDS: ElementKind[] = [
  "wall",
  "door",
  "emergencyExit",
  "evacuationRoute",
  "equipment",
];

/** En deçà, deux éléments de même type désignent le même objet du plan. */
const SAME_PLACE_METERS = 0.6;

/** Remplace les détections auto d'un niveau en conservant le travail manuel/confirmé. */
export function mergeDetections(
  level: Level,
  detected: PlanElement[],
  kinds?: ElementKind[],
): Level {
  const replaced = (e: PlanElement) => e.status === "auto" && (!kinds || kinds.includes(e.kind));
  const kept = level.elements.filter((e) => !replaced(e));
  // Une nouvelle détection posée sur un élément déjà vérifié le doublerait (« ? » par-dessus).
  const known = (d: PlanElement) =>
    "position" in d &&
    kept.some(
      (k) =>
        k.kind === d.kind &&
        "position" in k &&
        distance(k.position, d.position) < SAME_PLACE_METERS,
    );
  return { ...level, elements: [...kept, ...detected.filter((d) => !known(d))] };
}

/**
 * Numéro de la prochaine version validée : strictement supérieur à toutes les versions
 * enregistrées, même si le brouillon vient d'une version restaurée ou d'un « annuler ».
 */
export function nextVersionNumber(current: number, existing: readonly number[]): number {
  return Math.max(current, ...existing) + 1;
}
