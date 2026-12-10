/**
 * Étape « Prêt » : récapitulatif en quatre lignes (fait / à revoir, avec le lien vers
 * l'étape concernée), puis une seule action : valider le plan.
 */
import type { Building, Level } from "@reperage/plan-schema";
import { addLevel, goToStep, validatePlan } from "../app/actions";
import { landmarks, legendRows, unidentifiedQueue, type WizardStep } from "../domain/wizard";
import { useUiStore } from "../store/uiStore";
import { Icon } from "./Icon";
import { StepPanel } from "./Stepper";

type Line = { ok: boolean; title: string; text: string; step: WizardStep };

export function FinishPanel({ building, level }: { building: Building; level: Level }) {
  const ui = useUiStore();
  const count = (k: string) => legendRows(level).find((r) => r.kind === k)?.count ?? 0;
  const unknown = unidentifiedQueue(level).length;
  const marks = landmarks(building, level);
  const ocrRunning = Object.values(ui.work).some((w) => w?.ocr === "running");

  const lines: Line[] = [
    {
      ok: count("wall") > 0,
      title: "Plan analysé",
      text: [
        plural(count("wall"), "mur", "murs"),
        plural(count("door"), "porte", "portes"),
        plural(count("emergencyExit"), "issue de secours", "issues de secours"),
      ].join(", "),
      step: "review",
    },
    {
      ok: unknown === 0,
      title:
        unknown === 0
          ? "Symboles identifiés"
          : plural(unknown, "symbole non identifié", "symboles non identifiés"),
      text: unknown === 0 ? "Aucun « ? » sur le plan." : "Ils resteront affichés avec un « ? ».",
      step: "review",
    },
    {
      ok: marks.scale,
      title: marks.scale ? "Échelle réglée" : "Échelle provisoire",
      text: marks.scale ? "Distances fiables." : "Les distances seront approximatives.",
      step: "landmarks",
    },
    {
      ok: marks.entrance,
      title: marks.entrance ? "Entrée des secours placée" : "Entrée des secours non placée",
      text: marks.entrance
        ? "Point de départ du suivi."
        : "Le suivi n'aura pas de point de départ.",
      step: "landmarks",
    },
  ];
  const allOk = lines.every((l) => l.ok);

  return (
    <StepPanel
      step="done"
      title={allOk ? "Le plan est prêt" : "Presque prêt"}
      lead={
        allOk
          ? "Validez pour l'enregistrer. Vous pourrez ensuite lancer le suivi du binôme."
          : "Vous pouvez valider maintenant ou revenir sur les points signalés."
      }
      footer={
        <>
          {ocrRunning && (
            <p className="muted small">
              <span className="spinner inline" /> Lecture du texte en cours… quelques secondes.
            </p>
          )}
          <button
            className="btn primary block"
            onClick={() => void validatePlan()}
            disabled={ocrRunning || !level.source}
          >
            <Icon name="check" /> Valider le plan
          </button>
        </>
      }
    >
      <ul className="summary">
        {lines.map((l) => (
          <li key={l.title} className={l.ok ? "ok" : "todo"}>
            <span className="mark">
              <Icon name={l.ok ? "check" : "warn"} size={18} />
            </span>
            <span className="grow">
              <strong>{l.title}</strong>
              <span className="muted small">{l.text}</span>
            </span>
            {!l.ok && (
              <button className="btn small" onClick={() => void goToStep(l.step)}>
                Revoir
              </button>
            )}
          </li>
        ))}
      </ul>
      <section className="quiet-actions">
        <button
          className="btn"
          onClick={() =>
            ui.set({
              dialog: {
                kind: "prompt",
                title: "Ajouter un niveau",
                label: "Libellé tel qu'écrit sur le plan (RDC, R+1, Niveau -1…)",
                onSubmit: (v) => v.trim() && addLevel(v.trim()),
              },
            })
          }
        >
          <Icon name="plus" /> Ajouter un autre niveau
        </button>
      </section>
    </StepPanel>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
