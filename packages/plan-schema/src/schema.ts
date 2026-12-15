/**
 * Format de données des plans — source de vérité unique.
 *
 * Les schémas Zod servent à la fois :
 *  - aux types TypeScript (via `z.infer`),
 *  - à la validation à l'exécution (import de fichiers, IndexedDB),
 *  - à la génération du JSON Schema versionné (`schema/plan.schema.v0.2.json`).
 *
 * Repère local (voir docs/schema.md) : unités en MÈTRES, origine au coin
 * haut-gauche de l'image redressée du niveau, x vers la droite, y vers le BAS
 * (convention écran). Pas de géoréférencement en v0.2.
 */
import { z } from "zod";

export const SCHEMA_VERSION = "0.2.0" as const;

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const IdSchema = z.string().min(1).describe("Identifiant unique (UUID ou équivalent)");

/** Point [x, y] dans le repère local du niveau (mètres). */
export const PointSchema = z
  .tuple([z.number(), z.number()])
  .describe("Point [x, y] en mètres, repère local du niveau");

export const PolygonSchema = z
  .array(PointSchema)
  .min(3)
  .describe("Polygone fermé implicitement (le dernier point n'est pas répété)");

export const PolylineSchema = z.array(PointSchema).min(2);

export const ElementStatusSchema = z
  .enum(["auto", "confirmed", "manual"])
  .describe(
    "auto = détecté non vérifié, confirmed = vérifié par l'utilisateur, manual = ajouté à la main",
  );

export const ElementSourceSchema = z.enum(["auto", "manual"]);

// ---------------------------------------------------------------------------
// Éléments
// ---------------------------------------------------------------------------

const baseElement = {
  id: IdSchema,
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("Score de confiance [0, 1] ; 1 pour un ajout manuel"),
  status: ElementStatusSchema,
  source: ElementSourceSchema,
  note: z.string().optional(),
};

export const WallSchema = z.object({
  ...baseElement,
  kind: z.literal("wall"),
  points: PolylineSchema,
  thickness: z.number().positive().describe("Épaisseur en mètres"),
});

export const RoomSchema = z.object({
  ...baseElement,
  kind: z.literal("room"),
  polygon: PolygonSchema,
  name: z.string().optional().describe("Nom lu par OCR ou saisi (« Bureau direction », « 2104 »…)"),
});

export const DoorSchema = z.object({
  ...baseElement,
  kind: z.literal("door"),
  position: PointSchema.describe("Centre de la baie"),
  width: z.number().positive().describe("Largeur en mètres"),
  angle: z.number().describe("Orientation de la baie en radians (0 = horizontale)"),
  swing: z.enum(["left", "right", "double", "sliding", "unknown"]).default("unknown"),
});

export const EmergencyExitSchema = z.object({
  ...baseElement,
  kind: z.literal("emergencyExit"),
  position: PointSchema,
  angle: z.number().default(0).describe("Direction de sortie en radians"),
  isFinal: z.boolean().default(false).describe("Sortie finale vers l'extérieur"),
  label: z.string().optional(),
});

export const EvacuationRouteSchema = z.object({
  ...baseElement,
  kind: z.literal("evacuationRoute"),
  polygon: PolygonSchema.optional().describe("Zone de cheminement (bande verte)"),
  path: PolylineSchema.optional().describe("Tracé du cheminement (ligne verte)"),
  alternate: z.boolean().default(false).describe("Cheminement alternatif (tirets)"),
});

export const StairSchema = z.object({
  ...baseElement,
  kind: z.literal("stair"),
  polygon: PolygonSchema,
  connectsLevelIds: z.array(IdSchema).default([]),
});

export const ElevatorSchema = z.object({
  ...baseElement,
  kind: z.literal("elevator"),
  polygon: PolygonSchema,
  connectsLevelIds: z.array(IdSchema).default([]),
});

