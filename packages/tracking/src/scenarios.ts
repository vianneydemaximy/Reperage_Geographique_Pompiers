/**
 * Scénarios fournis. Source de vérité : les fichiers `packages/tracking/scenarios/*.json`
 * (éditables sans toucher au code, réutilisables par la vraie station). Ce module les importe
 * et les valide au chargement : un JSON invalide fait échouer l'import (et les tests).
 */
import couloirPorteDetresse from "../scenarios/couloir-porte-detresse.json";
import homme from "../scenarios/homme-a-terre.json";
import perteLiaison from "../scenarios/perte-liaison.json";
import quatrePompiers from "../scenarios/quatre-pompiers.json";
import { ScenarioSchema, type Scenario } from "./simulator";

export const SCENARIOS: readonly Scenario[] = [
  couloirPorteDetresse,
  quatrePompiers,
  perteLiaison,
  homme,
].map((raw) => ScenarioSchema.parse(raw));

export const DEFAULT_SCENARIO_ID = "quatre-pompiers";

export function getScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}
