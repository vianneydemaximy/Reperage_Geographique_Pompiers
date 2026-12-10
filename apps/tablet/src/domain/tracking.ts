/**
 * Suivi en direct (lot B) : logique pure, sans React.
 *
 * - `toPlanPoint` : repère « pompier » (messages de la station) → repère du plan (B2) ;
 * - `reduceMessage` : état de chaque pompier (dernière position, fil d'Ariane, paquets
 *   perdus, alerte) à chaque message reçu (B4, B5) ;
 * - `linkState`, `roomAt`, `levelForFloor` : affichage (perte de liaison, pièce, étage).
 *
 * Repères : voir docs/adr/0007-direction-entree-repere-pompier.md.
 */
import type { DeviceStatus, PositionMessage } from "@reperage/tracking";
import {
  distance,
  normalizeAngle,
  pointInPolygon,
  polygonArea,
  type Building,
  type Level,
  type Point,
  type Scale,
} from "@reperage/plan-schema";
import { matchStep, type MatchState } from "./mapMatch";

/** Délai sans message au-delà duquel la liaison est déclarée perdue (PRD B5, à confirmer). */
export const LINK_LOST_MS = 5_000;
/** Nombre de positions gardées dans le fil d'Ariane (≈ 2 à 4 min à 1–2 Hz). */
export const TRAIL_LENGTH = 240;
/** Déplacement minimal (m) pour ajouter un point au fil d'Ariane. */
const TRAIL_MIN_STEP = 0.1;
/** Un numéro de séquence qui recule de plus que ceci = balise redémarrée. */
const SEQ_RESTART_GAP = 20;

/** Entrée de référence complète (position + direction), requise pour le suivi. */
export type TrackingEntrance = { levelId: string; position: Point; heading: number };

export type PlanPose = {
  /** Position en mètres, repère du plan (celui du niveau d'entrée). */
  m: Point;
  /** Même position en pixels de l'image redressée (si l'échelle est fournie). */
  px: Point | null;
  /** Cap du pompier en radians, repère du plan (0 = +x, π/2 = +y vers le bas). */
  heading: number;
};

/**
 * Repère pompier → plan (B2). Le pompier est parti du point d'entrée E, face à la
 * direction d'entrée θ : son « devant » (+y) est (cos θ, sin θ) et sa droite (+x)
 * est (−sin θ, cos θ) dans le plan (y vers le bas). Cap : degrés horaires depuis
 * le devant au départ.
 */
export function toPlanPoint(
  msg: Pick<PositionMessage, "x" | "y" | "heading">,
  entrance: Pick<TrackingEntrance, "position" | "heading">,
  scale?: Pick<Scale, "metersPerPixel">,
): PlanPose {
  const c = Math.cos(entrance.heading);
  const s = Math.sin(entrance.heading);
  const [ex, ey] = entrance.position;
  const m: Point = [ex + msg.y * c - msg.x * s, ey + msg.y * s + msg.x * c];
  return {
    m,
    px: scale ? [m[0] / scale.metersPerPixel, m[1] / scale.metersPerPixel] : null,
    heading: normalizeAngle(entrance.heading + (msg.heading * Math.PI) / 180),
  };
}

/** Inverse de `toPlanPoint` (mètres du plan → repère pompier), pour tracer des parcours simulés. */
export function fromPlanPoint(
  p: Point,
  entrance: Pick<TrackingEntrance, "position" | "heading">,
): { x: number; y: number } {
  const c = Math.cos(entrance.heading);
  const s = Math.sin(entrance.heading);
  const dx = p[0] - entrance.position[0];
  const dy = p[1] - entrance.position[1];
  return { x: -dx * s + dy * c, y: dx * c + dy * s };
}

/** Niveau du plan correspondant à un écart d'étages depuis le niveau d'entrée (null si absent). */
export function levelForFloor(b: Building, entranceLevelId: string, floor: number): Level | null {
  const base = b.levels.find((l) => l.id === entranceLevelId);
  if (!base) return null;
  if (floor === 0) return base;
  return b.levels.find((l) => l.order === base.order + floor) ?? null;
}

