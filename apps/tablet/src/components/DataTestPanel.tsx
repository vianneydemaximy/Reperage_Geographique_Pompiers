/**
 * « Test de récupération de données » et enregistrements de la passerelle.
 * Aucune logique ici : voir domain/dataCheck.ts et services/recorder.ts.
 */
import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { resetDataCheck } from "../app/trackingActions";
import { TRACKING_CONFIG } from "../config/tracking";
import { report, type StepStatus } from "../domain/dataCheck";
import type { RecordingRow } from "../services/db";
import { deleteRecording, downloadRecording, listRecordings } from "../services/recorder";
import { useTrackingStore } from "../store/trackingStore";
import { useUiStore } from "../store/uiStore";

const MARKS: Record<StepStatus, { icon: string; label: string }> = {
  ok: { icon: "✔", label: "Validé" },
  warn: { icon: "⚠", label: "Danger : validé puis données incohérentes" },
  fail: { icon: "✖", label: "Non validé" },
  pending: { icon: "○", label: "En attente" },
};

export function DataTestPanel() {
  const check = useTrackingStore((s) => s.check);
  const now = useTrackingStore((s) => s.now);
  const steps = check ? report(check, now, TRACKING_CONFIG) : [];
  const required = steps.filter((s) => !s.optional);
  const count = (status: StepStatus) => steps.filter((s) => s.status === status).length;

  return (
    <section>
      <h3>Test de récupération de données</h3>
      {!check ? (
        <p className="muted">Connectez la passerelle (ou lancez les fausses données).</p>
      ) : (
        <>
          <p className="muted" role="status">
            {required.filter((s) => s.status === "ok").length}/{required.length} étapes validées
            {count("warn") > 0 && ` · ${count("warn")} avertissement(s)`}
            {count("fail") > 0 && ` · ${count("fail")} échec(s)`}
            {` · ${check.lines} ligne(s), ${check.frames} trame(s)`}
            {Object.keys(check.teams).length > 0 &&
              ` · ${Object.keys(check.teams).sort().join(", ")}`}
          </p>
          <ol className="dc-steps">
            {steps.map((s) => (
              <li key={s.id} className={`dc-${s.status}`}>
                <span className="dc-mark" role="img" aria-label={MARKS[s.status].label}>
                  {MARKS[s.status].icon}
                </span>
                <div>
                  <span>
                    {s.label}
                    {s.optional && <span className="muted"> (facultatif)</span>}
                  </span>
                  {s.detail && <small>{s.detail}</small>}
                </div>
              </li>
            ))}
          </ol>
          <details>
            <summary>Dernières lignes reçues</summary>
            <pre className="dc-raw">{check.lastLines.join("\n") || "Aucune ligne."}</pre>
          </details>
          <button className="btn small" onClick={resetDataCheck}>
            ↺ Remettre le test à zéro
          </button>
        </>
      )}
      <Recordings />
    </section>
  );
}

function Recordings() {
  const [rows, setRows] = useState<RecordingRow[]>([]);
  useEffect(() => {
    const sub = liveQuery(listRecordings).subscribe({
      next: setRows,
      error: (e) => console.warn("Enregistrements illisibles", e),
    });
    return () => sub.unsubscribe();
  }, []);

  const askDelete = (r: RecordingRow) =>
    useUiStore.getState().set({
      dialog: {
        kind: "confirm",
        title: "Supprimer cet enregistrement ?",
        message: "Les données reçues pendant cet essai seront perdues.",
        confirmLabel: "Supprimer",
        danger: true,
        onConfirm: () => void deleteRecording(r.id),
      },
    });

  return (
    <details>
      <summary>Enregistrements de la passerelle ({rows.length})</summary>
      {rows.length === 0 && (
        <p className="muted">Chaque connexion à la passerelle est enregistrée ici.</p>
      )}
      {rows.map((r) => (
        <div key={r.id} className="dc-recording">
          <button
            className="btn small trk-left"
            onClick={() => void downloadRecording(r.id)}
            title="Télécharger (JSON)"
          >
            ⬇ {new Date(r.startedAt).toLocaleString("fr-FR")} · {r.lineCount} ligne(s)
          </button>
          <button
            className="btn small danger"
            onClick={() => askDelete(r)}
            aria-label="Supprimer l'enregistrement"
          >
            🗑
          </button>
        </div>
      ))}
    </details>
  );
}
