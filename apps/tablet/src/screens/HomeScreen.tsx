/** Accueil : démarrer un plan, rouvrir ceux enregistrés sur l'appareil. */
import { useEffect, useRef, useState } from "react";
import { importBuildingJson, newPlanFromFile, openBuildingById } from "../app/actions";
import { follow } from "../app/trackingActions";
import { Icon } from "../components/Icon";
import { deleteBuilding, listBuildings, type BuildingRow } from "../services/db";
import { useUiStore } from "../store/uiStore";

/** Un étage, une issue, un binôme qui progresse : ce que fait l'application, en une image. */
function ShowcasePlan() {
  const walk = "M330 300 L330 170 L330 86 L520 86";
  return (
    <svg
      viewBox="0 0 760 340"
      role="img"
      aria-label="Plan d'un étage avec la progression d'un binôme"
    >
      <g fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="square" opacity="0.85">
        <path d="M20 20h720v300H20z" />
        <path d="M300 20v100M300 156v164M360 20v36M360 110v120M360 266v54" />
        <path d="M20 150h200M256 150h44M20 236h150M206 236h94" />
        <path d="M360 140h380M360 230h220M616 230h124M560 20v120" />
      </g>
      <g fill="var(--muted)" fontSize="14" fontFamily="inherit">
        <text x="40" y="50">
          Bureau
        </text>
        <text x="40" y="180">
          Salle de réunion
        </text>
        <text x="40" y="266">
          Local serveur
        </text>
        <text x="380" y="50">
          Open space
        </text>
        <text x="580" y="50">
          Direction
        </text>
        <text x="380" y="170">
          Cuisine
        </text>
        <text x="380" y="260">
          Stockage
        </text>
      </g>
      <path
        d={walk}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="3"
        strokeDasharray="1 9"
        strokeLinecap="round"
      />
      <g transform="translate(330 322)">
        <rect x="-26" y="-12" width="52" height="24" rx="6" fill="var(--ok)" />
        <path
          d="M-8 0h14M2-6l6 6-6 6"
          stroke="#fff"
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g className="dot" style={{ offsetPath: `path("${walk}")` }}>
        <circle r="18" fill="var(--accent)" opacity="0.18" />
        <circle r="9" fill="var(--accent)" stroke="var(--text)" strokeWidth="3" />
      </g>
    </svg>
  );
}

export function HomeScreen() {
  const [rows, setRows] = useState<BuildingRow[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const ui = useUiStore();
  const refresh = () => void listBuildings().then(setRows);
  useEffect(refresh, []);

  const camera = useRef<HTMLInputElement>(null);
  const planFile = useRef<HTMLInputElement>(null);
  const onPlan = (f: File | undefined) => f && void newPlanFromFile(f);

  const askDelete = (r: BuildingRow) =>
    ui.set({
      dialog: {
        kind: "confirm",
        title: `Supprimer « ${r.name} » ?`,
        message:
          "Le plan, ses photos et toutes ses versions seront définitivement supprimés de cet appareil.",
        confirmLabel: "Supprimer définitivement",
        danger: true,
        onConfirm: () => void deleteBuilding(r.id).then(refresh),
      },
    });

  return (
    <div className="home">
      <header className="home-nav">
        <span className="brand">
          <span className="brand-mark">
            <Icon name="radio" size={22} />
          </span>
          Repérage
        </span>
        <span className="pill">Hors ligne · données sur l'appareil</span>
      </header>

      <section className="home-hero">
        <h1>Le plan du bâtiment, le binôme dessus.</h1>
        <p className="lead">
          Photographiez le plan d'évacuation à l'entrée : l'application le redresse, repère murs,
          portes et issues, puis affiche la position de chaque pompier.
        </p>

        <div className="launch">
          <span className="launch-icon">
            <Icon name="camera" size={26} />
          </span>
          <div className="grow">
            <strong>Numériser un plan</strong>
            <span>Une photo suffit. Vous corrigez ensuite si besoin.</span>
          </div>
          <button className="btn primary" onClick={() => camera.current?.click()}>
            <Icon name="camera" /> Prendre une photo
          </button>
          <button className="btn" onClick={() => planFile.current?.click()}>
            <Icon name="folder" /> Importer un fichier
          </button>
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => onPlan(e.target.files?.[0])}
          />
          <input
            ref={planFile}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.pdf,.heic"
            hidden
            data-testid="new-plan-file"
            onChange={(e) => onPlan(e.target.files?.[0])}
          />
        </div>

        <div className="home-links">
          <button className="btn" onClick={() => fileRef.current?.click()}>
            <Icon name="folder" /> Ouvrir un fichier .json
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importBuildingJson(f);
          }}
        />
      </section>

      {rows.length > 0 && (
        <section className="home-section">
          <h2>Sur cet appareil</h2>
          {rows.map((r) => (
            <div key={r.id} className="card">
              <div className="grow">
                <strong>{r.name}</strong>
                <div className="muted">
                  {r.data.levels.length} niveau{r.data.levels.length > 1 ? "x" : ""},{" "}
                  {r.data.metadata.status === "validated"
                    ? `validé (v${r.data.metadata.version})`
                    : "brouillon"}
                  , modifié le {new Date(r.updatedAt).toLocaleDateString("fr-FR")}
                </div>
              </div>
              <button
                className="btn primary"
                onClick={() => void openBuildingById(r.id).then(follow)}
                aria-label={`Suivre ${r.name}`}
              >
                <Icon name="radio" /> Suivre
              </button>
              <button className="btn" onClick={() => void openBuildingById(r.id)}>
                Ouvrir
              </button>
              <button
                className="btn danger"
                onClick={() => askDelete(r)}
                aria-label={`Supprimer ${r.name}`}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="showcase">
        <div className="showcase-frame">
          <ShowcasePlan />
        </div>
        <div className="showcase-caption">
          <span>
            <strong>Suivi en direct.</strong> Positions reçues par radio LoRa, recalées sur les
            murs.
          </span>
          <span>Alerte « homme à terre » après immobilité.</span>
        </div>
      </section>
      <p className="muted small">
        Pictogramme d'extincteur : <a href="https://www.flaticon.com">Flaticon.com</a>
      </p>
    </div>
  );
}
