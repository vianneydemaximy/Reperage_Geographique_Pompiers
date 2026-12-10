/**
 * Scénario de simulation calculé sur le plan numérisé : deux binômes partent de l'entrée des
 * secours, fouillent chacun deux pièces en passant par les couloirs et les portes détectés,
 * puis ressortent (ou, variante « homme à terre », un pompier s'immobilise dans sa seconde
 * pièce). Les trajets sont convertis dans le repère du pompier (origine = entrée) pour être
 * joués par le simulateur existant, qui ajoute bruit et dérive.
 */
import type { Level, Point } from "@reperage/plan-schema";
import type { ScenarioInput } from "@reperage/tracking";
import {
  buildWalkGrid,
  nearestFree,
  pathTo,
  pickTargets,
  pointOf,
  smoothPath,
  walkDistances,
  type WalkGrid,
} from "./planRoutes";
import { fromPlanPoint, type TrackingEntrance } from "./tracking";

export const PLAN_SCENARIO_IDS = {
  explore: "plan-fouille",
  downed: "plan-homme-a-terre",
} as const;
export type PlanScenarioVariant = keyof typeof PLAN_SCENARIO_IDS;

export const PLAN_SCENARIO_NAMES: Record<PlanScenarioVariant, string> = {
  explore: "Fouille de pièces (ce plan)",
  downed: "Pompier immobile (ce plan)",
};

const SPEED_MPS = 0.8;
const SEARCH_S = 6;
const FOLLOW_DELAY_S = 1.5;

/** Mulberry32 : même graine, mêmes pièces (reproductible pour les tests et le rejeu). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Route = { points: Point[]; stops: number[] };

/** Trajet libre de la case `from` à chaque cible successive ; points (m) et indices d'arrivée. */
function routeThrough(g: WalkGrid, from: number, targets: number[]): Route | null {
  const points: Point[] = [pointOf(g, from)];
  const stops: number[] = [];
  let cur = from;
  for (const t of targets) {
    const cells = pathTo(g, walkDistances(g, cur), t);
    if (!cells) return null;
    points.push(...smoothPath(g, cells).slice(1));
    stops.push(points.length - 1);
    cur = t;
  }
  return { points, stops };
}

const length = (pts: Point[], upTo = pts.length - 1): number => {
  let s = 0;
  for (let i = 1; i <= upTo; i++)
    s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return s;
};

export type PlanScenarioResult =
  | { ok: true; scenario: ScenarioInput; routes: Point[][] }
  | { ok: false; reason: string };

/** Construit le scénario ; `reason` explique en français pourquoi c'est impossible. */
export function planScenario(
  level: Level,
  entrance: Pick<TrackingEntrance, "position" | "heading">,
  variant: PlanScenarioVariant = "explore",
  seed = 1,
): PlanScenarioResult {
  const g = buildWalkGrid(level);
  if (!g)
    return { ok: false, reason: "Aucun mur sur ce plan : impossible de tracer des parcours." };
  // Départ : un pas à l'intérieur, face à la direction d'entrée.
  const inward: Point = [
    entrance.position[0] + Math.cos(entrance.heading) * 0.8,
    entrance.position[1] + Math.sin(entrance.heading) * 0.8,
  ];
  const start = nearestFree(g, inward);
  if (start < 0)
    return {
      ok: false,
      reason: "L'entrée des secours est dans un mur : déplacez-la sur une porte.",
    };
  const dist = walkDistances(g, start);
  const rand = rng(seed);
  const targets = pickTargets(g, dist, 4, rand);
  if (targets.length < 2)
    return {
      ok: false,
      reason:
        "Pas assez de pièces accessibles depuis l'entrée : vérifiez les murs et les portes, ou l'emplacement de l'entrée.",
    };
  // Binôme A : pièces 1 et 3 ; binôme B : pièces 2 et 4 (ou ce qui existe).
  const plans = [
    [targets[0]!, targets[2]].filter((t): t is number => t !== undefined),
    [targets[1]!, targets[3]].filter((t): t is number => t !== undefined),
  ];
  const devices: ScenarioInput["devices"] = [];
  const routes: Point[][] = [];
  let duration = 0;
  for (let b = 0; b < plans.length; b++) {
    const downed = variant === "downed" && b === 1;
    const visits = downed ? plans[b]! : [...plans[b]!, start];
    const route = routeThrough(g, start, visits);
    if (!route) continue;
    // Le trajet part exactement de l'entrée (origine du repère pompier).
    const pts: Point[] = [entrance.position, ...route.points];
    const stops = route.stops.map((s) => s + 1);
    const pauses: { atS: number; durationS: number }[] = [];
    let paused = 0;
    for (const s of stops.slice(0, downed ? stops.length : stops.length - 1)) {
      pauses.push({ atS: length(pts, s) / SPEED_MPS + paused, durationS: SEARCH_S });
      paused += SEARCH_S;
    }
    const walkS = length(pts) / SPEED_MPS + paused;
    const local = pts.map((p) => {
      const f = fromPlanPoint(p, entrance);
      return [Math.round(f.x * 100) / 100, Math.round(f.y * 100) / 100] as [number, number];
    });
    const startS = b * 6;
    for (const [k, role] of (["chef", "équipier"] as const).entries()) {
      const id = String(b * 2 + k + 1);
      const offset = startS + k * FOLLOW_DELAY_S;
      const events =
        downed && k === 0
          ? [
              { atS: offset + walkS + 15, status: "prealarm" as const },
              { atS: offset + walkS + 25, status: "immobile" as const },
            ]
          : [];
      devices.push({
        deviceId: id,
        label: `Binôme ${b === 0 ? "A" : "B"} — ${role}`,
        speedMps: SPEED_MPS,
        startS: offset,
        path: local,
        pauses: pauses.map((p) => ({ atS: p.atS + offset, durationS: p.durationS })),
        events,
      });
      duration = Math.max(duration, offset + walkS + (downed ? 40 : 5));
    }
    routes.push(pts);
  }
  if (devices.length === 0)
    return { ok: false, reason: "Aucun parcours possible depuis l'entrée sur ce plan." };
  return {
    ok: true,
    routes,
    scenario: {
      id: PLAN_SCENARIO_IDS[variant],
      name: PLAN_SCENARIO_NAMES[variant],
      description:
        "Parcours calculés sur le plan numérisé : couloirs et portes détectés, pièces choisies automatiquement.",
      durationS: Math.ceil(duration),
      defaults: { packetLoss: 0.03, headingDriftDegPerMin: 2 },
      devices,
    },
  };
}