export type RoomInfo = { text: string; exact: boolean } | null;

/**
 * Pièce affichée pour un pompier. Les niveaux viennent de photos distinctes, non recalées
 * entre elles : hors du niveau d'entrée, la pièce n'est qu'approximative (« près de »), et
 * sur un étage sans plan elle est inconnue.
 */
export function deviceRoom(b: Building, d: DeviceTrack, entranceLevelId: string): RoomInfo {
  if (d.floorOffPlan) return null;
  const level = b.levels.find((l) => l.id === d.levelId);
  if (!level) return null;
  const room = roomAt(level, d.pose.m);
  return room && level.id !== entranceLevelId ? { ...room, exact: false } : room;
}

/** Étage lisible : libellé du niveau, ou « étage +1 (sans plan) ». */
export function floorLabel(
  b: Building,
  levelId: string | null,
  floor: number,
  offPlan: boolean,
): string {
  const rel = `${floor >= 0 ? "+" : ""}${floor}`;
  if (offPlan) return `étage ${rel} (sans plan)`;
  return b.levels.find((l) => l.id === levelId)?.label ?? `étage ${rel}`;
}

/** Distance maximale (m) pour nommer une pièce par l'étiquette la plus proche. */
const NEAREST_LABEL_MAX = 8;

/**
 * Pièce où se trouve un point (EF-A2) : la plus petite pièce nommée qui le contient ;
 * sinon le texte (OCR ou saisi) le plus proche, à moins de 8 m (« près de … »).
 */
export function roomAt(level: Level, p: Point): RoomInfo {
  const rooms = level.elements
    .filter((e) => e.kind === "room" && e.name?.trim() && pointInPolygon(p, e.polygon))
    .map((e) => e as Extract<Level["elements"][number], { kind: "room" }>)
    .sort((a, b) => polygonArea(a.polygon) - polygonArea(b.polygon));
  if (rooms[0]) return { text: rooms[0].name!.trim(), exact: true };
  let best: { text: string; d: number } | null = null;
  for (const e of level.elements) {
    if (e.kind !== "label" || !e.text.trim()) continue;
    const d = distance(p, e.position);
    if (d <= NEAREST_LABEL_MAX && (!best || d < best.d)) best = { text: e.text.trim(), d };
  }
  return best ? { text: best.text, exact: false } : null;
}

export type AlertKind = Extract<DeviceStatus, "distress" | "immobile">;

export type DeviceAlert = {
  kind: AlertKind;
  /** Heure de réception (ms) du premier message en alerte. */
  since: number;
  /** Dernière position connue (mètres du plan) et son niveau. */
  position: Point;
  levelId: string | null;
  /** Écart d'étages depuis l'entrée au moment de l'alerte (affiché dans le bandeau). */
  floor: number;
  /** L'étage de l'alerte n'a pas de plan (position reportée sur le niveau d'entrée). */
  floorOffPlan: boolean;
  acknowledged: boolean;
  /** Le statut est redevenu normal (l'alerte reste affichée jusqu'à l'acquittement). */
  cleared: boolean;
};

/** Point du fil d'Ariane ; `floor` sépare les tronçons d'étages sans plan. */
export type TrailPoint = { p: Point; levelId: string | null; floor: number; t: number };

