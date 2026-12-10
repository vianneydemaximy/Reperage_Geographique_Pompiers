/**
 * Mesure du recalage : on connaît le vrai trajet des pompiers simulés, on peut donc chiffrer
 * l'écart entre la position affichée et la vraie, avec et sans recalage. Sert aux tests et au
 * script de mesure sur les photos de l'école (docs/adr/0016-recalage-sur-les-murs.md).
 */
import type { Building, Point } from "@reperage/plan-schema";
import { simulate, type ScenarioInput } from "@reperage/tracking";
import { lineOfSight } from "./planRoutes";
import { matchGrid } from "./mapMatch";
import {
  EMPTY_TRACKING,
  reduceMessage,
  toPlanPoint,
  type TrackingEntrance,
  type TrackingState,
} from "./tracking";

export type ErrorStats = {
  /** Écart moyen, 95e centile et maximum (m) entre position affichée et vraie position. */
  mean: number;
  p95: number;
  max: number;
  /** Déplacements affichés qui traversent un mur du plan. */
  wallCrossings: number;
};

export type MatchingEvaluation = {
  raw: ErrorStats;
  matched: ErrorStats;
  messages: number;
  /** Mises à jour où le filtre n'a trouvé aucune hypothèse cohérente avec les murs. */
  collapses: number;
};

export type DriftOptions = {
  headingDriftDegPerMin: number;
  noiseM: number;
  packetLoss?: number;
  seed?: number;
};

function stats(errors: number[], crossings: number): ErrorStats {
  const sorted = [...errors].sort((a, b) => a - b);
  const r = (v: number) => Math.round(v * 100) / 100;
  return {
    mean: r(errors.reduce((s, e) => s + e, 0) / Math.max(1, errors.length)),
    p95: r(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
    max: r(sorted[sorted.length - 1] ?? 0),
    wallCrossings: crossings,
  };
}

/** Joue le scénario sans erreur (vérité) puis avec dérive et bruit, avec et sans recalage. */
export function evaluateMatching(
  building: Building,
  entrance: TrackingEntrance,
  scenario: ScenarioInput,
  drift: DriftOptions,
): MatchingEvaluation {
  const truth = simulate(scenario, {
    rateHz: 2,
    noiseM: 0,
    headingDriftDegPerMin: 0,
    packetLoss: 0,
  });
  const truthAt = new Map<string, Point>();
  for (const e of truth)
    truthAt.set(`${e.message.deviceId}#${e.message.seq}`, toPlanPoint(e.message, entrance).m);
  const measured = simulate(scenario, {
    rateHz: 2,
    noiseM: drift.noiseM,
    headingDriftDegPerMin: drift.headingDriftDegPerMin,
    packetLoss: drift.packetLoss ?? 0.03,
    seed: drift.seed ?? 1,
  });

  const level = building.levels.find((l) => l.id === entrance.levelId)!;
  const grid = matchGrid(level);
  const run = (mapMatching: boolean) => {
    let state: TrackingState = EMPTY_TRACKING;
    const errors: number[] = [];
    let crossings = 0;
    for (const e of measured) {
      const prev = state.devices[e.message.deviceId]?.pose.m;
      state = reduceMessage(
        state,
        { ...e.message, receivedAt: e.atMs },
        { building, entrance, mapMatching },
      );
      const d = state.devices[e.message.deviceId]!;
      const t = truthAt.get(`${e.message.deviceId}#${e.message.seq}`);
      if (t) errors.push(Math.hypot(d.pose.m[0] - t[0], d.pose.m[1] - t[1]));
      if (prev && grid && !lineOfSight(grid, prev, d.pose.m)) crossings++;
    }
    return { errors, crossings, state };
  };
  const raw = run(false);
  const matched = run(true);
  const collapses = Object.values(matched.state.devices).reduce(
    (s, d) => s + (d.match?.collapses ?? 0),
    0,
  );
  return {
    raw: stats(raw.errors, raw.crossings),
    matched: stats(matched.errors, matched.crossings),
    messages: measured.length,
    collapses,
  };
}
