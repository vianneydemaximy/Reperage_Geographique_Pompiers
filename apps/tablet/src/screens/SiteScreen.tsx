/**
 * Écran du lieu : rechercher l'adresse, choisir le bâtiment sur la vue satellite, lire sa
 * fiche. Puis on ajoute le plan (parcours habituel) ou on enregistre pour plus tard.
 */
import { useCallback, useState } from "react";
import { openBuildingById } from "../app/actions";
import {
  attachSite,
  createFromSite,
  lookupAddress,
  toggleFootprint,
  updateSite,
  type SiteLookup,
} from "../app/siteActions";
import { AddressSearch } from "../components/AddressSearch";
import { Icon } from "../components/Icon";
import { SiteMap } from "../components/SiteMap";
import { SiteSheet } from "../components/SiteSheet";
import type { AddressSuggestion } from "../domain/site";
import { usePlanStore } from "../store/planStore";
import { useUiStore } from "../store/uiStore";

export function SiteScreen() {
  const flow = useUiStore((s) => s.siteFlow);
  const building = usePlanStore((s) => s.building);
  const [lookup, setLookup] = useState<SiteLookup | null>(null);
  const [changing, setChanging] = useState(false);

  const open = flow === "open" ? building : null;
  const saved = !lookup && !changing ? open?.site : undefined;
  const site = lookup?.site ?? saved;
  const existing = lookup?.existing && lookup.existing.id !== open?.id ? lookup.existing : null;

  const toggle = useCallback((id: string) => setLookup((l) => l && toggleFootprint(l, id)), []);

  const pick = async (address: AddressSuggestion) => {
    const ui = useUiStore.getState();
    ui.set({ busy: "Recherche du bâtiment…" });
    try {
      setLookup(await lookupAddress(address));
    } catch (e) {
      ui.notify(`Recherche impossible : ${(e as Error).message}`);
    } finally {
      ui.set({ busy: null });
    }
  };

  const back = () => {
    if (lookup) setLookup(null);
    else if (changing) setChanging(false);
    else useUiStore.getState().set({ siteFlow: null });
  };

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn back" onClick={back} aria-label="Retour">
          <Icon name="back" size={28} />
        </button>
        <div className="title">
          {lookup?.label ?? (saved ? open?.address : "Nouvelle adresse")}
          <span className="muted">Lieu d'intervention</span>
        </div>
      </header>

      {!site ? (
        <div className="site-search">
          <AddressSearch onPick={(a) => void pick(a)} />
        </div>
      ) : (
        <div className="site-body">
          <SiteMap
            site={site}
            buildings={lookup ? lookup.candidates : site.footprints}
            onToggle={lookup ? toggle : undefined}
          />
          <aside className="site-panel">
            {existing && (
              <div className="card-step" role="status">
                <strong>Un plan existe déjà à cette adresse : « {existing.name} »</strong>
                <button
                  className="btn"
                  onClick={() => {
                    useUiStore.getState().set({ siteFlow: null });
                    void openBuildingById(existing.id);
                  }}
                >
                  Ouvrir ce plan
                </button>
              </div>
            )}
            {lookup?.warnings.map((w) => (
              <p key={w} className="site-warning">
                {w}
              </p>
            ))}
            {lookup && lookup.candidates.length > 0 && (
              <p className="muted small">
                Touchez un bâtiment sur la carte pour l'ajouter ou le retirer.
              </p>
            )}
            <SiteSheet
              site={site}
              onChange={
                lookup ? (fn) => setLookup((l) => l && { ...l, site: fn(l.site) }) : updateSite
              }
            />
            {!lookup ? (
              <button className="btn" onClick={() => setChanging(true)}>
                Changer d'adresse
              </button>
            ) : open ? (
              <button
                className="btn primary block"
                onClick={() =>
                  void attachSite(lookup).then(() => {
                    setLookup(null);
                    setChanging(false);
                  })
                }
              >
                <Icon name="check" /> Associer cette adresse au plan
              </button>
            ) : (
              <>
                <button
                  className="btn primary block"
                  onClick={() => void createFromSite(lookup, true)}
                >
                  <Icon name="camera" /> Ajouter le plan
                </button>
                <button className="btn block" onClick={() => void createFromSite(lookup, false)}>
                  Enregistrer sans plan
                </button>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