export type DeviceTrack = {
  deviceId: string;
  /** Ordre d'apparition (couleur et rang dans la liste). */
  index: number;
  last: PositionMessage;
  /** Position affichée : recalée sur les murs si le recalage est actif, sinon brute. */
  pose: PlanPose;
  /** Position brute calculée par le boîtier (comptage de pas), sans recalage. */
  raw: PlanPose;
  levelId: string | null;
  /**
   * L'étage du pompier n'a pas de plan : la pastille est dessinée sur le niveau d'entrée
   * (même repère métrique) avec l'étage indiqué, plutôt que de disparaître.
   */
  floorOffPlan: boolean;
  trail: TrailPoint[];
  /** Fil d'Ariane brut, pour comparer avec la trace recalée. */
  rawTrail: TrailPoint[];
  /** Filtre de recalage (null : recalage inactif, étage sans plan ou plan sans murs). */
  match: MatchState | null;
  received: number;
  /** Paquets perdus (trous dans les numéros de séquence). */
  lost: number;
  /** Messages en double ou en retard, ignorés. */
  ignored: number;
  /** Réceptions récentes (ms) pour mesurer la fréquence. */
  recent: number[];
  alert: DeviceAlert | null;
};

export type TrackingState = { devices: Record<string, DeviceTrack>; order: string[] };

export const EMPTY_TRACKING: TrackingState = { devices: {}, order: [] };

export type TrackingContext = {
  building: Building;
  entrance: TrackingEntrance;
  /** Recaler les positions sur les murs du plan (docs/adr/0016). Défaut : non. */
  mapMatching?: boolean;
};

const isAlert = (s: DeviceStatus): s is AlertKind => s === "distress" || s === "immobile";

/**
 * Intègre un message reçu. Ignore les doublons et les messages en retard (numéro de
 * séquence déjà vu), compte les paquets perdus, met à jour le fil d'Ariane et l'alerte.
 */
export function reduceMessage(
  state: TrackingState,
  msg: PositionMessage,
  ctx: TrackingContext,
): TrackingState {
  const prev = state.devices[msg.deviceId];
  if (prev && msg.seq <= prev.last.seq && prev.last.seq - msg.seq < SEQ_RESTART_GAP) {
    return {
      ...state,
      devices: { ...state.devices, [msg.deviceId]: { ...prev, ignored: prev.ignored + 1 } },
    };
  }
  const restarted = prev ? msg.seq <= prev.last.seq : false;
  const level = levelForFloor(ctx.building, ctx.entrance.levelId, msg.floor);
  const levelScale = ctx.building.levels.find((l) => l.id === ctx.entrance.levelId)?.scale;
  const raw = toPlanPoint(msg, ctx.entrance, levelScale);
  // Étage sans plan : repli sur le niveau d'entrée (le pompier ne doit jamais disparaître).
  const levelId = level?.id ?? ctx.entrance.levelId;
  const floorOffPlan = !level;

  // Recalage sur les murs, seulement sur un étage qui a son plan.
  const match =
    ctx.mapMatching && level && !floorOffPlan
      ? matchStep(
          restarted ? null : (prev?.match ?? null),
          raw.m,
          msg.receivedAt,
          level,
          msg.deviceId,
        )
      : null;
  const pose: PlanPose = match
    ? {
        m: match.estimate,
        px: levelScale
          ? [
              match.estimate[0] / levelScale.metersPerPixel,
              match.estimate[1] / levelScale.metersPerPixel,
            ]
          : null,
        heading: normalizeAngle(raw.heading + match.headingBias),
      }
    : raw;

  const point = (p: Point): TrailPoint => ({ p, levelId, floor: msg.floor, t: msg.receivedAt });
  const nextTrail = extendTrail(prev?.trail ?? [], point(pose.m));
  const nextRawTrail = extendTrail(prev?.rawTrail ?? [], point(raw.m));

  const lost =
    prev && !restarted ? prev.lost + Math.max(0, msg.seq - prev.last.seq - 1) : (prev?.lost ?? 0);
  const recent = [...(prev?.recent ?? []), msg.receivedAt].filter(
    (t) => msg.receivedAt - t <= 10_000,
  );

  return {
    order: prev ? state.order : [...state.order, msg.deviceId],
    devices: {
      ...state.devices,
      [msg.deviceId]: {
        deviceId: msg.deviceId,
        index: prev?.index ?? state.order.length,
        last: msg,
        pose,
        raw,
        levelId,
        floorOffPlan,
        trail: nextTrail,
        rawTrail: nextRawTrail,
        match,
        received: (prev?.received ?? 0) + 1,
        lost,
        ignored: prev?.ignored ?? 0,
        recent,
        alert: nextAlert(prev?.alert ?? null, msg, pose.m, levelId, floorOffPlan),
      },
    },
  };
}