/** Types de matériel — voir docs/legende.md pour la correspondance ISO 7010. */
export const EquipmentTypeSchema = z.enum([
  "fireExtinguisher", // F001
  "fireHoseReel", // F002 — RIA
  "fireLadder", // F003
  "fireEquipmentCollection", // F004
  "manualCallPoint", // F005 — déclencheur manuel
  "fireEmergencyPhone", // F006
  "dryRiser", // colonne sèche
  "wetRiser", // colonne humide
  "sprinklerValve",
  "fireAlarmPanel", // SSI / tableau
  "smokeVent", // désenfumage
  "gasShutoff",
  "electricShutoff",
  "waterShutoff",
  "riskRoom", // local à risques
  "fireDoor", // porte coupe-feu (légendes des plans français)
  "firefighterAccess", // baie / façade accessible aux pompiers
  "assemblyPoint", // E007
  "firstAid", // E003
  "defibrillator", // E010
  "unknownFire", // pictogramme rouge non classé
  "unknownSafety", // pictogramme vert non classé
  "other",
]);

export const EquipmentSchema = z.object({
  ...baseElement,
  kind: z.literal("equipment"),
  equipmentType: EquipmentTypeSchema,
  position: PointSchema,
  isoCode: z.string().optional().describe("Code ISO 7010 (ex. F001)"),
});

export const LabelSchema = z.object({
  ...baseElement,
  kind: z.literal("label"),
  position: PointSchema.describe("Centre du texte"),
  text: z.string(),
  height: z.number().positive().optional().describe("Hauteur du texte en mètres"),
  roomId: IdSchema.optional().describe("Pièce à laquelle le texte est rattaché"),
});

export const PlanElementSchema = z.discriminatedUnion("kind", [
  WallSchema,
  RoomSchema,
  DoorSchema,
  EmergencyExitSchema,
  EvacuationRouteSchema,
  StairSchema,
  ElevatorSchema,
  EquipmentSchema,
  LabelSchema,
]);

export const ELEMENT_KINDS = [
  "wall",
  "room",
  "door",
  "emergencyExit",
  "evacuationRoute",
  "stair",
  "elevator",
  "equipment",
  "label",
] as const;

// ---------------------------------------------------------------------------
// Niveau
// ---------------------------------------------------------------------------

export const ScaleMethodSchema = z
  .enum(["scaleBar", "dimension", "manual", "doorWidth", "provisional"])
  .describe("Du plus fiable au moins fiable ; provisional = valeur par défaut non étalonnée");

export const ScaleSchema = z.object({
  metersPerPixel: z.number().positive().describe("Mètres par pixel de l'image redressée"),
  method: ScaleMethodSchema,
  uncertainty: z.number().min(0).describe("Incertitude relative estimée (0.05 = ±5 %)"),
  calibration: z
    .object({
      p1: PointSchema.describe("Pixel de l'image redressée"),
      p2: PointSchema.describe("Pixel de l'image redressée"),
      distanceMeters: z.number().positive(),
    })
    .optional(),
});

export const Matrix3Schema = z
  .array(z.number())
  .length(9)
  .describe("Matrice 3×3 en ligne (row-major)");

export const SourceImageSchema = z.object({
  imageId: IdSchema.describe("Clé de l'image originale dans le stockage local"),
  fileName: z.string().optional().describe("Nom du fichier importé (ex. plans/R.jpg)"),
  pdfPage: z.number().int().positive().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  corners: z
    .array(PointSchema)
    .length(4)
    .optional()
    .describe(
      "Coins du plan dans l'image source (px) : haut-gauche, haut-droit, bas-droit, bas-gauche",
    ),
  homography: Matrix3Schema.describe("Homographie image source (px) → image redressée (px)"),
  rectifiedImageId: IdSchema.optional(),
  rectifiedWidth: z.number().int().positive(),
  rectifiedHeight: z.number().int().positive(),
  preprocessing: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Options de prétraitement appliquées"),
});

export const LevelSchema = z.object({
  id: IdSchema,
  label: z.string().describe("Libellé tel qu'écrit sur le plan (RDC, R+1, Niveau -1…)"),
  order: z.number().int().describe("Ordre vertical : 0 = RDC, 1 = R+1, -1 = sous-sol"),
  source: SourceImageSchema.optional(),
  scale: ScaleSchema,
  elements: z.array(PlanElementSchema),
});

