/**
 * Lieu d'un plan : lecture des réponses des API publiques et construction de la fiche
 * bâtiment. Fonctions pures, sans réseau (voir services/geo.ts) ni interface.
 */
import type { Building, Site, SiteFact, SiteFootprint } from "@reperage/plan-schema";

export type GeoPoint = [number, number];
/** [ouest, sud, est, nord] en degrés. */
export type Bounds = [number, number, number, number];

export type AddressSuggestion = { banId: string; label: string; location: GeoPoint };

export const MANUAL_SOURCE = "Saisie manuelle";
const TOPO = "IGN BD TOPO";
const BDNB = "BDNB";

type Json = Record<string, unknown>;

const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() && !/^ind[eé]termin/i.test(v) ? v.trim() : undefined;
const positive = (v: unknown): number | undefined =>
  typeof v === "number" && v > 0 ? v : undefined;
const features = (json: unknown): { properties: Json; geometry: Json }[] =>
  ((json as { features?: unknown })?.features as { properties: Json; geometry: Json }[]) ?? [];

/** Réponse du géocodage IGN → propositions d'adresses. */
export function parseSuggestions(json: unknown): AddressSuggestion[] {
  return features(json).flatMap(({ properties, geometry }) => {
    const [lon, lat] = (geometry?.coordinates ?? []) as number[];
    const label = text(properties?.label);
    if (label === undefined || lon === undefined || lat === undefined) return [];
    return [{ banId: String(properties.id ?? ""), label, location: [lon, lat] }];
  });
}