/** Ajoute un point au fil d'Ariane s'il a bougé d'au moins 10 cm (ou changé d'étage). */
function extendTrail(trail: TrailPoint[], next: TrailPoint): TrailPoint[] {
  const tail = trail[trail.length - 1];
  const moved =
    !tail ||
    tail.levelId !== next.levelId ||
    tail.floor !== next.floor ||
    distance(tail.p, next.p) >= TRAIL_MIN_STEP;
  return moved ? [...trail, next].slice(-TRAIL_LENGTH) : trail;
}

/** Gravité des alertes : une détresse ne redescend jamais en simple immobilité. */
const SEVERITY: Record<AlertKind, number> = { immobile: 1, distress: 2 };

/**
 * Règles d'alerte (B5) : un statut détresse ou immobilité ouvre une alerte qui suit la
 * dernière position connue. Elle reste affichée jusqu'à l'acquittement par le chef
 * d'agrès, même si le statut redevient normal (« cleared »). Dans un même épisode, l'alerte
 * garde son heure de début et sa gravité la plus haute (détresse puis immobile = détresse) ;
 * une aggravation après acquittement (immobile → détresse) rouvre une alerte. Un nouvel
 * épisode (après retour à normal) en ouvre une autre.
 */
function nextAlert(
  alert: DeviceAlert | null,
  msg: PositionMessage,
  position: Point,
  levelId: string | null,
  floorOffPlan: boolean,
): DeviceAlert | null {
  if (isAlert(msg.status)) {
    if (alert && !alert.cleared) {
      const escalate = SEVERITY[msg.status] > SEVERITY[alert.kind];
      if (!(escalate && alert.acknowledged)) {
        return {
          ...alert,
          kind: escalate ? msg.status : alert.kind,
          position,
          levelId,
          floor: msg.floor,
          floorOffPlan,
        };
      }
    }
    return {
      kind: msg.status,
      since: msg.receivedAt,
      position,
      levelId,
      floor: msg.floor,
      floorOffPlan,
      acknowledged: false,
      cleared: false,
    };
  }
  if (!alert) return null;
  if (alert.acknowledged) return null;
  return alert.cleared ? alert : { ...alert, cleared: true };
}

/** Le pompier est-il en alerte (acquittée ou non) ? La pastille reste alors rouge. */
export function inAlert(d: DeviceTrack): boolean {
  return Boolean(d.alert && !d.alert.cleared) || isAlert(d.last.status);
}

/** Acquitte l'alerte d'un pompier (le bandeau disparaît ; la pastille reste marquée). */
export function acknowledgeAlert(state: TrackingState, deviceId: string): TrackingState {
  const d = state.devices[deviceId];
  if (!d?.alert) return state;
  const alert = d.alert.cleared ? null : { ...d.alert, acknowledged: true };
  return { ...state, devices: { ...state.devices, [deviceId]: { ...d, alert } } };
}

/** Alertes à afficher en bandeau : non acquittées, détresse d'abord, puis les plus anciennes. */
export function activeAlerts(state: TrackingState): DeviceTrack[] {
  return state.order
    .map((id) => state.devices[id]!)
    .filter((d) => d.alert && !d.alert.acknowledged)
    .sort(
      (a, b) =>
        (a.alert!.kind === "distress" ? 0 : 1) - (b.alert!.kind === "distress" ? 0 : 1) ||
        a.alert!.since - b.alert!.since,
    );
}

export type LinkState = { lost: boolean; ageMs: number };

