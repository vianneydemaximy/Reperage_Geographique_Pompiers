/**
 * Suivi des binômes : état construit trame après trame. Fonctions pures,
 * sans horloge ni navigateur (le temps `now` est passé en paramètre).
 *
 * Les positions restent dans le repère du pied : la conversion vers le plan
 * (beaconFrame.ts) est faite à l'affichage, pour qu'un recalage ou un
 * changement d'axage s'applique aussi au trajet déjà parcouru.
 */
import type { Building, Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";
import type { BeaconState, PositionMessage, TelemetryMessage } from "./telemetry";

export const STATE_LABELS_FR: Record<BeaconState, string> = {
  NORMAL: "Normal",
  PREALARME: "Pré-alarme",
  ALARME: "Alarme",
  DETRESSE: "Détresse",
};

export type TrailPoint = { p: Point; levelId: string | null; at: number };

export type Team = {
  id: string;
  /** Rang d'arrivée : sert à choisir la couleur du trajet. */
  index: number;
  firstAt: number;
  lastAt: number;
  /** Position actuelle (m, repère du pied). */
  position: Point;
  /** Direction (rad, repère du pied), null tant qu'elle est inconnue. */
  heading: number | null;
  headingSource: "compass" | "motion" | null;
  /** Dernier point ayant servi à calculer la direction du mouvement. */
  headingRef: Point;
  state: BeaconState;
  stateSince: number;
  steps: number;
  /** Distance parcourue (m, repère du pied). */
  distance: number;
  /** Élévation estimée par le pied (m), null si absente de la trame. */
  elevation: number | null;
  beaconFloor: number;
  battery: number | null;
  rssi: number | null;
  snr: number | null;
  hops: number;
  footOk: boolean | null;
  torsoSensorOk: boolean | null;
  immobileS: number | null;
  footBattery: number | null;
  footRssi: number | null;
  lastSeq: number | null;
  received: number;
  missed: number;
  trail: TrailPoint[];
};

export type Victim = {
  id: string;
  teamId: string;
  position: Point;
  levelId: string | null;
  at: number;
};

export type EventLevel = "info" | "ok" | "warn" | "alarm" | "victim";

export type TrackingEvent = {
  id: number;
  at: number;
  teamId: string;
  level: EventLevel;
  text: string;
};

export type TrackingState = {
  teams: Record<string, Team>;
  victims: Victim[];
  events: TrackingEvent[];
  /** Binômes actuellement « sans nouvelles ». */
  stale: string[];
  nextEventId: number;
};

export const EMPTY_TRACKING: TrackingState = {
  teams: {},
  victims: [],
  events: [],
  stale: [],
  nextEventId: 1,
};

/** Niveau du plan où afficher un binôme (choix du chef ou étage de la balise). */
export type LevelResolver = (teamId: string, beaconFloor: number) => string | null;

type Cfg = Pick<TrackingConfig, "headingFromMotionMinM" | "maxTrailPoints">;

const MAX_EVENTS = 200;
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pushEvents(
  s: TrackingState,
  list: Omit<TrackingEvent, "id">[],
): { state: TrackingState; events: TrackingEvent[] } {
  if (list.length === 0) return { state: s, events: [] };
  const events = list.map((e, i) => ({ ...e, id: s.nextEventId + i }));
  return {
    state: {
      ...s,
      // Journal : le plus récent en premier.
      events: [...[...events].reverse(), ...s.events].slice(0, MAX_EVENTS),
      nextEventId: s.nextEventId + list.length,
    },
    events,
  };
}

function stateEvent(teamId: string, state: BeaconState, at: number): Omit<TrackingEvent, "id"> {
  switch (state) {
    case "PREALARME":
      return { at, teamId, level: "warn", text: "Pré-alarme : immobile depuis 20 s" };
    case "ALARME":
      return { at, teamId, level: "alarm", text: "ALARME d'immobilité" };
    case "DETRESSE":
      return { at, teamId, level: "alarm", text: "DÉTRESSE (bouton)" };
    default:
      return { at, teamId, level: "ok", text: "Retour à la normale" };
  }
}

/** Trames perdues entre deux numéros de séquence (compteur sur 8 bits). */
export function missedBetween(prev: number | null, seq: number | null): number {
  if (prev === null || seq === null) return 0;
  const gap = (((seq - prev) % 256) + 256) % 256;
  // 0 = doublon ; un grand saut = redémarrage de la ceinture, pas des pertes.
  return gap >= 1 && gap <= 64 ? gap - 1 : 0;
}

function newTeam(m: PositionMessage, index: number, now: number): Team {
  return {
    id: m.id,
    index,
    firstAt: now,
    lastAt: now,
    position: m.position,
    heading: null,
    headingSource: null,
    headingRef: m.position,
    state: m.state,
    stateSince: now,
    steps: m.steps,
    distance: 0,
    elevation: m.elevation,
    beaconFloor: m.floor,
    battery: m.battery,
    rssi: m.rssi,
    snr: m.snr,
    hops: m.hops,
    footOk: m.footOk,
    torsoSensorOk: m.torsoSensorOk,
    immobileS: m.immobileS,
    footBattery: m.footBattery,
    footRssi: m.footRssi,
    lastSeq: m.seq,
    received: 0,
    missed: 0,
    trail: [],
  };
}

function applyPosition(
  s: TrackingState,
  m: PositionMessage,
  now: number,
  levelOf: LevelResolver,
  cfg: Cfg,
): { state: TrackingState; events: TrackingEvent[] } {
  const prev = s.teams[m.id];
  const ev: Omit<TrackingEvent, "id">[] = [];
  const base = prev ?? newTeam(m, Object.keys(s.teams).length, now);
  if (!prev) {
    ev.push({ at: now, teamId: m.id, level: "info", text: "Connecté au réseau" });
    if (m.state !== "NORMAL") ev.push(stateEvent(m.id, m.state, now));
  }

  // Direction : cap du pied s'il est transmis, sinon sens du déplacement.
  let { heading, headingSource, headingRef } = base;
  if (m.heading !== null) {
    heading = (m.heading * Math.PI) / 180;
    headingSource = "compass";
    headingRef = m.position;
  } else if (dist(m.position, headingRef) >= cfg.headingFromMotionMinM) {
    heading = Math.atan2(m.position[1] - headingRef[1], m.position[0] - headingRef[0]);
    headingSource = "motion";
    headingRef = m.position;
  }

  if (prev && prev.state !== m.state) ev.push(stateEvent(m.id, m.state, now));
  if (prev && prev.footOk !== false && m.footOk === false)
    ev.push({ at: now, teamId: m.id, level: "warn", text: "Capteur du pied perdu" });
  if (prev && prev.footOk === false && m.footOk === true)
    ev.push({ at: now, teamId: m.id, level: "ok", text: "Capteur du pied retrouvé" });
  if (m.torsoSensorOk === false && base.torsoSensorOk !== false)
    ev.push({
      at: now,
      teamId: m.id,
      level: "warn",
      text: "Capteur de torse absent : alarme d'immobilité inactive",
    });

  const levelId = levelOf(m.id, m.floor);
  const last = base.trail[base.trail.length - 1];
  const trail =
    !last || last.levelId !== levelId || dist(last.p, m.position) > 0.3
      ? [...base.trail, { p: m.position, levelId, at: now }].slice(-cfg.maxTrailPoints)
      : base.trail;

  const team: Team = {
    ...base,
    lastAt: now,
    position: m.position,
    heading,
    headingSource,
    headingRef,
    state: m.state,
    stateSince: prev && prev.state === m.state ? prev.stateSince : now,
    steps: m.steps,
    distance: base.distance + (prev ? dist(prev.position, m.position) : 0),
    elevation: m.elevation ?? base.elevation,
    beaconFloor: m.floor,
    battery: m.battery,
    rssi: m.rssi,
    snr: m.snr,
    hops: m.hops,
    footOk: m.footOk,
    torsoSensorOk: m.torsoSensorOk ?? base.torsoSensorOk,
    immobileS: m.immobileS,
    footBattery: m.footBattery ?? base.footBattery,
    footRssi: m.footRssi,
    lastSeq: m.seq ?? base.lastSeq,
    received: base.received + 1,
    missed: base.missed + (prev ? missedBetween(prev.lastSeq, m.seq) : 0),
    trail,
  };
  return pushEvents({ ...s, teams: { ...s.teams, [m.id]: team } }, ev);
}

/** Intègre une trame reçue. Renvoie le nouvel état et les événements produits. */
export function applyMessage(
  s: TrackingState,
  m: TelemetryMessage,
  now: number,
  levelOf: LevelResolver,
  cfg: Cfg,
): { state: TrackingState; events: TrackingEvent[] } {
  if (m.type === "position") return applyPosition(s, m, now, levelOf, cfg);
  const team = s.teams[m.id];
  const victim: Victim = {
    id: `v${s.nextEventId}`,
    teamId: m.id,
    position: m.position,
    levelId: levelOf(m.id, m.floor),
    at: now,
  };
  const next = { ...s, victims: [...s.victims, victim] };
  const text = team ? "Victime signalée" : "Victime signalée (binôme pas encore localisé)";
  return pushEvents(next, [{ at: now, teamId: m.id, level: "victim", text }]);
}

/**
 * Met à jour la liste des binômes « sans nouvelles » (aucune trame depuis
 * `staleAfterMs`) et journalise les pertes et retours de liaison.
 */
export function updateStale(
  s: TrackingState,
  now: number,
  staleAfterMs: number,
): { state: TrackingState; events: TrackingEvent[] } {
  const stale = Object.values(s.teams)
    .filter((t) => now - t.lastAt > staleAfterMs)
    .map((t) => t.id)
    .sort();
  if (stale.join() === s.stale.join()) return { state: s, events: [] };
  const ev: Omit<TrackingEvent, "id">[] = [];
  for (const id of stale)
    if (!s.stale.includes(id))
      ev.push({ at: now, teamId: id, level: "alarm", text: "Liaison perdue : aucune nouvelle" });
  for (const id of s.stale)
    if (!stale.includes(id) && s.teams[id])
      ev.push({ at: now, teamId: id, level: "ok", text: "Liaison rétablie" });
  return pushEvents({ ...s, stale }, ev);
}

/** Part des trames reçues (0–1), null tant qu'on n'a pas assez d'historique. */
export function linkQuality(t: Team): number | null {
  const total = t.received + t.missed;
  return total < 3 ? null : t.received / total;
}

/** Barres de signal (0–4) d'après le RSSI LoRa reçu par la passerelle. */
export function signalBars(rssi: number | null): number {
  if (rssi === null) return 0;
  if (rssi >= -80) return 4;
  if (rssi >= -95) return 3;
  if (rssi >= -105) return 2;
  if (rssi >= -115) return 1;
  return 0;
}

export const isAlarm = (s: BeaconState) => s === "ALARME" || s === "DETRESSE";

/** Ajoute une entrée au journal (ex. action du chef). */
export function logEvent(
  s: TrackingState,
  teamId: string,
  level: EventLevel,
  text: string,
  now: number,
): TrackingState {
  return pushEvents(s, [{ at: now, teamId, level, text }]).state;
}

/**
 * Niveau du plan où afficher un binôme : choix manuel du chef, sinon étage
 * envoyé par la balise (si on lui fait confiance), sinon niveau de l'entrée
 * de secours, sinon rez-de-chaussée.
 */
export function resolveLevel(
  building: Building | null,
  manual: string | undefined,
  beaconFloor: number,
  useBeaconFloor: boolean,
): string | null {
  if (!building) return null;
  if (manual && building.levels.some((l) => l.id === manual)) return manual;
  if (useBeaconFloor) {
    const byFloor = building.levels.find((l) => l.order === beaconFloor);
    if (byFloor) return byFloor.id;
  }
  return (
    building.referenceEntrance?.levelId ??
    building.levels.find((l) => l.order === 0)?.id ??
    building.levels[0]?.id ??
    null
  );
}

/**
 * « Réinitialiser le tracé » : chaque trajet repart de la position actuelle.
 * Positions, états, calages, victimes et journal sont conservés.
 */
export function clearTrails(s: TrackingState, now: number): TrackingState {
  const teams: Record<string, Team> = {};
  for (const [id, t] of Object.entries(s.teams)) {
    const levelId = t.trail[t.trail.length - 1]?.levelId ?? null;
    teams[id] = { ...t, trail: [{ p: t.position, levelId, at: now }] };
  }
  return { ...s, teams };
}
