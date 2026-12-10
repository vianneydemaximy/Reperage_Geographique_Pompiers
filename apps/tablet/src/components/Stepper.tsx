/**
 * Indicateur du parcours (Photo → Cadrage → Vérification → Repères → Prêt). Toujours
 * visible en haut de l'écran pendant la numérisation : on sait où l'on est et ce qui reste.
 * Une étape déjà franchie se rouvre d'un toucher ; une étape à venir n'est pas cliquable
 * tant que le plan n'est pas analysé.
 */
import { goToStep } from "../app/actions";
import { WIZARD_STEPS, stepIndex, type WizardStep } from "../domain/wizard";
import { Icon } from "./Icon";

export function Stepper({ current, hasPlan }: { current: WizardStep; hasPlan: boolean }) {
  const at = stepIndex(current);
  return (
    <nav className="stepper" aria-label="Étapes de la numérisation">
      <ol>
        {WIZARD_STEPS.map((s, i) => {
          const state = i < at ? "done" : i === at ? "current" : "todo";
          // Après l'analyse, toutes les étapes sont accessibles ; avant, seulement les précédentes.
          const reachable = i !== at && (i < at || hasPlan);
          return (
            <li key={s.id} className={state}>
              <button
                type="button"
                onClick={() => void goToStep(s.id)}
                disabled={!reachable}
                aria-current={state === "current" ? "step" : undefined}
                aria-label={`Étape ${i + 1} : ${s.label}${state === "done" ? " (faite)" : ""}`}
              >
                <span className="dot">
                  {state === "done" ? <Icon name="check" size={16} /> : i + 1}
                </span>
                <span className="label">{s.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Cadre commun d'un panneau d'étape : une question en titre, une phrase d'explication,
 * le contenu, puis une seule action principale en bas (toujours au même endroit).
 */
export function StepPanel({
  step,
  title,
  lead,
  children,
  footer,
}: {
  step: WizardStep;
  title: string;
  lead: string;
  children?: React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <aside className="side step-panel">
      <header className="step-head">
        <span className="step-count">
          Étape {stepIndex(step) + 1} sur {WIZARD_STEPS.length}
        </span>
        <h2>{title}</h2>
        <p>{lead}</p>
      </header>
      <div className="step-body">{children}</div>
      <footer className="step-foot">{footer}</footer>
    </aside>
  );
}
