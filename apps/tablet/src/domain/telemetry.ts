/**
 * Lecture des lignes JSON envoyées par la passerelle LoRa (hardware/firmware/
 * passerelle) sur le port série. Fonctions pures : la simulation et la vraie
 * passerelle passent par ici, de la même façon.
 *
 * Trame de position (firmware actuel) :
 *   {"id":"B1","x":12.4,"y":-3.1,"etage":0,"etat":"NORMAL","bat":100,
 *    "rssi":-41,"snr":12,"pas":48,"pied":1,"seq":57,"sauts":0}
 * Trame de victime :
 *   {"id":"B1","type":"VICTIME","x":12.4,"y":-3.1,"etage":0,"sauts":1}
 *
 * Champs facultatifs déjà acceptés : `z` (élévation en mètres), `cap` (degrés),
 * `immobile` (s), `mpu` (0/1), `batPied` (%), `rssiPied` (dBm).
 */
import type { Point } from "@reperage/plan-schema";

export const BEACON_STATES = ["NORMAL", "PREALARME", "ALARME", "DETRESSE"] as const;
export type BeaconState = (typeof BEACON_STATES)[number];

export type PositionMessage = {
  type: "position";
  /** Identifiant de la ceinture, ex. « B1 ». */
  id: string;
  /** Position dans le repère du pied (m). */
  position: Point;
  /** Élévation estimée (m), null si non transmise par le firmware. */
  elevation: number | null;
  floor: number;
  state: BeaconState;
  /** Batterie de la ceinture (%), null si absente. */
  battery: number | null;
  /** Signal reçu par la passerelle (dernier saut). */
  rssi: number | null;
  snr: number | null;
  steps: number;
  /** Le pied communique avec sa ceinture. null si inconnu. */
  footOk: boolean | null;
  seq: number | null;
  /** Nombre de relais traversés (0 = reçu en direct). */
  hops: number;
  /** Cap du pied (degrés, sens horaire), si la trame le contient. */
  heading: number | null;
  /** Secondes d'immobilité, si la trame le contient. */
  immobileS: number | null;
  /** Capteur de torse présent (alarme d'immobilité active), si connu. */
  torsoSensorOk: boolean | null;
  footBattery: number | null;
  footRssi: number | null;
};

export type VictimMessage = {
  type: "victim";
  id: string;
  position: Point;
  floor: number;
  hops: number;
};

export type TelemetryMessage = PositionMessage | VictimMessage;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bool01 = (v: unknown): boolean | null =>
  v === 1 || v === true ? true : v === 0 || v === false ? false : null;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Identifiant affichable : lettres, chiffres, - et _ uniquement (8 max). */
export function sanitizeId(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const id = String(v)
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 8);
  return id || null;
}

/**
 * Transforme une ligne en message, ou `null` si ce n'est pas une trame valide
 * (ligne de démarrage « # Passerelle prête », JSON tronqué, champ manquant…).
 */
export function parseTelemetryLine(line: string): TelemetryMessage | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = sanitizeId(o.id);
  const x = num(o.x);
  const y = num(o.y);
  if (!id || x === null || y === null) return null;
  const floor = Math.round(num(o.etage) ?? 0);
  const hops = clamp(Math.round(num(o.sauts) ?? 0), 0, 15);

  if (o.type === "VICTIME") return { type: "victim", id, position: [x, y], floor, hops };
  if (o.type !== undefined) return null;

  const state = BEACON_STATES.find((s) => s === o.etat);
  if (!state) return null;
  const bat = num(o.bat);
  const footBat = num(o.batPied);
  return {
    type: "position",
    id,
    position: [x, y],
    elevation: num(o.z),
    floor,
    state,
    battery: bat === null || bat > 100 ? null : clamp(bat, 0, 100),
    rssi: num(o.rssi),
    snr: num(o.snr),
    steps: Math.max(0, Math.round(num(o.pas) ?? 0)),
    footOk: bool01(o.pied),
    seq: num(o.seq),
    hops,
    heading: num(o.cap),
    immobileS: num(o.immobile),
    torsoSensorOk: bool01(o.mpu),
    footBattery: footBat === null || footBat > 100 ? null : clamp(footBat, 0, 100),
    footRssi: num(o.rssiPied),
  };
}

/**
 * Découpe un flux de texte en lignes complètes. Le port série livre des
 * morceaux arbitraires : on garde la fin incomplète pour le morceau suivant.
 */
export function splitLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const all = buffer + chunk;
  const parts = all.split(/\r?\n/);
  const rest = parts.pop() ?? "";
  // Garde-fou : une « ligne » sans fin de 4 ko n'est pas une trame.
  return { lines: parts.filter((l) => l.trim().length > 0), rest: rest.length > 4096 ? "" : rest };
}
