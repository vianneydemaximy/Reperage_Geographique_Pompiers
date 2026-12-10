/** État du suivi en direct (non persistant ; le journal RETEX est géré à part). */
import { create } from "zustand";
import type { Point } from "@reperage/plan-schema";
import { DEFAULT_STATION_URL, type SourceStatus } from "@reperage/tracking";
import { EMPTY_TRACKING, type TrackingState } from "../domain/tracking";

export type SourceKind = "simulator" | "station";

const savedUrl = (): string => {
  try {
    return localStorage.getItem("stationUrl") ?? DEFAULT_STATION_URL;
  } catch {
    return DEFAULT_STATION_URL;
  }
};

type TrackingUi = {
  state: TrackingState;
  /** Plan pour lequel `state` a été construit (remis à zéro si on suit un autre plan). */
  buildingId: string | null;
  /** Repère du plan de l'affichage en mémoire (voir trackingPlanKey). */
  planKey: string | null;
  /** Réception demandée par l'utilisateur (reste vraie pendant les reconnexions). */
  running: boolean;
  /** Session du journal en cours de rejeu (null = direct). */
  replaying: string | null;
  /** Incrémenté quand le journal change (rechargement de la liste). */
  journalVersion: number;
  sourceKind: SourceKind;
  sourceStatus: SourceStatus | null;
  /** Horloge d'affichage (ms), rafraîchie 4 fois par seconde pendant le suivi. */
  now: number;
  /** Pompier sélectionné (centré, surligné). */
  followId: string | null;
  scenarioId: string;
  rateHz: 1 | 2;
  speed: 1 | 2 | 4;
  stationUrl: string;
  /** Parcours tracés au doigt pour le simulateur (mètres du plan), un par pompier. */
  drawnPaths: Point[][];
  drawing: boolean;
  /** Recaler les positions sur les murs du plan (docs/adr/0016). */
  mapMatching: boolean;
  /** Afficher aussi la trace brute des boîtiers (comparaison avec la trace recalée). */
  showRawTrail: boolean;
  set(p: Partial<TrackingUi>): void;
};

export const useTrackingStore = create<TrackingUi>((set) => ({
  state: EMPTY_TRACKING,
  buildingId: null,
  planKey: null,
  running: false,
  replaying: null,
  journalVersion: 0,
  sourceKind: "simulator",
  sourceStatus: null,
  now: Date.now(),
  followId: null,
  scenarioId: "plan-fouille",
  rateHz: 1,
  speed: 1,
  stationUrl: savedUrl(),
  drawnPaths: [],
  drawing: false,
  mapMatching: true,
  showRawTrail: false,
  set: (p) => set(p),
}));
