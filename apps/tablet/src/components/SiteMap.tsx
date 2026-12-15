/**
 * Carte d'un lieu (vue satellite ou plan de rue). En ligne, les tuiles IGN ; dessous,
 * l'image enregistrée avec le plan, seule visible hors connexion.
 */
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { Site, SiteFootprint } from "@reperage/plan-schema";
import { LAYERS, tileUrl, type LayerKey } from "../services/geo";
import { useStoredImageUrl } from "./hooks";

const latLng = ([lon, lat]: [number, number]): L.LatLngTuple => [lat, lon];
const ATTRIBUTION = "© IGN – Géoplateforme";

export function SiteMap({
  site,
  buildings,
  onToggle,
}: {
  site: Site;
  /** Bâtiments à dessiner ; ceux de `site.footprints` sont mis en évidence. */
  buildings: SiteFootprint[];
  onToggle?: ((id: string) => void) | undefined;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [layer, setLayer] = useState<LayerKey>("satellite");

  useEffect(() => {
    const m = L.map(host.current!, { center: latLng(site.location), zoom: 19, maxZoom: 21 });
    m.createPane("snapshot").style.zIndex = "150";
    map.current = m;
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      map.current = null;
      m.remove();
    };
  }, [site.location]);

  useEffect(() => {
    const tiles = L.tileLayer(tileUrl(layer), {
      maxNativeZoom: 19,
      maxZoom: 21,
      attribution: ATTRIBUTION,
    }).addTo(map.current!);
    return () => void tiles.remove();
  }, [layer, site.location]);

  const imagery = site.imagery;
  const snapshot = useStoredImageUrl(
    layer === "satellite" ? imagery?.satelliteImageId : imagery?.streetImageId,
  );
  useEffect(() => {
    if (!imagery || !snapshot) return;
    const [west, south, east, north] = imagery.bounds;
    const overlay = L.imageOverlay(
      snapshot,
      [
        [south, west],
        [north, east],
      ],
      { pane: "snapshot", attribution: ATTRIBUTION },
    ).addTo(map.current!);
    return () => void overlay.remove();
  }, [snapshot, imagery, site.location]);

  useEffect(() => {
    const selected = new Set(site.footprints.map((f) => f.id));
    const group = L.layerGroup().addTo(map.current!);
    for (const building of buildings) {
      const on = selected.has(building.id);
      const shape = L.polygon(
        building.rings.map((ring) => [ring.map(latLng)]),
        {
          color: on ? "#ff8a4c" : "#ffffff",
          weight: on ? 3 : 1,
          fillOpacity: on ? 0.2 : 0.05,
          interactive: Boolean(onToggle),
        },
      ).addTo(group);
      if (onToggle) shape.on("click", () => onToggle(building.id));
    }
    L.circleMarker(latLng(site.location), {
      radius: 6,
      color: "#ffffff",
      weight: 2,
      fillColor: "#46cdd3",
      fillOpacity: 1,
      interactive: false,
    }).addTo(group);
    return () => void group.remove();
  }, [buildings, site.footprints, site.location, onToggle]);

  return (
    <div className="site-map">
      <div ref={host} className="site-map-canvas" />
      <div className="site-map-layers">
        {(Object.keys(LAYERS) as LayerKey[]).map((key) => (
          <button
            key={key}
            className={`btn small ${key === layer ? "active" : ""}`}
            aria-pressed={key === layer}
            onClick={() => setLayer(key)}
          >
            {LAYERS[key].label}
          </button>
        ))}
      </div>
    </div>
  );
}