/** Âge du dernier message et perte de liaison (EF-A4). */
export function linkState(d: DeviceTrack, now: number, timeoutMs = LINK_LOST_MS): LinkState {
  const ageMs = Math.max(0, now - d.last.receivedAt);
  return { lost: ageMs > timeoutMs, ageMs };
}

/** Fréquence de réception mesurée sur les 10 dernières secondes (Hz), null si trop peu de messages. */
export function measuredRateHz(d: DeviceTrack): number | null {
  const r = d.recent;
  if (r.length < 3) return null;
  const span = r[r.length - 1]! - r[0]!;
  return span > 0 ? ((r.length - 1) * 1000) / span : null;
}

/** Âge lisible : « 3 s », « 1 min 05 ». */
export function formatAge(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}`;
}

/**
 * Couleurs des pastilles : rien de proche du rouge (alertes), de l'orange (pré-alarme,
 * entrée) ni du gris (liaison perdue).
 */
export const DEVICE_COLORS = ["#2563eb", "#9333ea", "#0d9488", "#111827", "#65a30d", "#0369a1"];

export const deviceColor = (index: number) => DEVICE_COLORS[index % DEVICE_COLORS.length]!;

export const STATUS_LABELS_FR: Record<DeviceStatus, string> = {
  normal: "Normal",
  prealarm: "Pré-alarme",
  distress: "DÉTRESSE",
  immobile: "IMMOBILE",
};

/**
 * Repère de suivi d'un plan (entrée + direction, échelle du niveau d'entrée), sans exiger la
 * validation : sert aussi au RETEX, recalculé sur une version enregistrée ou un brouillon.
 */
export function trackingFrame(
  b: Building,
): { ok: true; entrance: TrackingEntrance } | { ok: false; reason: string } {
  const e = b.referenceEntrance;
  if (!e) return { ok: false, reason: "Désignez l'entrée des secours (mode Modifier)." };
  if (e.heading === undefined)
    return { ok: false, reason: "Fixez la direction d'entrée (mode Modifier)." };
  const level = b.levels.find((l) => l.id === e.levelId);
  if (!level) return { ok: false, reason: "Le niveau de l'entrée n'existe plus." };
  if (level.scale.method === "provisional")
    return { ok: false, reason: "Fixez l'échelle du niveau d'entrée (porte ou 2 points)." };
  return { ok: true, entrance: { levelId: e.levelId, position: e.position, heading: e.heading } };
}

/** Le plan permet-il le suivi ? (PRD §4 : plan validé, échelle fixée, entrée + direction). */
export function trackingReadiness(
  b: Building,
): { ok: true; entrance: TrackingEntrance } | { ok: false; reason: string } {
  if (b.metadata.status !== "validated") return { ok: false, reason: "Validez d'abord le plan." };
  const frame = trackingFrame(b);
  if (!frame.ok) return frame;
  // L'étage reçu de la balise désigne un niveau par son rang : deux niveaux de même rang
  // rendraient l'étage ambigu (mauvaise pièce dans le bandeau d'alerte).
  const orders = b.levels.map((l) => l.order);
  const dup = b.levels.find((l, i) => orders.indexOf(l.order) !== i);
  if (dup)
    return {
      ok: false,
      reason: `Deux niveaux sont au même étage (dont « ${dup.label} ») : renommez-les (RDC, R+1, R-1…) pour fixer leur étage.`,
    };
  return frame;
}

/**
 * Empreinte du repère de suivi d'un plan : entrée (position, direction, niveau), échelle et
 * rang de chaque niveau. Si elle change, les positions déjà calculées (mètres du plan) ne sont
 * plus valables. Une retouche sans effet sur le repère (nom de pièce) ne la change pas.
 */
export function trackingPlanKey(b: Building, entrance: TrackingEntrance): string {
  const levels = b.levels.map((l) => [l.id, l.order, l.scale.metersPerPixel]);
  return JSON.stringify([b.id, entrance, levels]);
}
