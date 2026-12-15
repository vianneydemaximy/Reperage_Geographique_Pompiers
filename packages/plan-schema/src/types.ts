import type { z } from "zod";
import type {
  BuildingSchema,
  DoorSchema,
  ElementSourceSchema,
  ElementStatusSchema,
  ElevatorSchema,
  EmergencyExitSchema,
  EquipmentSchema,
  EquipmentTypeSchema,
  EvacuationRouteSchema,
  LabelSchema,
  LayerSchema,
  LevelSchema,
  PlanElementSchema,
  PointSchema,
  ReferenceEntranceSchema,
  RoomSchema,
  ScaleMethodSchema,
  ScaleSchema,
  SiteSchema,
  SiteFactSchema,
  SiteFootprintSchema,
  SourceImageSchema,
  StairSchema,
  WallSchema,
  ELEMENT_KINDS,
} from "./schema";

export type Point = z.output<typeof PointSchema>;
export type Site = z.output<typeof SiteSchema>;
export type SiteFact = z.output<typeof SiteFactSchema>;
export type SiteFootprint = z.output<typeof SiteFootprintSchema>;
export type ElementStatus = z.output<typeof ElementStatusSchema>;
export type ElementSource = z.output<typeof ElementSourceSchema>;
export type Wall = z.output<typeof WallSchema>;
export type Room = z.output<typeof RoomSchema>;
export type Door = z.output<typeof DoorSchema>;
export type EmergencyExit = z.output<typeof EmergencyExitSchema>;
export type EvacuationRoute = z.output<typeof EvacuationRouteSchema>;
export type Stair = z.output<typeof StairSchema>;
export type Elevator = z.output<typeof ElevatorSchema>;
export type EquipmentType = z.output<typeof EquipmentTypeSchema>;
export type Equipment = z.output<typeof EquipmentSchema>;
export type Label = z.output<typeof LabelSchema>;
export type PlanElement = z.output<typeof PlanElementSchema>;
export type ElementKind = (typeof ELEMENT_KINDS)[number];
export type ElementOfKind<K extends ElementKind> = Extract<PlanElement, { kind: K }>;
export type ScaleMethod = z.output<typeof ScaleMethodSchema>;
export type Scale = z.output<typeof ScaleSchema>;
export type SourceImage = z.output<typeof SourceImageSchema>;
export type Level = z.output<typeof LevelSchema>;
export type ReferenceEntrance = z.output<typeof ReferenceEntranceSchema>;
export type Layer = z.output<typeof LayerSchema>;
export type Building = z.output<typeof BuildingSchema>;

/** Matrice 3×3 en ligne (row-major). */
export type Matrix3 = [number, number, number, number, number, number, number, number, number];
