/** Panneau du mode Consultation : recherche de pièce, issues, calques. */
import { useState } from "react";
import {
  ELEMENT_KINDS,
  KIND_LABELS_FR,
  elementAnchor,
  searchBuilding,
  type Building,
} from "@reperage/plan-schema";
import { selectLevel } from "../app/actions";
import { centerOn, zoomAt } from "../domain/view";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";

export function ConsultPanel({
  building,
  stageSize,
}: {
  building: Building;
  stageSize: { width: number; height: number };
}) {
  const ui = useUiStore();
  const [query, setQuery] = useState("");
  const hits = query.trim().length >= 2 ? searchBuilding(building, query).slice(0, 12) : [];
  const level = building.levels.find((l) => l.id === ui.levelId);
  const exits = level?.elements.filter((e) => e.kind === "emergencyExit").length ?? 0;

  const focus = (levelId: string, id: string, p: [number, number]) => {
    if (levelId !== ui.levelId) selectLevel(levelId);
    // Après le recadrage éventuel du niveau, centrer et zoomer sur le résultat.
    setTimeout(
      () => {
        const st = useUiStore.getState();
        const { width, height } = stageSize;
        let v = centerOn(st.view, p, width, height);
        if (v.scale < 40) v = zoomAt(v, 40 / v.scale, [width / 2, height / 2]);
        st.set({ view: v, highlightId: id });
      },
      levelId !== ui.levelId ? 60 : 0,
    );
  };

  return (
    <aside className="side">
      <section>
        <h3>Rechercher une pièce</h3>
        <input
          type="search"
          placeholder="ex. bureau, salle 12, 2104"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Rechercher une pièce"
        />
        <div className="results" role="list">
          {hits.map((h) => (
            <button
              key={h.element.id}
              className="btn small"
              role="listitem"
              onClick={() => focus(h.levelId, h.element.id, elementAnchor(h.element))}
            >
              {h.text}
              <span className="muted">
                · {building.levels.find((l) => l.id === h.levelId)?.label}
              </span>
            </button>
          ))}
          {query.trim().length >= 2 && hits.length === 0 && (
            <p className="muted">Aucun résultat.</p>
          )}
        </div>
      </section>

      <section>
        <h3>Sorties de secours</h3>
        <button
          className={`btn ${ui.highlightId === "__exits__" ? "active" : ""}`}
          onClick={() =>
            ui.set({ highlightId: ui.highlightId === "__exits__" ? null : "__exits__" })
          }
        >
          <Icon name="exit" /> Mettre en évidence ({exits})
        </button>
      </section>

      <section>
        <h3>Calques</h3>
        {ELEMENT_KINDS.map((k) => (
          <label key={k} className="check">
            <input
              type="checkbox"
              checked={ui.layers[k]}
              onChange={(e) => ui.set({ layers: { ...ui.layers, [k]: e.target.checked } })}
            />
            {KIND_LABELS_FR[k]}
          </label>
        ))}
      </section>
    </aside>
  );
}
