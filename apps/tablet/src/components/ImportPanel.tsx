/** Étape « Photo » : photographier le plan d'évacuation (ou importer une image, un PDF). */
import { useRef } from "react";
import { cancelRetake, deleteLevel, importFile } from "../app/actions";
import { usePlanStore } from "../store/planStore";
import { WIZARD_STEPS } from "../domain/wizard";
import { Icon } from "./Icon";

export function ImportPanel({
  levelId,
  levelLabel,
  hasPlan,
}: {
  levelId: string;
  levelLabel: string;
  hasPlan: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const onFile = (f: File | undefined) => f && void importFile(f);
  const others = usePlanStore((s) => (s.building?.levels.length ?? 0) > 1);
  return (
    <div className="body">
      <div className="stage import-stage">
        <div className="import-zone">
          <span className="step-count">Étape 1 sur {WIZARD_STEPS.length}</span>
          <h2>Photographiez le plan d'évacuation</h2>
          <p className="muted">
            Niveau « {levelLabel} ». Prenez le plan affiché au mur en entier, de face si possible.
            Tout reste sur la tablette, sans réseau.
          </p>
          <button className="btn primary" onClick={() => camera.current?.click()}>
            <Icon name="camera" /> Prendre une photo
          </button>
          <button className="btn" onClick={() => file.current?.click()}>
            <Icon name="folder" /> Importer un fichier
          </button>
          <p className="muted small">Image (JPG, PNG, WebP, HEIC) ou PDF.</p>
          {hasPlan && (
            <button className="btn link" onClick={() => cancelRetake(levelId)}>
              Garder le plan actuel
            </button>
          )}
          {!hasPlan && others && (
            <button className="btn link" onClick={() => deleteLevel(levelId)}>
              Annuler cet étage
            </button>
          )}
          <input
            ref={camera}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <input
            ref={file}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.pdf,.heic"
            hidden
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </div>
      </div>
    </div>
  );
}
