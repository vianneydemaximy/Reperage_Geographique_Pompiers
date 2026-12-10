/**
 * Simulateur de positions (cahier des charges §8.4, PRD §B3) : rejoue des trajets scriptés
 * pour 1 à 4 pompiers (ou plus), à 1–2 Hz, avec bruit, dérive du cap et pertes de paquets
 * réglables. Sert au développement sans matériel, aux tests et de démonstration de secours.
 *
 * `simulate` est une fonction pure et déterministe : mêmes entrées (graine comprise) ⇒ même
 * chronologie. `SimulatedSource` la joue en temps réel derrière l'interface PositionSource.
 */
import { z } from "zod";
import {
  DeviceStatusSchema,
  normalizeHeading,
  type DeviceStatus,
  type PositionMessage,
  type StationMessage,
} from "./message";
import type { MessageHandler, PositionSource, StatusHandler } from "./source";

// ---------------------------------------------------------------------------------------------
// Scénarios
// ---------------------------------------------------------------------------------------------

/** Point de trajet dans le repère pompier (mètres) : [x, y] ou [x, y, étage]. */
export const PathPointSchema = z.union([
  z.tuple([z.number(), z.number()]),
  z.tuple([z.number(), z.number(), z.number().int()]),
]);
export type PathPoint = z.infer<typeof PathPointSchema>;

export const ScenarioDeviceSchema = z.object({
  deviceId: z.string().min(1).max(64),
  /** Libellé lisible (ex. « Binôme A — chef »). */
  label: z.string().optional(),
  /** Vitesse de marche (m/s). Sous ARI, un pompier progresse à environ 0,5–1 m/s. */
  speedMps: z.number().positive().max(5).default(0.8),
  /** Instant (s) où le boîtier commence à émettre et à marcher. */
  startS: z.number().min(0).default(0),
  /** Trajet (repère pompier, mètres), parcouru en lignes droites. */
  path: z.array(PathPointSchema).min(1),
  /** Arrêts de marche : le pompier reste sur place pendant `durationS`. */
  pauses: z
    .array(z.object({ atS: z.number().min(0), durationS: z.number().positive() }))
    .default([]),
  /** Changements de statut (statut initial : « normal »). */
  events: z.array(z.object({ atS: z.number().min(0), status: DeviceStatusSchema })).default([]),
  /** Silences radio : aucun message entre `fromS` et `toS` (absent = jusqu'à la fin). */
  silences: z
    .array(z.object({ fromS: z.number().min(0), toS: z.number().min(0).optional() }))
    .default([]),
  batteryStart: z.number().min(0).max(100).default(100),
  batteryDrainPerMin: z.number().min(0).default(0.2),
});

export const ScenarioSchema = z
  .object({
    /** Identifiant en kebab-case, aussi nom du fichier JSON. */
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    name: z.string().min(1),
    description: z.string(),
    durationS: z.number().positive(),
    /** Réglages conseillés pour ce scénario ; les options passées à simulate() priment. */
    defaults: z
      .object({
        rateHz: z.number(),
        noiseM: z.number(),
        headingDriftDegPerMin: z.number(),
        packetLoss: z.number(),
      })
      .partial()
      .optional(),
    devices: z.array(ScenarioDeviceSchema).min(1),
  })
  .superRefine((s, ctx) => {
    const seen = new Set<string>();
    s.devices.forEach((d, i) => {
      if (seen.has(d.deviceId)) {
        ctx.addIssue({
          code: "custom",
          path: ["devices", i, "deviceId"],
          message: `deviceId en double : ${d.deviceId}`,
        });
      }
      seen.add(d.deviceId);
    });
  });

export type Scenario = z.output<typeof ScenarioSchema>;
export type ScenarioInput = z.input<typeof ScenarioSchema>;
export type ScenarioDevice = z.output<typeof ScenarioDeviceSchema>;

