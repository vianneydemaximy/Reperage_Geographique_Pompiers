/**
 * État du suivi des binômes, en mémoire uniquement. Séparé de planStore : une
 * intervention n'entre ni dans l'historique annuler/rétablir ni dans le plan
 * versionné. La logique est dans domain/tracking.ts et app/trackingActions.ts.
 */
import { create } from "zustand";
import type { Point } from "@reperage/plan-schema";
import type { DataCheck } from "../domain/dataCheck";
import type { TeamCalibration } from "../domain/beaconFrame";
import type { MatchState } from "../domain/mapMatching";
import { EMPTY_TRACKING, type TrackingState } from "../domain/tracking";
import type { MatchState as FilterState } from "../domain/particleFilter";
import type { SourceStatus } from "../services/gateway";

/** Recalage affiché : aucun (mesures brutes), glissement sur les murs, filtre particulaire. */
export type SnapMode = "off" | "walls" | "particles";

/** Résultat du filtre particulaire, avec la même forme d'affichage que le glissement. */
export type ParticleMatch = MatchState & { filter: FilterState };

export type SourceKind = "none" | "serial" | "simulation";

/** Portion de trajet d'un étage quitté, figée en coordonnées du plan. */
export type PastTrail = { teamId: string; levelId: string; points: Point[] };

/** Passage franchi par un binôme alors que le plan y montre un mur. */
export type DetectedOpening = {
  id: string;
  levelId: string;
  position: Point;
  /** Orientation du mur franchi (rad). */
  angle: number;
  teamId: string;
  at: number;
  /** Ajoutée au plan comme porte par le chef. */
  addedToPlan: boolean;
};

type TrackingStoreState = {
  source: SourceKind;
  status: SourceStatus | null;
  tracking: TrackingState;
  /** Calage par binôme (absent = valeurs par défaut : allumé à l'entrée). */
  calibrations: Record<string, TeamCalibration>;
  /** Niveau choisi à la main par le chef, par binôme. */
  teamLevels: Record<string, string>;
  /** Dernier changement d'étage par binôme : les mesures antérieures sont figées. */
  floorSince: Record<string, number>;
  pastTrails: PastTrail[];
  /** Victimes d'un étage quitté : position figée, insensible aux recalages suivants. */
  pinnedVictims: Record<string, Point>;
  /** Alarme acquittée : binôme → début (stateSince) de l'alarme acquittée. */
  acked: Record<string, number>;
  selectedTeam: string | null;
  /** Binôme en cours de recalage (le prochain toucher sur le plan le place). */
  recalTeam: string | null;
  /** Après « Réinitialiser l'opération » : le prochain toucher place le point de départ. */
  placingStart: boolean;
  /** Après une réinitialisation : chaque binôme est engagé au départ à sa 1re trame. */
  autoEngage: boolean;
  soundOn: boolean;
  /** Méthode de recalage affichée ; les deux sont calculées en parallèle. */
  snapMode: SnapMode;
  /** Recalage sur les murs, par binôme (absent = pas encore de position). */
  matching: Record<string, MatchState>;
  /** Idem par filtre particulaire. */
  particles: Record<string, ParticleMatch>;
  openings: DetectedOpening[];
  /** Position recalée de chaque victime au moment du signalement. */
  victimPositions: Record<string, Point>;
  /** Horloge de l'affichage (rafraîchie 2 fois par seconde). */
  now: number;
  linesReceived: number;
  invalidLines: number;
  lastLineAt: number | null;
  startedAt: number | null;
  /** « Test de récupération de données » de la source courante ou dernière. */
  check: DataCheck | null;
  set(p: Partial<TrackingStoreState>): void;
};

export const useTrackingStore = create<TrackingStoreState>((set) => ({
  source: "none",
  status: null,
  tracking: EMPTY_TRACKING,
  calibrations: {},
  teamLevels: {},
  floorSince: {},
  pastTrails: [],
  pinnedVictims: {},
  acked: {},
  selectedTeam: null,
  recalTeam: null,
  placingStart: false,
  autoEngage: false,
  soundOn: false,
  snapMode: "walls",
  matching: {},
  particles: {},
  openings: [],
  victimPositions: {},
  now: Date.now(),
  linesReceived: 0,
  invalidLines: 0,
  lastLineAt: null,
  startedAt: null,
  check: null,
  set: (p) => set(p),
}));

/** Recalage à afficher pour un binôme selon le mode choisi (undefined = mesure brute). */
export function shownMatch(
  st: Pick<TrackingStoreState, "snapMode" | "matching" | "particles">,
  teamId: string,
): MatchState | undefined {
  if (st.snapMode === "walls") return st.matching[teamId];
  if (st.snapMode === "particles") return st.particles[teamId];
  return undefined;
}
