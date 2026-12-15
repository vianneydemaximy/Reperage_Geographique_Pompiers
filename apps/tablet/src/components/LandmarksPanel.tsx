/**
 * Étape « Repères » : l'échelle (pour que les distances soient justes) et l'entrée des
 * secours (là où le binôme entre, point de départ du suivi). Deux cartes, chacune avec son
 * état (à faire / fait) et une seule action.
 */
import type { Building, Level } from "@reperage/plan-schema";
import { applyDoorScaleFromDetections, goToStep, rotateEntranceHeading } from "../app/actions";
import { TOOL_HINTS_FR, estimateScaleFromDoors } from "../domain/editing";
import { landmarks } from "../domain/wizard";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";
import { StepPanel } from "./Stepper";

export function LandmarksPanel({ building, level }: { building: Building; level: Level }) {
  const ui = useUiStore();
  const done = landmarks(building, level);
  const entrance =
    building.referenceEntrance?.levelId === level.id ? building.referenceEntrance : undefined;
  const headingDeg =
    entrance?.heading === undefined
      ? null
      : ((Math.round((entrance.heading * 180) / Math.PI) % 360) + 360) % 360;
  const doorEstimate = estimateScaleFromDoors(level);
  const hasEntrance = done.entrance || Boolean(done.entranceElsewhere);
  const both = done.scale && hasEntrance;

  return (
    <StepPanel
      step="landmarks"
      title="Placez deux repères"
      lead="Ils servent à afficher chaque pompier au bon endroit et à la bonne distance."
      footer={
        <>
          {!both && (
            <p className="muted small">
              Vous pouvez continuer sans : les positions seront alors approximatives.
            </p>
          )}
          <button className="btn primary block" onClick={() => void goToStep("done")}>
            Continuer <Icon name="next" />
          </button>
        </>
      }
    >
      <div className={`landmark ${done.scale ? "is-done" : ""}`}>
        <div className="landmark-head">
          <span className="badge-num">{done.scale ? <Icon name="check" size={16} /> : 1}</span>
          <div className="grow">
            <strong>Échelle du plan</strong>
            <p className="muted small" data-testid="scale-status">
              {level.scale.method === "provisional"
                ? level.scale.uncertainty < 0.5
                  ? "Échelle par défaut, estimée d'après les marches d'escalier."
                  : "Échelle par défaut (estimation grossière), à régler si possible."
                : `${(level.scale.metersPerPixel * 100).toFixed(2)} cm/px, ${scaleMethodFr(level.scale.method)}, ±${Math.round(level.scale.uncertainty * 100)} %`}
            </p>
          </div>
        </div>
        {ui.tool === "doorScale" ? (
          <div className="instruction">
            {TOOL_HINTS_FR.doorScale}
            <button className="btn small" onClick={() => ui.setTool("select")}>
              Annuler
            </button>
          </div>
        ) : ui.tool === "calibrate" ? (
          <div className="instruction">
            {TOOL_HINTS_FR.calibrate}
            <button className="btn small" onClick={() => ui.setTool("select")}>
              Annuler
            </button>
          </div>
        ) : (
          <>
            <button
              className={`btn ${done.scale ? "" : "primary"}`}
              onClick={() => ui.setTool("doorScale")}
            >
              <Icon name="door" /> Échelle par porte (90 cm)
            </button>
            <div className="quiet-actions">
              {doorEstimate && (
                <button
                  className="btn"
                  onClick={() =>
                    ui.set({
                      dialog: {
                        kind: "confirm",
                        title: "Estimer l'échelle avec les portes ?",
                        message: `${doorEstimate.doorCount} porte(s) détectée(s)${doorEstimate.unverifiedCount ? `, dont ${doorEstimate.unverifiedCount} non vérifiée(s)` : ""}, supposées larges de 90 cm : ${(doorEstimate.metersPerPixel * 100).toFixed(2)} cm/px (±${Math.round(doorEstimate.uncertainty * 100)} %).`,
                        confirmLabel: "Appliquer",
                        onConfirm: applyDoorScaleFromDetections,
                      },
                    })
                  }
                >
                  Estimer avec les {doorEstimate.doorCount} portes détectées
                </button>
              )}
              <button className="btn" onClick={() => ui.setTool("calibrate")}>
                <Icon name="ruler" /> Autre distance connue
              </button>
            </div>
          </>
        )}
      </div>

      <div className={`landmark ${hasEntrance ? "is-done" : ""}`}>
        <div className="landmark-head">
          <span className="badge-num">{hasEntrance ? <Icon name="check" size={16} /> : 2}</span>
          <div className="grow">
            <strong>Entrée des secours</strong>
            <p className="muted small">
              {entrance
                ? "Placée (cercle orange). Le suivi part de ce point."
                : done.entranceElsewhere
                  ? `Déjà placée sur l'étage « ${done.entranceElsewhere} » : rien à faire ici.`
                  : "La porte par laquelle le binôme entre dans le bâtiment."}
            </p>
          </div>
        </div>
        {ui.tool === "entrance" || ui.tool === "entranceHeading" ? (
          <div className="instruction">
            {TOOL_HINTS_FR[ui.tool]}
            <button className="btn small" onClick={() => ui.setTool("select")}>
              Annuler
            </button>
          </div>
        ) : (
          <button
            className={`btn ${hasEntrance ? "" : done.scale ? "primary" : ""}`}
            onClick={() => ui.setTool("entrance")}
          >
            <Icon name="enter" />{" "}
            {entrance
              ? "Déplacer l'entrée"
              : done.entranceElsewhere
                ? "Déplacer l'entrée sur cet étage"
                : "Désigner l'entrée des secours"}
          </button>
        )}
        {entrance && (
          <div data-testid="entrance-heading" className="heading-control">
            <p className="muted small">
              Direction d'entrée (flèche orange) :{" "}
              {headingDeg === null ? "non définie" : `${headingDeg}°`}
            </p>
            <div className="grid2">
              <button
                className="btn small"
                onClick={() => rotateEntranceHeading(-Math.PI / 12)}
                aria-label="Tourner la direction d'entrée de 15° à gauche"
              >
                <Icon name="rotateLeft" size={20} /> 15°
              </button>
              <button
                className="btn small"
                onClick={() => rotateEntranceHeading(Math.PI / 12)}
                aria-label="Tourner la direction d'entrée de 15° à droite"
              >
                <Icon name="rotateRight" size={20} /> 15°
              </button>
            </div>
            <button className="btn link" onClick={() => ui.setTool("entranceHeading")}>
              Pointer la direction sur le plan
            </button>
          </div>
        )}
      </div>
    </StepPanel>
  );
}

function scaleMethodFr(m: string): string {
  return (
    {
      scaleBar: "barre d'échelle",
      dimension: "cote",
      manual: "étalonnage manuel",
      doorWidth: "estimation (largeur des portes)",
      provisional: "provisoire",
    }[m] ?? m
  );
}
