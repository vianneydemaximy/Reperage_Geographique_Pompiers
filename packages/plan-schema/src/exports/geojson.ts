/**
 * Export GeoJSON dans le repère LOCAL du bâtiment (mètres, non géoréférencé).
 * Pour un affichage correct dans les visionneuses (y vers le haut), y est inversé.
 * Les propriétés suivent l'esprit d'OSM Simple Indoor Tagging (indoor=*, door=*…).
 */
import type { Building, Level, PlanElement, Point } from "../types";

type Geometry =
  | { type: "Point"; coordinates: number[] }
  | { type: "LineString"; coordinates: number[][] }
  | { type: "Polygon"; coordinates: number[][][] };

export type Feature = {
  type: "Feature";
  id: string;
  geometry: Geometry;
  properties: Record<string, unknown>;
};
export type FeatureCollection = {
  type: "FeatureCollection";
  features: Feature[];
  properties?: Record<string, unknown>;
};

const flip = ([x, y]: Point): number[] => [x, -y];
const ring = (poly: Point[]) => {
  const c = poly.map(flip);
  return [...c, c[0]!];
};

function geometryOf(el: PlanElement): Geometry | null {
  switch (el.kind) {
    case "wall":
      return { type: "LineString", coordinates: el.points.map(flip) };
    case "room":
    case "stair":
    case "elevator":
      return { type: "Polygon", coordinates: [ring(el.polygon)] };
    case "evacuationRoute":
      if (el.polygon) return { type: "Polygon", coordinates: [ring(el.polygon)] };
      if (el.path) return { type: "LineString", coordinates: el.path.map(flip) };
      return null;
    default:
      return { type: "Point", coordinates: flip(el.position) };
  }
}

function osmTags(el: PlanElement, level: Level): Record<string, unknown> {
  const base = { level: level.order, "level:ref": level.label };
  switch (el.kind) {
    case "wall":
      return { ...base, indoor: "wall" };
    case "room":
      return { ...base, indoor: "room", ...(el.name ? { name: el.name } : {}) };
    case "door":
      return { ...base, door: "yes", width: el.width };
    case "emergencyExit":
      return { ...base, entrance: "emergency", exit: "emergency" };
    case "evacuationRoute":
      return { ...base, indoor: "corridor", evacuation_route: "yes" };
    case "stair":
      return { ...base, indoor: "area", stairs: "yes" };
    case "elevator":
      return { ...base, highway: "elevator" };
    case "equipment":
      return {
        ...base,
        emergency: el.equipmentType,
        ...(el.isoCode ? { iso7010: el.isoCode } : {}),
      };
    case "label":
      return { ...base, name: el.text };
  }
}

export function levelToGeoJSON(building: Building, level: Level): FeatureCollection {
  const features: Feature[] = [];
  for (const el of level.elements) {
    const geometry = geometryOf(el);
    if (!geometry) continue;
    features.push({
      type: "Feature",
      id: el.id,
      geometry,
      properties: {
        kind: el.kind,
        confidence: el.confidence,
        status: el.status,
        source: el.source,
        ...osmTags(el, level),
      },
    });
  }
  return {
    type: "FeatureCollection",
    features,
    properties: {
      building: building.name,
      level: level.label,
      crs: "local-meters-y-up",
      metersPerPixel: level.scale.metersPerPixel,
      scaleMethod: level.scale.method,
    },
  };
}

export function buildingToGeoJSON(building: Building): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: building.levels.flatMap((l) => levelToGeoJSON(building, l).features),
    properties: { building: building.name, crs: "local-meters-y-up" },
  };
}
