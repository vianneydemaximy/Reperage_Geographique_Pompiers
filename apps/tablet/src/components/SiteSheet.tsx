/** Fiche du bâtiment : chaque information avec sa source, corrigeable, et des notes. */
import type { Site } from "@reperage/plan-schema";
import { correctFact } from "../domain/site";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";

export function SiteSheet({
  site,
  onChange,
}: {
  site: Site;
  onChange: (fn: (site: Site) => Site) => void;
}) {
  const correct = (key: string, label: string, value: string) =>
    useUiStore.getState().set({
      dialog: {
        kind: "prompt",
        title: `Corriger : ${label}`,
        label,
        initial: value,
        onSubmit: (v) => v.trim() && onChange((s) => correctFact(s, key, v.trim())),
      },
    });

  return (
    <>
      <p className="muted small">
        Données publiques (IGN, BDNB - CSTB) du{" "}
        {new Date(site.fetchedAt).toLocaleDateString("fr-FR")}, à vérifier sur place.
      </p>
      {site.facts.length === 0 && <p className="muted">Aucune information sur ce bâtiment.</p>}
      <dl className="site-facts">
        {site.facts.map((f) => (
          <div key={f.key}>
            <dt>{f.label}</dt>
            <dd>
              {f.value}
              <span className="muted small">{f.source}</span>
            </dd>
            <button
              className="btn icon-only"
              onClick={() => correct(f.key, f.label, f.value)}
              aria-label={`Corriger : ${f.label}`}
            >
              <Icon name="edit" size={18} />
            </button>
          </div>
        ))}
      </dl>
      <label className="site-notes">
        Notes (accès, points sensibles, clés…)
        <textarea
          key={site.location.join()}
          rows={3}
          defaultValue={site.notes ?? ""}
          onBlur={(e) => {
            const notes = e.target.value.trim() || undefined;
            if (notes !== site.notes) onChange((s) => ({ ...s, notes }));
          }}
        />
      </label>
    </>
  );
}