/** Réponse WFS de la BD TOPO → bâtiments (contours extérieurs, altitude ignorée). */
export function parseFootprints(json: unknown): SiteFootprint[] {
  return features(json).flatMap(({ properties, geometry }) => {
    const polygons = (
      geometry?.type === "MultiPolygon"
        ? geometry.coordinates
        : geometry?.type === "Polygon"
          ? [geometry.coordinates]
          : []
    ) as number[][][][];
    const rings = polygons.flatMap((polygon) => {
      const ring = (polygon[0] ?? []).map((p): GeoPoint => [p[0]!, p[1]!]);
      return ring.length >= 3 ? [ring] : [];
    });
    if (rings.length === 0) return [];
    return [
      {
        id: String(properties.cleabs),
        rings,
        heightMeters: positive(properties.hauteur),
        floors: positive(properties.nombre_d_etages),
        usage: [properties.usage_1, properties.usage_2].map(text).filter(Boolean).join(", "),
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Géométrie
// ---------------------------------------------------------------------------

const METERS_PER_DEGREE = 111_320;
const cosLat = (lat: number) => Math.cos((lat * Math.PI) / 180);

/** Mètres à l'est et au nord de `origin` (approximation valable à l'échelle d'un îlot). */
function toLocal([lon, lat]: GeoPoint, origin: GeoPoint): GeoPoint {
  return [
    (lon - origin[0]) * METERS_PER_DEGREE * cosLat(origin[1]),
    (lat - origin[1]) * METERS_PER_DEGREE,
  ];
}

export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  return Math.hypot(...toLocal(b, a));
}

/** Surface au sol d'un bâtiment (formule du lacet). */
export function footprintArea(footprint: SiteFootprint): number {
  return footprint.rings.reduce((total, ring) => {
    const pts = ring.map((p) => toLocal(p, ring[0]!));
    const twice = pts.reduce((sum, [x1, y1], i) => {
      const [x2, y2] = pts[(i + 1) % pts.length]!;
      return sum + x1 * y2 - x2 * y1;
    }, 0);
    return total + Math.abs(twice) / 2;
  }, 0);
}

function contains(ring: GeoPoint[], [x, y]: GeoPoint): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance du point au côté le plus proche d'un contour. */
function edgeDistance(ring: GeoPoint[], point: GeoPoint): number {
  const pts = ring.map((p) => toLocal(p, point));
  return Math.min(
    ...pts.map(([x1, y1], i) => {
      const [x2, y2] = pts[(i + 1) % pts.length]!;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x1 + t * dx, y1 + t * dy);
    }),
  );
}

/**
 * Bâtiment proposé pour une adresse : celui qui contient le point, sinon le plus proche
 * (le point d'une adresse tombe souvent sur le trottoir).
 */
export function defaultFootprint(
  footprints: SiteFootprint[],
  point: GeoPoint,
): SiteFootprint | undefined {
  const gap = (f: SiteFootprint) =>
    f.rings.some((r) => contains(r, point))
      ? -1
      : Math.min(...f.rings.map((r) => edgeDistance(r, point)));
  return [...footprints].sort((a, b) => gap(a) - gap(b))[0];
}

/** Carré de `halfMeters` de demi-côté centré sur `center`. */
export function boundsAround([lon, lat]: GeoPoint, halfMeters: number): Bounds {
  const dLat = halfMeters / METERS_PER_DEGREE;
  const dLon = dLat / cosLat(lat);
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

/** Emprise des images enregistrées : 250 m de côté, élargie si le bâtiment est plus grand. */
export function imageryBounds(center: GeoPoint, footprints: SiteFootprint[]): Bounds {
  const farthest = Math.max(
    0,
    ...footprints.flatMap((f) =>
      f.rings.flatMap((r) => r.flatMap((p) => toLocal(p, center).map(Math.abs))),
    ),
  );
  return boundsAround(center, Math.max(125, farthest * 1.2));
}

// ---------------------------------------------------------------------------
// Fiche bâtiment
// ---------------------------------------------------------------------------

const INSULATION: Record<string, string> = {
  ITI: "Par l'intérieur",
  ITE: "Par l'extérieur",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Fiche à partir des bâtiments retenus (BD TOPO) et de la ligne BDNB de l'adresse.
 * Une information absente des deux bases n'apparaît pas.
 */
export function buildingFacts(footprints: SiteFootprint[], bdnb: Json | null): SiteFact[] {
  const facts: SiteFact[] = [];
  const add = (key: string, label: string, value: string | undefined, source: string) => {
    if (value) facts.push({ key, label, value: capitalize(value), source });
  };
  const max = (values: (number | undefined)[]) => {
    const known = values.filter((v): v is number => v !== undefined);
    return known.length ? Math.max(...known) : undefined;
  };
  const b = bdnb ?? {};

  add(
    "usage",
    "Usage",
    [...new Set(footprints.map((f) => f.usage).filter(Boolean))].join(", ") ||
      text(b.usage_principal_bdnb_open),
    footprints.some((f) => f.usage) ? TOPO : BDNB,
  );

  const height = max(footprints.map((f) => f.heightMeters)) ?? positive(b.hauteur_mean);
  add("height", "Hauteur", height ? `${Math.round(height)} m` : undefined, TOPO);

  // Les deux bases se contredisent parfois : on le dit plutôt que de choisir en silence.
  const bdnbFloors = positive(b.nb_niveau);
  const topoFloors = max(footprints.map((f) => f.floors));
  if (bdnbFloors !== undefined) {
    const other = topoFloors !== undefined && topoFloors !== bdnbFloors;
    add(
      "floors",
      "Niveaux",
      other ? `${bdnbFloors} (BD TOPO : ${topoFloors})` : String(bdnbFloors),
      other ? `${BDNB}, sources en désaccord` : BDNB,
    );
  } else add("floors", "Niveaux", topoFloors?.toString(), TOPO);

  const area = footprints.reduce((sum, f) => sum + footprintArea(f), 0);
  add("area", "Surface au sol", area > 0 ? `${Math.round(area)} m²` : undefined, TOPO);

  add("year", "Année de construction", positive(b.annee_construction)?.toString(), BDNB);
  add("dwellings", "Logements", positive(b.nb_log)?.toString(), BDNB);
  add("walls", "Murs", text(b.mat_mur_txt)?.toLowerCase(), BDNB);
  add("roof", "Toiture", text(b.mat_toit_txt)?.toLowerCase(), BDNB);
  add(
    "heating",
    "Chauffage",
    [b.type_energie_chauffage, b.type_installation_chauffage].map(text).filter(Boolean).join(", "),
    BDNB,
  );
  const insulation = text(b.type_isolation_mur_exterieur);
  add(
    "insulation",
    "Isolation des murs",
    insulation && (INSULATION[insulation] ?? insulation),
    BDNB,
  );
  add("renewable", "Énergie renouvelable", text(b.type_production_energie_renouvelable), BDNB);
  return facts;
}

/** Les corrections saisies à la main survivent à un changement de bâtiment sélectionné. */
export function mergeFacts(fetched: SiteFact[], previous: SiteFact[]): SiteFact[] {
  const manual = new Map(previous.filter((f) => f.source === MANUAL_SOURCE).map((f) => [f.key, f]));
  const merged = fetched.map((f) => manual.get(f.key) ?? f);
  const known = new Set(merged.map((f) => f.key));
  return [...merged, ...[...manual.values()].filter((f) => !known.has(f.key))];
}

export function correctFact(site: Site, key: string, value: string): Site {
  return {
    ...site,
    facts: site.facts.map((f) => (f.key === key ? { ...f, value, source: MANUAL_SOURCE } : f)),
  };
}

/** Plan déjà enregistré pour la même adresse (identifiant BAN, sinon à moins de 15 m). */
export function findPlanAtAddress(
  buildings: Building[],
  banId: string | undefined,
  location: GeoPoint,
): Building | undefined {
  return buildings.find(
    ({ site }) =>
      site && ((banId && site.banId === banId) || distanceMeters(site.location, location) < 15),
  );
}

/** Un plan a-t-il été numérisé, ou seulement la fiche du lieu ? */
export const hasDrawing = (b: Building): boolean =>
  b.levels.some((l) => l.source || l.elements.length > 0);