// ---------------------------------------------------------------------------
// Bâtiment
// ---------------------------------------------------------------------------

/**
 * Entrée des secours : origine du repère des trajectoires (cahier des charges
 * §8.2 « Point d'entrée » et « Direction d'entrée »). Le pompier remet sa
 * centrale à zéro à cet endroit, face au bâtiment (voir docs/adr/0007).
 */
export const ReferenceEntranceSchema = z.object({
  levelId: IdSchema,
  elementId: IdSchema.optional().describe("Porte ou issue désignée comme entrée des secours"),
  position: PointSchema.describe("Point d'entrée en mètres, repère du niveau"),
  heading: z
    .number()
    .optional()
    .describe(
      "Direction d'entrée en radians, repère du plan (0 = +x vers la droite, π/2 = +y vers le bas) : sens dans lequel le pompier entre dans le bâtiment, aligne le cap de la centrale sur le plan",
    ),
});

/** Réservé aux couches dynamiques futures (positions IoT, zones de feu…). Non implémenté. */
export const LayerSchema = z.object({
  id: IdSchema,
  kind: z.string().describe("ex. firefighterPositions, fireZones"),
  name: z.string(),
  data: z.unknown().optional(),
});

// ---------------------------------------------------------------------------
// Lieu (facultatif) : adresse localisée et données publiques, figées à la saisie
// pour rester consultables hors ligne (ADR 0028).
// ---------------------------------------------------------------------------

/** Point géographique WGS 84 [longitude, latitude] en degrés. */
export const GeoPointSchema = z.tuple([z.number(), z.number()]);

export const SiteFactSchema = z.object({
  key: z.string().describe("Identifiant de l'information (ex. floors, heating)"),
  label: z.string().describe("Libellé affiché"),
  value: z.string(),
  source: z.string().describe("Base d'origine, ou « Saisie manuelle »"),
});

export const SiteFootprintSchema = z.object({
  id: z.string().describe("Identifiant BD TOPO du bâtiment"),
  rings: z.array(z.array(GeoPointSchema).min(3)).min(1).describe("Contours extérieurs"),
  heightMeters: z.number().optional(),
  floors: z.number().optional().describe("Nombre d'étages selon la BD TOPO (peu fiable)"),
  usage: z.string().optional(),
});

export const SiteImagerySchema = z.object({
  satelliteImageId: IdSchema.optional(),
  streetImageId: IdSchema.optional(),
  bounds: z
    .tuple([z.number(), z.number(), z.number(), z.number()])
    .describe("Emprise des deux images [ouest, sud, est, nord] en degrés"),
});

export const SiteSchema = z.object({
  banId: z.string().optional().describe("Identifiant de l'adresse (Base Adresse Nationale)"),
  location: GeoPointSchema,
  fetchedAt: z.string().describe("Date de récupération des données (ISO 8601)"),
  footprints: z.array(SiteFootprintSchema).describe("Bâtiments retenus par l'utilisateur"),
  facts: z.array(SiteFactSchema),
  notes: z.string().optional(),
  imagery: SiteImagerySchema.optional(),
});

export const BuildingStatusSchema = z.enum(["draft", "validated"]);

export const BuildingMetadataSchema = z.object({
  createdAt: z.string().describe("ISO 8601"),
  updatedAt: z.string().describe("ISO 8601"),
  author: z.string().optional(),
  version: z
    .number()
    .int()
    .nonnegative()
    .describe("Numéro de la dernière version validée (0 = jamais validé)"),
  status: BuildingStatusSchema,
  validatedAt: z.string().optional(),
});

export const BuildingSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: IdSchema,
  name: z.string(),
  address: z.string().optional(),
  site: SiteSchema.optional(),
  referenceEntrance: ReferenceEntranceSchema.optional(),
  levels: z.array(LevelSchema),
  layers: z.array(LayerSchema).default([]),
  metadata: BuildingMetadataSchema,
});
