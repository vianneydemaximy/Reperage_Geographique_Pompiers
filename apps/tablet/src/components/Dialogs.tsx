/** Fenêtres modales : confirmation, saisie, page PDF, versions, prétraitements, temps. */
import { useEffect, useState } from "react";
import {
  DEFAULT_PREPROCESS,
  type PreprocessOptions,
  type RasterImage,
  type StepTiming,
} from "@reperage/plan-engine";
import type { Building } from "@reperage/plan-schema";
import { previewPreprocess, reprocess, restoreVersion, stepLabel } from "../app/actions";
import { listVersions, type VersionRow } from "../services/db";
import { usePlanStore } from "../store/planStore";
import { useUiStore, type Dialog } from "../store/uiStore";
import { useRasterUrl } from "./hooks";

export function DialogHost() {
  const dialog = useUiStore((s) => s.dialog);
  const close = () => useUiStore.getState().set({ dialog: null });
  if (!dialog) return null;
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <DialogBody dialog={dialog} close={close} />
      </div>
    </div>
  );
}

function DialogBody({ dialog, close }: { dialog: Dialog; close: () => void }) {
  switch (dialog.kind) {
    case "confirm":
      return (
        <>
          <h2>{dialog.title}</h2>
          <p>{dialog.message}</p>
          <div className="row">
            <button className="btn" onClick={close} autoFocus>
              Annuler
            </button>
            <button
              className={`btn ${dialog.danger ? "danger" : "primary"}`}
              onClick={() => {
                close();
                dialog.onConfirm();
              }}
            >
              {dialog.confirmLabel}
            </button>
          </div>
        </>
      );
    case "prompt":
      return <PromptDialog dialog={dialog} close={close} />;
    case "pdfPage":
      return (
        <>
          <h2>Quelle page du PDF ?</h2>
          <div className="row">
            {Array.from({ length: dialog.pages }, (_, i) => (
              <button
                key={i}
                className="btn"
                onClick={() => {
                  close();
                  dialog.onPick(i + 1);
                }}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </>
      );
    case "versions":
      return <VersionsDialog close={close} />;
    case "preprocess":
      return <PreprocessDialog close={close} />;
  }
}

function PromptDialog({
  dialog,
  close,
}: {
  dialog: Extract<Dialog, { kind: "prompt" }>;
  close: () => void;
}) {
  const [value, setValue] = useState(dialog.initial ?? "");
  const submit = () => {
    close();
    dialog.onSubmit(value);
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      style={{ display: "flex", flexDirection: "column", gap: 14 }}
    >
      <h2>{dialog.title}</h2>
      <label>
        {dialog.label}
        <input
          autoFocus
          value={value}
          inputMode={dialog.inputMode}
          type={dialog.secret ? "password" : "text"}
          autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <div className="row">
        <button type="button" className="btn" onClick={close}>
          Annuler
        </button>
        <button type="submit" className="btn primary">
          Valider
        </button>
      </div>
    </form>
  );
}

function VersionsDialog({ close }: { close: () => void }) {
  const building = usePlanStore((s) => s.building);
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  useEffect(() => {
    if (building) void listVersions(building.id).then(setRows);
  }, [building]);
  const askRestore = (data: Building) =>
    useUiStore.getState().set({
      dialog: {
        kind: "confirm",
        title: `Restaurer la version ${data.metadata.version} ?`,
        message: "Le plan actuel sera remplacé par cette version (annulable avec « Annuler »).",
        confirmLabel: "Restaurer",
        onConfirm: () => void restoreVersion(data),
      },
    });
  return (
    <>
      <h2>Historique des versions</h2>
      {rows === null && <p>Chargement…</p>}
      {rows?.length === 0 && <p className="muted">Aucune version validée pour l'instant.</p>}
      {rows?.map((r) => (
        <div key={r.id} className="card">
          <div className="grow">
            <strong>Version {r.version}</strong>
            <div className="muted">
              {new Date(r.createdAt).toLocaleString("fr-FR")} · {r.data.levels.length} niveau(x) ·{" "}
              {r.data.levels.reduce((s, l) => s + l.elements.length, 0)} éléments
            </div>
          </div>
          <button className="btn small" onClick={() => askRestore(r.data)}>
            Restaurer
          </button>
        </div>
      ))}
      <button className="btn" onClick={close}>
        Fermer
      </button>
    </>
  );
}

const PRE_LABELS: Record<Exclude<keyof PreprocessOptions, "masks" | "crop">, string> = {
  whiteBalance: "Balance des blancs (papier blanc)",
  glare: "Atténuation des reflets (plexiglas)",
  clahe: "Luminosité / contraste (CLAHE, faible lumière)",
  denoise: "Débruitage",
  sharpen: "Netteté",
};

function PreprocessDialog({ close }: { close: () => void }) {
  const levelId = useUiStore((s) => s.levelId)!;
  const work = useUiStore((s) => s.work[levelId]);
  const [opts, setOpts] = useState<PreprocessOptions>(work?.preprocess ?? DEFAULT_PREPROCESS);
  const [after, setAfter] = useState<RasterImage | null>(null);
  const [timings, setTimings] = useState<StepTiming[]>([]);
  const beforeUrl = useRasterUrl(work?.rectified);
  const afterUrl = useRasterUrl(after);

  useEffect(() => {
    let alive = true;
    void previewPreprocess(levelId, opts).then((res) => {
      if (alive && res) {
        setAfter(res.image);
        setTimings(res.timings);
      }
    });
    return () => {
      alive = false;
    };
  }, [levelId, opts]);

  const toggle = (k: keyof typeof PRE_LABELS) =>
    setOpts({ ...opts, [k]: { ...opts[k], enabled: !opts[k].enabled } });

  return (
    <>
      <h2>Prétraitements</h2>
      {(Object.keys(PRE_LABELS) as (keyof typeof PRE_LABELS)[]).map((k) => (
        <label key={k} className="check">
          <input type="checkbox" checked={opts[k].enabled} onChange={() => toggle(k)} />
          {PRE_LABELS[k]}
        </label>
      ))}
      {opts.clahe.enabled && (
        <label className="muted">
          Intensité du contraste : {opts.clahe.clipLimit.toFixed(1)}
          <input
            type="range"
            min={1}
            max={6}
            step={0.5}
            value={opts.clahe.clipLimit}
            onChange={(e) =>
              setOpts({ ...opts, clahe: { ...opts.clahe, clipLimit: Number(e.target.value) } })
            }
          />
        </label>
      )}
      {work?.rectified ? (
        <div className="compare">
          <figure style={{ margin: 0 }}>
            <figcaption className="muted">Avant</figcaption>
            {beforeUrl && <img src={beforeUrl} alt="Image redressée avant prétraitement" />}
          </figure>
          <figure style={{ margin: 0 }}>
            <figcaption className="muted">
              Après ({Math.round(timings.reduce((s, t) => s + t.ms, 0))} ms)
            </figcaption>
            {afterUrl && <img src={afterUrl} alt="Image après prétraitement" />}
          </figure>
        </div>
      ) : (
        <p className="muted">L'aperçu sera disponible après le premier redressement.</p>
      )}
      <div className="row">
        <button className="btn" onClick={() => setOpts(DEFAULT_PREPROCESS)}>
          Réglages par défaut
        </button>
        <button className="btn" onClick={close}>
          Fermer
        </button>
        <button
          className="btn primary"
          onClick={() => {
            close();
            useUiStore.getState().setWork(levelId, { preprocess: opts });
            if (work?.stage !== "corners") void reprocess(levelId, opts);
          }}
        >
          Appliquer {work?.stage !== "corners" ? "et analyser" : ""}
        </button>
      </div>
    </>
  );
}

export function TimingsPanel({ timings, onClose }: { timings: StepTiming[]; onClose: () => void }) {
  const total = timings.find((t) => t.step === "Total photo → plan");
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal timings" onClick={(e) => e.stopPropagation()}>
        <h2>Temps de traitement</h2>
        <p className="muted">
          Objectif : moins de 10 s entre la photo et le premier plan (maximum 60 s).
        </p>
        <table>
          <tbody>
            {timings
              .filter((t) => t !== total)
              .map((t, i) => (
                <tr key={i}>
                  <td>{stepLabel(t.step)}</td>
                  <td>
                    {t.ms < 1000 ? `${Math.round(t.ms)} ms` : `${(t.ms / 1000).toFixed(2)} s`}
                  </td>
                </tr>
              ))}
            {total && (
              <tr className={`total ${total.ms > 10_000 ? "slow" : ""}`}>
                <td>Total photo → premier plan</td>
                <td>{(total.ms / 1000).toFixed(2)} s</td>
              </tr>
            )}
          </tbody>
        </table>
        <button className="btn" onClick={onClose}>
          Fermer
        </button>
      </div>
    </div>
  );
}