// ---------------------------------------------------------------------------------------------
// Simulation pure
// ---------------------------------------------------------------------------------------------

export interface SimulationOptions {
  /** Fréquence d'émission par boîtier (Hz), 0,5 à 4. Exigence : 1–2 Hz. Défaut 1. */
  rateHz?: number;
  /** Écart-type du bruit gaussien ajouté à x et y (m). Défaut 0,1. */
  noiseM?: number;
  /**
   * Dérive du cap (°/min, sens horaire). Non nulle : la trajectoire vraie tourne autour de
   * l'origine d'un angle qui croît linéairement depuis le départ du boîtier (imite la dérive
   * d'une centrale inertielle). Défaut 0.
   */
  headingDriftDegPerMin?: number;
  /** Probabilité de perdre une émission (0 à 1). Le numéro de séquence avance quand même. */
  packetLoss?: number;
  /** Graine du générateur pseudo-aléatoire. Défaut 1. */
  seed?: number;
}

export interface TimelineEntry {
  /** Instant d'émission (ms) depuis le début du scénario. */
  atMs: number;
  message: StationMessage;
}

export const DEFAULT_RATE_HZ = 1;
export const DEFAULT_NOISE_M = 0.1;

/** Générateur pseudo-aléatoire 32 bits (mulberry32, domaine public). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deriveSeed(seed: number, deviceIndex: number, stream: number): number {
  let h = Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(deviceIndex + 1, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) ^ Math.imul(stream + 1, 0xc2b2ae35);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Tirage gaussien centré réduit (Box-Muller). */
function gaussian(rng: () => number): number {
  const u = 1 - rng(); // ]0, 1]
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Cap (degrés, 0 = +y, horaire) d'un déplacement (dx, dy) dans le repère pompier. */
export function headingOf(dx: number, dy: number): number {
  return normalizeHeading((Math.atan2(dx, dy) * 180) / Math.PI);
}

interface Leg {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  fromFloor: number;
  toFloor: number;
  length: number;
  startDist: number;
  heading: number;
}

interface Track {
  legs: Leg[];
  total: number;
  first: { x: number; y: number; floor: number };
  last: { x: number; y: number; floor: number };
}

function buildTrack(path: readonly PathPoint[]): Track {
  const pts = path.map((p) => ({ x: p[0], y: p[1], floor: p[2] ?? 0 }));
  const first = pts[0]!;
  const legs: Leg[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-9) continue;
    legs.push({
      fromX: a.x,
      fromY: a.y,
      toX: b.x,
      toY: b.y,
      fromFloor: a.floor,
      toFloor: b.floor,
      length,
      startDist: total,
      heading: headingOf(b.x - a.x, b.y - a.y),
    });
    total += length;
  }
  return { legs, total, first, last: pts[pts.length - 1]! };
}

interface Pose {
  x: number;
  y: number;
  floor: number;
  heading: number;
}

/**
 * Pose après avoir parcouru `dist` mètres du trajet. Cap = direction du segment en cours ou du
 * dernier segment parcouru ; 0 (devant initial) tant que le pompier n'a pas bougé. Étage =
 * celui du point de départ du segment, puis celui du point d'arrivée une fois atteint.
 */
function poseAt(track: Track, dist: number): Pose {
  if (dist <= 0 || track.legs.length === 0) {
    return { x: track.first.x, y: track.first.y, floor: track.first.floor, heading: 0 };
  }
  if (dist >= track.total) {
    const lastLeg = track.legs[track.legs.length - 1]!;
    return { x: track.last.x, y: track.last.y, floor: track.last.floor, heading: lastLeg.heading };
  }
  for (const leg of track.legs) {
    const end = leg.startDist + leg.length;
    if (dist <= end) {
      const f = (dist - leg.startDist) / leg.length;
      return {
        x: leg.fromX + f * (leg.toX - leg.fromX),
        y: leg.fromY + f * (leg.toY - leg.fromY),
        floor: dist >= end - 1e-9 ? leg.toFloor : leg.fromFloor,
        heading: leg.heading,
      };
    }
  }
  // Inaccessible (dist < total), gardé pour le typage.
  return { x: track.last.x, y: track.last.y, floor: track.last.floor, heading: 0 };
}

