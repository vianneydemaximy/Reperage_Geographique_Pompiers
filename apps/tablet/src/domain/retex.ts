/**
 * Export RETEX d'une session de suivi (PRD B6, EF-A6) : messages bruts + bilan calculé par la
 * même logique que l'affichage (alertes, pièces, pertes de liaison). Fonction pure.
 */
import type { Building, Point } from "@reperage/plan-schema";
import type { PositionMessage } from "@reperage/tracking";
import {
  EMPTY_TRACKING,
  LINK_LOST_MS,
  acknowledgeAlert,
  deviceRoom,
  floorLabel,
  reduceMessage,
  trackingFrame,
  type AlertKind,
  type TrackingState,
} from "./tracking";

export const RETEX_FORMAT = "reperage-retex";
export const RETEX_FORMAT_VERSION = 1;

export type RetexSessionMeta = {
  id: string;
  sourceKind: "simulator" | "station";
  label: string;
  startedAt: number;
  endedAt?: number;
  /** Session close à la reprise de l'application (fermeture ou plantage pendant la réception). */
  interrupted?: boolean;
  /** Version du plan affichée pendant la session. */
  buildingVersion?: number;
  acks: { at: number; deviceId: string }[];
};

export type RetexAlert = {
  deviceId: string;
  kind: AlertKind;
  at: string;
  /** Position (mètres, repère du plan) et pièce au déclenchement. */
  position: Point;
  room: string | null;
  floor: string;
  /** Délai entre le déclenchement et l'acquittement qui l'a couverte (null = jamais acquittée). */
  acknowledgedAfterS: number | null;
};

export type RetexDevice = {
  deviceId: string;
  messages: number;
  lostPackets: number;
  ignoredMessages: number;
  firstAt: string;
  lastAt: string;
  /** Plus long silence entre deux messages (s). */
  maxSilenceS: number;
  /** Silences de plus de 5 s (perte de liaison affichée), y compris un silence final. */
  linkLossEpisodes: number;
  /** Balise muette depuis plus de 5 s à la fin de la session. */
  linkLostAtEnd: boolean;
  lastPosition: { position: Point; room: string | null; floor: string };
  battery: { first: number; last: number };
};

export type RetexExport = {
  format: typeof RETEX_FORMAT;
  formatVersion: number;
  exportedAt: string;
  /**
   * Plan utilisé pour les pièces : `version` = version du calcul, `sessionVersion` = version
   * affichée pendant la session (différentes si cette version n'a pas été retrouvée).
   */
  building: { id: string; name: string; version: number; sessionVersion: number | null };
  referenceEntrance: Building["referenceEntrance"];
  session: {
    id: string;
    source: "simulator" | "station";
    label: string;
    startedAt: string;
    endedAt: string | null;
    durationS: number | null;
    interrupted: boolean;
  };
  devices: RetexDevice[];
  alerts: RetexAlert[];
  acknowledgements: { at: string; deviceId: string }[];
  messages: PositionMessage[];
  /** Bilan incomplet : pourquoi les alertes et positions n'ont pas pu être recalculées. */
  warning: string | null;
};

const iso = (ms: number) => new Date(ms).toISOString();
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

