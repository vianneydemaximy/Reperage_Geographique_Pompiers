/** Cas d'usage du lieu : rechercher une adresse, choisir le bâtiment, enregistrer. */
import { createBuilding, createLevel, newId, type Site } from "@reperage/plan-schema";
import {
  buildingFacts,
  defaultFootprint,
  findPlanAtAddress,
  imageryBounds,
  mergeFacts,
  parseFootprints,
  type AddressSuggestion,
} from "../domain/site";
import type { SiteFootprint } from "@reperage/plan-schema";
import * as store from "../services/db";
import * as geo from "../services/geo";
import { usePlanStore } from "../store/planStore";
import { useUiStore } from "../store/uiStore";
import { openBuilding } from "./actions";

const ui = () => useUiStore.getState();

/** Résultat d'une recherche, pas encore enregistré. */
export type SiteLookup = {
  label: string;
  site: Site;
  /** Tous les bâtiments autour de l'adresse, parmi lesquels choisir. */
  candidates: SiteFootprint[];
  bdnb: Record<string, unknown> | null;
  warnings: string[];
  /** Plan déjà enregistré à cette adresse. */
  existing?: { id: string; name: string } | undefined;
};

export async function lookupAddress(
  address: AddressSuggestion,
  signal?: AbortSignal,
): Promise<SiteLookup> {
  const [footprints, bdnb, rows] = await Promise.all([
    geo
      .fetchFootprints(address.location, signal)
      .then(parseFootprints)
      .catch(() => null),
    geo.fetchBdnb(address.banId, signal).catch(() => undefined),
    store.listBuildings(),
  ]);
  const warnings = [
    ...(footprints === null ? ["Contours des bâtiments indisponibles (BD TOPO)."] : []),
    ...(footprints?.length === 0 ? ["Aucun bâtiment trouvé à proximité."] : []),
    ...(bdnb === undefined ? ["Fiche BDNB indisponible."] : []),
  ];
  const chosen = defaultFootprint(footprints ?? [], address.location);
  const selected = chosen ? [chosen] : [];
  const found = findPlanAtAddress(
    rows.map((r) => r.data),
    address.banId,
    address.location,
  );
  return {
    label: address.label,
    candidates: footprints ?? [],
    bdnb: bdnb ?? null,
    warnings,
    existing: found && { id: found.id, name: found.name },
    site: {
      banId: address.banId,
      location: address.location,
      fetchedAt: new Date().toISOString(),
      footprints: selected,
      facts: buildingFacts(selected, bdnb ?? null),
    },
  };
}

/** Ajoute ou retire un bâtiment de la sélection et recalcule la fiche. */
export function toggleFootprint(lookup: SiteLookup, id: string): SiteLookup {
  const { site, candidates } = lookup;
  const ids = new Set(site.footprints.map((f) => f.id));
  if (!ids.delete(id)) ids.add(id);
  const footprints = candidates.filter((f) => ids.has(f.id));
  return {
    ...lookup,
    site: {
      ...site,
      footprints,
      facts: mergeFacts(buildingFacts(footprints, lookup.bdnb), site.facts),
    },
  };
}

/** Enregistre sur la tablette la vue satellite et le plan de rue du lieu. */
async function withImagery(site: Site): Promise<Site> {
  const bounds = imageryBounds(site.location, site.footprints);
  const save = async (key: geo.LayerKey) => {
    try {
      const id = newId();
      await store.putImage(id, await geo.fetchMapImage(key, bounds), "map");
      return id;
    } catch (e) {
      console.warn("Image de carte non enregistrée", e);
      return undefined;
    }
  };
  const [satelliteImageId, streetImageId] = await Promise.all([save("satellite"), save("street")]);
  if (!satelliteImageId || !streetImageId)
    ui().notify("Carte incomplète : elle ne sera pas entièrement disponible hors connexion");
  return { ...site, imagery: { satelliteImageId, streetImageId, bounds } };
}

/** Nouveau dossier à partir d'une adresse, avec le plan tout de suite ou plus tard. */
export async function createFromSite(lookup: SiteLookup, withPlan: boolean): Promise<void> {
  ui().set({ busy: "Enregistrement de la carte…" });
  try {
    const b = createBuilding(lookup.label);
    b.address = lookup.label;
    b.site = await withImagery(lookup.site);
    b.levels.push(createLevel("RDC", 0));
    await store.saveBuilding(b);
    ui().set({ siteFlow: null });
    if (withPlan) openBuilding(b);
    else ui().notify("Adresse enregistrée : le plan pourra être ajouté plus tard");
  } catch (e) {
    console.error(e);
    ui().notify(`Enregistrement impossible : ${(e as Error).message}`);
  } finally {
    ui().set({ busy: null });
  }
}

/** Associe (ou remplace) l'adresse du plan ouvert. */
export async function attachSite(lookup: SiteLookup): Promise<void> {
  ui().set({ busy: "Enregistrement de la carte…" });
  try {
    const site = await withImagery(lookup.site);
    usePlanStore.getState().commit((b) => ({ ...b, address: lookup.label, site }));
  } finally {
    ui().set({ busy: null });
  }
}

/** Modification de la fiche du plan ouvert (correction, notes). */
export function updateSite(fn: (site: Site) => Site): void {
  usePlanStore.getState().commit((b) => (b.site ? { ...b, site: fn(b.site) } : b));
}
