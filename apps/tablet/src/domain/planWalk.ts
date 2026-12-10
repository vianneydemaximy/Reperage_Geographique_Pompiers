/**
 * Trajets de la simulation calculés sur le plan numérisé : chaque binôme part de
 * l'entrée, rejoint une pièce par les couloirs et les portes (planificateur de
 * planRoutes.ts) puis revient. Les points sont convertis dans le repère du pied,
 * pour que la fausse passerelle émette les mêmes trames que le vrai montage.
 * Seuls les trajets changent : le scénario d'alarmes reste celui de simulation.ts.
 */
import type { Level, Point } from "@reperage/plan-schema";
import type { PlanFrame } from "./beaconFrame";
import {
  buildWalkGrid,
  nearestFree,
  pathTo,
  pickTargets,
  smoothPath,
  walkDistances,
} from "./planRoutes";
import { DEFAULT_SCENARIOS, type Scenario } from "./simulation";

/** Inverse de `beaconToPlan` pour un binôme sans calage (allumé à l'entrée). */
export function planToBeacon(p: Point, f: PlanFrame): Point {
  const dx = p[0] - f.entrance[0];
  const dy = p[1] - f.entrance[1];
  const c = Math.cos(f.entryAngle);
  const s = Math.sin(f.entryAngle);
  return [
    (c * dx + s * dy) / f.distanceScale,
    ((c * dy - s * dx) / f.distanceScale) * (f.mirror ? -1 : 1),
  ];
}

/**
 * Scénarios dont les trajets suivent le plan, ou `null` si c'est impossible
 * (pas d'entrée, pas de murs, pas assez de pièces accessibles).
 */
export function planScenarios(
  level: Level,
  frame: PlanFrame,
  rand: () => number,
): Scenario[] | null {
  if (!frame.hasEntrance) return null;
  const g = buildWalkGrid(level);
  if (!g) return null;
  // Départ : un pas à l'intérieur, dans la direction d'entrée.
  const start = nearestFree(g, [
    frame.entrance[0] + Math.cos(frame.entryAngle) * 0.8,
    frame.entrance[1] + Math.sin(frame.entryAngle) * 0.8,
  ]);
  if (start < 0) return null;
  const fromStart = walkDistances(g, start);
  const targets = pickTargets(g, fromStart, DEFAULT_SCENARIOS.length, rand);
  if (targets.length < DEFAULT_SCENARIOS.length) return null;
  const scenarios: Scenario[] = [];
  for (const [i, sc] of DEFAULT_SCENARIOS.entries()) {
    const cells = pathTo(g, fromStart, targets[i]!);
    if (!cells) return null;
    const out = smoothPath(g, cells);
    // Aller, retour, puis on repasse par l'entrée avant de boucler.
    const round = [...out, ...[...out].reverse().slice(1)];
    const route: Point[] = [[0, 0], ...round.map((p) => planToBeacon(p, frame)), [0, 0]];
    scenarios.push({ ...sc, route, loopFrom: 1 });
  }
  return scenarios;
}
