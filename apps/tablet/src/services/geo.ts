/**
 * Services publics en ligne (IGN Géoplateforme et BDNB, sans clé). Seule partie de
 * l'application qui utilise internet : la numérisation des plans n'en dépend pas (ADR 0028).
 */
import { boundsAround, type Bounds, type GeoPoint } from "../domain/site";

const GEOPF = "https://data.geopf.fr";
const BDNB = "https://api.bdnb.io/v1/bdnb/donnees/batiment_groupe_complet/adresse";
const TIMEOUT_MS = 15_000;
const IMAGE_PX = 1600;

export const LAYERS = {
  satellite: { id: "ORTHOIMAGERY.ORTHOPHOTOS", format: "image/jpeg", label: "Satellite" },
  street: { id: "GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2", format: "image/png", label: "Plan de rue" },
} as const;
export type LayerKey = keyof typeof LAYERS;

/** Modèle d'adresse des tuiles pour Leaflet. */
export const tileUrl = (key: LayerKey): string =>
  `${GEOPF}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${LAYERS[key].id}` +
  `&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=${LAYERS[key].format}`;

async function get(url: string, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`service indisponible (${res.status})`);
  return res;
}

export async function searchAddress(query: string, signal?: AbortSignal): Promise<unknown> {
  const params = new URLSearchParams({ q: query, limit: "5", index: "address" });
  return (await get(`${GEOPF}/geocodage/search?${params}`, signal)).json();
}

/** Bâtiments BD TOPO autour d'un point. */
export async function fetchFootprints(point: GeoPoint, signal?: AbortSignal): Promise<unknown> {
  const params = new URLSearchParams({
    SERVICE: "WFS",
    VERSION: "2.0.0",
    REQUEST: "GetFeature",
    TYPENAMES: "BDTOPO_V3:batiment",
    OUTPUTFORMAT: "application/json",
    SRSNAME: "CRS:84",
    COUNT: "200",
    BBOX: `${boundsAround(point, 80).join(",")},CRS:84`,
  });
  return (await get(`${GEOPF}/wfs/ows?${params}`, signal)).json();
}

/** Ligne BDNB de l'adresse (null si l'adresse n'y figure pas). */
export async function fetchBdnb(
  banId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const params = new URLSearchParams({ cle_interop_adr: `eq.${banId}`, limit: "1" });
  const rows = (await (await get(`${BDNB}?${params}`, signal)).json()) as Record<string, unknown>[];
  return rows[0] ?? null;
}

/** Degrés → mètres Web Mercator (EPSG:3857), la projection de la carte affichée. */
function mercator(lon: number, lat: number): [number, number] {
  const R = 6_378_137;
  const rad = Math.PI / 180;
  return [R * lon * rad, R * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2))];
}

/** Image d'une couche sur une emprise, à enregistrer pour l'affichage hors ligne. */
export async function fetchMapImage(key: LayerKey, bounds: Bounds): Promise<Blob> {
  const [west, south, east, north] = bounds;
  const [x1, y1] = mercator(west, south);
  const [x2, y2] = mercator(east, north);
  const params = new URLSearchParams({
    SERVICE: "WMS",
    VERSION: "1.3.0",
    REQUEST: "GetMap",
    LAYERS: LAYERS[key].id,
    STYLES: "",
    CRS: "EPSG:3857",
    BBOX: [x1, y1, x2, y2].join(","),
    WIDTH: String(IMAGE_PX),
    HEIGHT: String(Math.round((IMAGE_PX * (y2 - y1)) / (x2 - x1))),
    FORMAT: LAYERS[key].format,
  });
  const blob = await (await get(`${GEOPF}/wms-r?${params}`)).blob();
  if (!blob.type.startsWith("image/")) throw new Error("image indisponible");
  return blob;
}