export function buildRetex(
  building: Building,
  session: RetexSessionMeta,
  messages: readonly PositionMessage[],
  now: Date = new Date(),
): RetexExport {
  const sorted = [...messages].sort((a, b) => a.receivedAt - b.receivedAt);
  const ready = trackingFrame(building);
  const alerts: RetexAlert[] = [];
  let state: TrackingState = EMPTY_TRACKING;
  const entranceLevelId = ready.ok ? ready.entrance.levelId : "";

  if (ready.ok) {
    // Recalage actif, comme à l'écran par défaut : mêmes positions et mêmes pièces qu'en direct.
    const ctx = { building, entrance: ready.entrance, mapMatching: true };
    // Messages et acquittements rejoués dans l'ordre chronologique, comme en direct : un
    // acquittement ne couvre que les alertes ouvertes à ce moment-là.
    const acks = [...session.acks].sort((a, b) => a.at - b.at);
    const open = new Map<string, { alert: RetexAlert; atMs: number }[]>();
    let k = 0;
    const applyAcksUntil = (t: number) => {
      for (; k < acks.length && acks[k]!.at <= t; k++) {
        const ack = acks[k]!;
        state = acknowledgeAlert(state, ack.deviceId);
        for (const o of open.get(ack.deviceId) ?? [])
          o.alert.acknowledgedAfterS = round(Math.max(0, ack.at - o.atMs) / 1000);
        open.delete(ack.deviceId);
      }
    };
    for (const m of sorted) {
      applyAcksUntil(m.receivedAt - 1);
      const before = state.devices[m.deviceId]?.alert;
      state = reduceMessage(state, m, ctx);
      const d = state.devices[m.deviceId]!;
      const a = d.alert;
      // Nouvelle alerte, ou aggravation (immobile → détresse) dans le même épisode.
      if (a && !a.acknowledged && (a.since !== before?.since || a.kind !== before?.kind)) {
        const room = deviceRoom(building, d, entranceLevelId);
        const alert: RetexAlert = {
          deviceId: m.deviceId,
          kind: a.kind,
          at: iso(m.receivedAt),
          position: [round(a.position[0], 2), round(a.position[1], 2)],
          room: room ? (room.exact ? room.text : `près de ${room.text}`) : null,
          floor: floorLabel(building, a.levelId, a.floor, a.floorOffPlan),
          acknowledgedAfterS: null,
        };
        alerts.push(alert);
        // Le bandeau du pompier reste affiché jusqu'à l'acquittement : celui-ci couvre toutes
        // les alertes ouvertes depuis le précédent acquittement.
        open.set(m.deviceId, [...(open.get(m.deviceId) ?? []), { alert, atMs: m.receivedAt }]);
      }
    }
    applyAcksUntil(Infinity);
  }

  const byDevice = new Map<string, PositionMessage[]>();
  for (const m of sorted) byDevice.set(m.deviceId, [...(byDevice.get(m.deviceId) ?? []), m]);
  const devices: RetexDevice[] = [...byDevice.entries()].map(([deviceId, ms]) => {
    let maxGap = 0;
    let episodes = 0;
    for (let i = 1; i < ms.length; i++) {
      const gap = ms[i]!.receivedAt - ms[i - 1]!.receivedAt;
      maxGap = Math.max(maxGap, gap);
      if (gap > LINK_LOST_MS) episodes += 1;
    }
    const first = ms[0]!;
    const last = ms[ms.length - 1]!;
    // Silence final : balise muette jusqu'à la fin de la session.
    const finalGap = session.endedAt ? session.endedAt - last.receivedAt : 0;
    const linkLostAtEnd = finalGap > LINK_LOST_MS;
    maxGap = Math.max(maxGap, finalGap);
    if (linkLostAtEnd) episodes += 1;
    const track = state.devices[deviceId];
    const room = track ? deviceRoom(building, track, entranceLevelId) : null;
    return {
      deviceId,
      messages: ms.length,
      lostPackets: track?.lost ?? 0,
      ignoredMessages: track?.ignored ?? 0,
      firstAt: iso(first.receivedAt),
      lastAt: iso(last.receivedAt),
      maxSilenceS: round(maxGap / 1000),
      linkLossEpisodes: episodes,
      linkLostAtEnd,
      lastPosition: {
        position: track ? [round(track.pose.m[0], 2), round(track.pose.m[1], 2)] : [0, 0],
        room: room ? (room.exact ? room.text : `près de ${room.text}`) : null,
        floor: track
          ? floorLabel(building, track.levelId, last.floor, track.floorOffPlan)
          : String(last.floor),
      },
      battery: { first: first.battery, last: last.battery },
    };
  });

  return {
    format: RETEX_FORMAT,
    formatVersion: RETEX_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    building: {
      id: building.id,
      name: building.name,
      version: building.metadata.version,
      sessionVersion: session.buildingVersion ?? null,
    },
    referenceEntrance: building.referenceEntrance,
    session: {
      id: session.id,
      source: session.sourceKind,
      label: session.label,
      startedAt: iso(session.startedAt),
      endedAt: session.endedAt ? iso(session.endedAt) : null,
      durationS: session.endedAt ? round((session.endedAt - session.startedAt) / 1000) : null,
      interrupted: session.interrupted ?? false,
    },
    devices,
    alerts,
    acknowledgements: session.acks.map((a) => ({ at: iso(a.at), deviceId: a.deviceId })),
    messages: sorted,
    warning: ready.ok
      ? null
      : `Repère du plan incomplet (${ready.reason}) : alertes et pièces non recalculées, voir messages[].`,
  };
}
