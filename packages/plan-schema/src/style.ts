/**
 * Charte graphique partagée entre le rendu de l'application et l'export SVG.
 * Couleurs issues des conventions NF X 08-070 / ISO 7010 : vert = évacuation,
 * rouge = matériel incendie, bleu = « Vous êtes ici ».
 */
import type { ElementKind, EquipmentType } from "./types";

export const PLAN_COLORS = {
  wall: "#1f2937",
  room: "#e5e7eb",
  door: "#92400e",
  emergencyExit: "#008a3e",
  evacuationRoute: "#22c55e",
  stair: "#7c3aed",
  elevator: "#0369a1",
  equipment: "#d4111e",
  label: "#111827",
  youAreHere: "#1d4ed8",
} as const satisfies Record<ElementKind, string>;

/** Libellés français des catégories (interface et légende). */
export const KIND_LABELS_FR: Record<ElementKind, string> = {
  wall: "Murs",
  room: "Pièces",
  door: "Portes",
  emergencyExit: "Issues de secours",
  evacuationRoute: "Cheminements d'évacuation",
  stair: "Escaliers",
  elevator: "Ascenseurs",
  equipment: "Équipements",
  label: "Étiquettes",
  youAreHere: "Vous êtes ici",
};

export const EQUIPMENT_LABELS_FR: Record<EquipmentType, string> = {
  fireExtinguisher: "Extincteur",
  fireHoseReel: "RIA",
  fireLadder: "Échelle incendie",
  fireEquipmentCollection: "Matériel incendie",
  manualCallPoint: "Déclencheur manuel",
  fireEmergencyPhone: "Téléphone d'urgence",
  dryRiser: "Colonne sèche",
  wetRiser: "Colonne humide",
  sprinklerValve: "Vanne sprinkler",
  fireAlarmPanel: "Tableau SSI",
  smokeVent: "Désenfumage",
  gasShutoff: "Coupure gaz",
  electricShutoff: "Coupure électricité",
  waterShutoff: "Coupure eau",
  riskRoom: "Local à risques",
  fireDoor: "Porte coupe-feu",
  firefighterAccess: "Baie accessible",
  assemblyPoint: "Point de rassemblement",
  firstAid: "Premiers secours",
  defibrillator: "Défibrillateur",
  unknownFire: "Matériel incendie (à préciser)",
  unknownSafety: "Signal sécurité (à préciser)",
  other: "Autre",
};

/** Code ISO 7010 usuel par type (quand il existe). */
export const EQUIPMENT_ISO_CODES: Partial<Record<EquipmentType, string>> = {
  fireExtinguisher: "F001",
  fireHoseReel: "F002",
  fireLadder: "F003",
  fireEquipmentCollection: "F004",
  manualCallPoint: "F005",
  fireEmergencyPhone: "F006",
  firstAid: "E003",
  assemblyPoint: "E007",
  defibrillator: "E010",
};

/** Abréviation courte affichée dans le pictogramme simplifié. */
export const EQUIPMENT_SHORT: Record<EquipmentType, string> = {
  fireExtinguisher: "E",
  fireHoseReel: "RIA",
  fireLadder: "Éch",
  fireEquipmentCollection: "MI",
  manualCallPoint: "DM",
  fireEmergencyPhone: "Tél",
  dryRiser: "CS",
  wetRiser: "CH",
  sprinklerValve: "SPK",
  fireAlarmPanel: "SSI",
  smokeVent: "DF",
  gasShutoff: "Gaz",
  electricShutoff: "Élec",
  waterShutoff: "Eau",
  riskRoom: "!",
  fireDoor: "PCF",
  firefighterAccess: "BA",
  assemblyPoint: "PR",
  firstAid: "+",
  defibrillator: "DAE",
  unknownFire: "?",
  unknownSafety: "?",
  other: "•",
};

/** Équipements dont le pictogramme est vert (évacuation / secours). */
export function isSafetyGreen(t: EquipmentType): boolean {
  return (
    t === "assemblyPoint" || t === "firstAid" || t === "defibrillator" || t === "unknownSafety"
  );
}