/** Intervalles de pause fusionnés (les pauses qui se chevauchent ne comptent qu'une fois). */
function mergedPauses(device: ScenarioDevice): Array<[number, number]> {
  const sorted = device.pauses
    .map((p): [number, number] => [p.atS, p.atS + p.durationS])
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const iv of sorted) {
    const prev = out[out.length - 1];
    if (prev && iv[0] <= prev[1]) prev[1] = Math.max(prev[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

/** Secondes effectivement passées à marcher entre le départ du boîtier et `t`. */
function walkingSeconds(startS: number, pauses: Array<[number, number]>, t: number): number {
  if (t <= startS) return 0;
  let w = t - startS;
  for (const [a, b] of pauses) {
    w -= Math.max(0, Math.min(t, b) - Math.max(startS, a));
  }
  return Math.max(0, w);
}

function statusAt(device: ScenarioDevice, t: number): DeviceStatus {
  let status: DeviceStatus = "normal";
  let at = -Infinity;
  for (const e of device.events) {
    if (e.atS <= t + 1e-9 && e.atS >= at) {
      status = e.status;
      at = e.atS;
    }
  }
  return status;
}

function silencedAt(device: ScenarioDevice, t: number): boolean {
  return device.silences.some((s) => t >= s.fromS - 1e-9 && t < (s.toS ?? Infinity) - 1e-9);
}

const round = (v: number, decimals: number): number => {
  const k = 10 ** decimals;
  return Math.round(v * k) / k || 0; // `|| 0` évite -0
};

/** Options effectives : réglages conseillés du scénario, écrasés par les options explicites. */
export function effectiveOptions(scenario: Scenario, opts: SimulationOptions): SimulationOptions {
  const explicit = Object.fromEntries(
    Object.entries(opts).filter(([, v]) => v !== undefined),
  ) as SimulationOptions;
  return { ...scenario.defaults, ...explicit };
}

function checkOptions(opts: SimulationOptions): Required<SimulationOptions> {
  const o = {
    rateHz: opts.rateHz ?? DEFAULT_RATE_HZ,
    noiseM: opts.noiseM ?? DEFAULT_NOISE_M,
    headingDriftDegPerMin: opts.headingDriftDegPerMin ?? 0,
    packetLoss: opts.packetLoss ?? 0,
    seed: opts.seed ?? 1,
  };
  if (!Number.isFinite(o.rateHz) || o.rateHz < 0.5 || o.rateHz > 4) {
    throw new RangeError(`rateHz doit être entre 0,5 et 4 (reçu ${o.rateHz})`);
  }
  if (!Number.isFinite(o.noiseM) || o.noiseM < 0) {
    throw new RangeError(`noiseM doit être ≥ 0 (reçu ${o.noiseM})`);
  }
  if (!Number.isFinite(o.headingDriftDegPerMin)) {
    throw new RangeError(`headingDriftDegPerMin doit être fini (reçu ${o.headingDriftDegPerMin})`);
  }
  if (!Number.isFinite(o.packetLoss) || o.packetLoss < 0 || o.packetLoss > 1) {
    throw new RangeError(`packetLoss doit être entre 0 et 1 (reçu ${o.packetLoss})`);
  }
  if (!Number.isFinite(o.seed)) throw new RangeError(`seed doit être fini (reçu ${o.seed})`);
  return o;
}

/**
 * Calcule la chronologie complète des émissions d'un scénario, triée par instant (puis par
 * ordre des boîtiers). Chaque boîtier émet toutes les 1/rateHz s de `startS` à `durationS`
 * inclus ; le numéro de séquence compte toutes les émissions prévues, y compris celles perdues
 * (packetLoss) ou tues (silences), pour que la tablette voie le trou.
 */
export function simulate(scenario: ScenarioInput, opts: SimulationOptions = {}): TimelineEntry[] {
  const s = ScenarioSchema.parse(scenario);
  const o = checkOptions(effectiveOptions(s, opts));
  const periodS = 1 / o.rateHz;
  const rows: Array<{ entry: TimelineEntry; device: number }> = [];

  s.devices.forEach((device, deviceIndex) => {
    const track = buildTrack(device.path);
    const pauses = mergedPauses(device);
    const noiseRng = mulberry32(deriveSeed(o.seed, deviceIndex, 0));
    const lossRng = mulberry32(deriveSeed(o.seed, deviceIndex, 1));

    for (let k = 0; ; k++) {
      const t = device.startS + k * periodS;
      if (t > s.durationS + 1e-9) break;
      const lost = o.packetLoss > 0 && lossRng() < o.packetLoss;
      if (silencedAt(device, t) || lost) continue;

      const walked = walkingSeconds(device.startS, pauses, t) * device.speedMps;
      const pose = poseAt(track, walked);
      let { x, y, heading } = pose;
      if (o.headingDriftDegPerMin !== 0) {
        const a = (((o.headingDriftDegPerMin * (t - device.startS)) / 60) * Math.PI) / 180;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        // Rotation horaire (vue de dessus) autour de l'origine, cohérente avec le cap.
        [x, y] = [x * cos + y * sin, -x * sin + y * cos];
        heading += (a * 180) / Math.PI;
      }
      if (o.noiseM > 0) {
        x += gaussian(noiseRng) * o.noiseM;
        y += gaussian(noiseRng) * o.noiseM;
      }
      const battery = Math.max(0, device.batteryStart - (device.batteryDrainPerMin * t) / 60);
      rows.push({
        device: deviceIndex,
        entry: {
          atMs: Math.round(t * 1000),
          message: {
            deviceId: device.deviceId,
            seq: k,
            x: round(x, 2),
            y: round(y, 2),
            heading: normalizeHeading(round(normalizeHeading(heading), 1)),
            floor: pose.floor,
            status: statusAt(device, t),
            battery: round(battery, 1),
          },
        },
      });
    }
  });

  rows.sort((a, b) => a.entry.atMs - b.entry.atMs || a.device - b.device);
  return rows.map((r) => r.entry);
}

// ---------------------------------------------------------------------------------------------
// Lecture en temps réel
// ---------------------------------------------------------------------------------------------

export interface TimelinePlayerOptions {
  /** Multiplicateur de temps (2 = deux fois plus vite). Défaut 1. */
  speed?: number;
  /** Rejoue la chronologie en boucle jusqu'à stop(). */
  loop?: boolean;
  /** Durée d'un tour de boucle (ms de scénario). Défaut : dernier instant + 1 s. */
  loopPeriodMs?: number;
  /** Horloge (ms) utilisée pour cadencer la lecture. Défaut Date.now. */
  clock?: () => number;
}

/**
 * Joue une chronologie en temps réel (setTimeout recalé sur une horloge, sans dérive
 * cumulative). En boucle, les numéros de séquence sont décalés à chaque tour pour rester
 * croissants : la tablette voit un nouvel engagement, pas des doublons.
 */
export class TimelinePlayer {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private index = 0;
  private loopIndex = 0;
  private startedAt = 0;
  private running = false;
  private readonly speed: number;
  private readonly loopPeriodMs: number;
  private readonly seqStride: number;
  private readonly clock: () => number;

  constructor(
    private readonly timeline: readonly TimelineEntry[],
    private readonly onEntry: (message: StationMessage) => void,
    private readonly onEnd: () => void,
    private readonly opts: TimelinePlayerOptions = {},
  ) {
    this.speed = opts.speed ?? 1;
    if (!Number.isFinite(this.speed) || this.speed <= 0) {
      throw new RangeError(`speed doit être > 0 (reçu ${this.speed})`);
    }
    const lastAt = timeline.length > 0 ? timeline[timeline.length - 1]!.atMs : 0;
    this.loopPeriodMs = Math.max(opts.loopPeriodMs ?? lastAt + 1000, lastAt + 1, 1);
    this.seqStride = timeline.reduce((m, e) => Math.max(m, e.message.seq), -1) + 1;
    this.clock = opts.clock ?? (() => Date.now());
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.index = 0;
    this.loopIndex = 0;
    this.startedAt = this.clock();
    this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private dueAt(i: number): number {
    return this.timeline[i]!.atMs + this.loopIndex * this.loopPeriodMs;
  }

  private tick = (): void => {
    this.timer = null;
    if (!this.running) return;
    const elapsed = (this.clock() - this.startedAt) * this.speed;
    for (;;) {
      if (this.index >= this.timeline.length) {
        if (this.opts.loop && this.timeline.length > 0) {
          this.loopIndex += 1;
          this.index = 0;
          continue;
        }
        this.running = false;
        this.onEnd();
        return;
      }
      if (this.dueAt(this.index) > elapsed) break;
      const { message } = this.timeline[this.index]!;
      this.index += 1;
      this.onEntry(
        this.loopIndex === 0
          ? message
          : { ...message, seq: message.seq + this.loopIndex * this.seqStride },
      );
      if (!this.running) return; // stop() appelé depuis onEntry
    }
    const delay = Math.max(0, (this.dueAt(this.index) - elapsed) / this.speed);
    this.timer = setTimeout(this.tick, delay);
  };
}

export interface SimulatedSourceOptions extends SimulationOptions {
  /** Multiplicateur de temps (2 = deux fois plus vite). Défaut 1. */
  speed?: number;
  /** Rejoue le scénario en boucle jusqu'à stop() (démo de secours). */
  loop?: boolean;
  /** Horloge de la tablette pour `receivedAt` (ms). Défaut Date.now. */
  now?: () => number;
}

/** Source de positions simulée : joue un scénario en temps réel. */
export class SimulatedSource implements PositionSource {
  readonly kind = "simulated";
  /** Chronologie précalculée (déterministe), exposée pour les tests et l'affichage. */
  readonly timeline: readonly TimelineEntry[];
  readonly scenario: Scenario;
  private player: TimelinePlayer | null = null;
  private onStatus: StatusHandler | undefined;
  private readonly now: () => number;

  constructor(
    scenario: ScenarioInput,
    private readonly opts: SimulatedSourceOptions = {},
  ) {
    this.scenario = ScenarioSchema.parse(scenario);
    this.timeline = simulate(this.scenario, opts);
    this.now = opts.now ?? (() => Date.now());
  }

  start(onMessage: MessageHandler, onStatus?: StatusHandler): void {
    if (this.player) return;
    this.onStatus = onStatus;
    const rateHz = effectiveOptions(this.scenario, this.opts).rateHz ?? DEFAULT_RATE_HZ;
    const player = new TimelinePlayer(
      this.timeline,
      (m) => {
        const message: PositionMessage = { ...m, receivedAt: this.now() };
        onMessage(message);
      },
      () => {
        this.player = null;
        this.onStatus?.({ state: "closed", detail: "Fin du scénario" });
      },
      {
        speed: this.opts.speed ?? 1,
        loop: this.opts.loop ?? false,
        loopPeriodMs: this.scenario.durationS * 1000 + 1000 / rateHz,
      },
    );
    this.player = player;
    onStatus?.({ state: "open", detail: `Simulation : ${this.scenario.name}` });
    player.start();
  }

  stop(): void {
    if (!this.player) return;
    this.player.stop();
    this.player = null;
    this.onStatus?.({ state: "closed", detail: "Simulation arrêtée" });
  }
}
