/**
 * Fausse passerelle pour tester l'app sans le montage électronique.
 *
 * Elle reproduit le comportement des firmwares (hardware/firmware) :
 * - pied : la position avance par pas de 1,3 m (FOULEE) dans la direction
 *   de marche, dans le repère du pied (origine = allumage, x = direction
 *   initiale, y à droite) ;
 * - ceinture : immobile 20 s → PREALARME, +10 s → ALARME ; clic = « je vais
 *   bien », double clic = victime, appui long = DETRESSE ; trame toutes les
 *   2 s ± 150 ms et immédiatement à chaque changement d'état ;
 * - LoRa : pertes et relais aléatoires ;
 * - passerelle : MÊMES lignes JSON que passerelle.ino (même format printf).
 *
 * RSSI et SNR à courte distance : calés sur un seul enregistrement de 30 s à
 * distance non mesurée (docs/essais-materiel.md). La décroissance avec la
 * distance reste une hypothèse, jamais mesurée.
 *
 * Le hasard est injecté (`rng`) pour des tests reproductibles.
 */
import type { Point } from "@reperage/plan-schema";
import type { TrackingConfig } from "../config/tracking";
import type { BeaconState } from "./telemetry";

const STRIDE_M = 1.3; // FOULEE dans pied.ino
const WALK_SPEED = 1.1; // m/s, progression prudente en reconnaissance
const T_PREALARM = 20;
const T_ALARM = 10;

type Action = "pause" | "resume" | "victim" | "click" | "longPress" | "footLost" | "footBack";

export type Scenario = {
  id: number;
  /** Départ (s) après le lancement de la simulation. */
  start: number;
  /** Points de passage (m, repère du pied). On boucle à partir de `loopFrom`. */
  route: Point[];
  loopFrom: number;
  script: { at: number; action: Action }[];
};

/**
 * Deux binômes, comme le prototype (2 pompiers). Trajets courts (< 15 m)
 * pour rester dans un plan de bureau, quelle que soit l'orientation.
 */
export const DEFAULT_SCENARIOS: Scenario[] = [
  {
    id: 1,
    start: 1,
    route: [
      [0, 0],
      [6, 0],
      [6, 4],
      [11, 4],
      [11, -2],
      [6, -2],
      [6, 0],
    ],
    loopFrom: 1,
    script: [
      { at: 36, action: "victim" },
      { at: 66, action: "footLost" },
      { at: 76, action: "footBack" },
      { at: 98, action: "pause" },
      { at: 102, action: "longPress" },
      { at: 116, action: "click" },
      { at: 117, action: "resume" },
    ],
  },
  {
    id: 2,
    start: 4,
    route: [
      [0, 0],
      [3, 0],
      [3, -5],
      [9, -5],
      [9, -8],
      [3, -8],
      [3, 0],
    ],
    loopFrom: 1,
    script: [
      { at: 26, action: "pause" },
      { at: 82, action: "click" },
      { at: 83, action: "resume" },
    ],
  },
];

type SimTeam = {
  sc: Scenario;
  /** Position réelle (continue). */
  pos: Point;
  /** Position connue du pied (mise à jour à chaque pas). */
  foot: Point;
  heading: number;
  target: number;
  carry: number;
  steps: number;
  moving: boolean;
  footOk: boolean;
  state: BeaconState;
  stillSince: number;
  stateSince: number;
  seq: number;
  nextTx: number;
  scriptIndex: number;
};

type SimCfg = Pick<TrackingConfig, "simPeriodMs" | "simLossRate" | "simRelayRate"> & {
  /** Ajoute le champ `cap` (trame enrichie). Le firmware actuel ne l'envoie pas. */
  sendHeading?: boolean;
};

export class GatewaySimulator {
  private t = 0;
  private started = false;
  private teams: SimTeam[];

  constructor(
    private readonly cfg: SimCfg,
    private readonly rng: () => number = Math.random,
    scenarios: Scenario[] = DEFAULT_SCENARIOS,
  ) {
    this.teams = scenarios.map((sc) => ({
      sc,
      pos: [...(sc.route[0] ?? [0, 0])] as Point,
      foot: [...(sc.route[0] ?? [0, 0])] as Point,
      heading: 0,
      target: 1,
      carry: 0,
      steps: 0,
      moving: true,
      footOk: true,
      state: "NORMAL",
      stillSince: 0,
      stateSince: 0,
      seq: 0,
      nextTx: sc.start,
      scriptIndex: 0,
    }));
  }

  /** Avance le temps de `dtMs` et renvoie les lignes série produites. */
  advance(dtMs: number): string[] {
    const out: string[] = [];
    if (!this.started) {
      this.started = true;
      out.push("# Passerelle prete - 869.525 MHz SF7 (SIMULATION)");
    }
    const dt = dtMs / 1000;
    this.t += dt;
    for (const s of this.teams) {
      if (this.t < s.sc.start) continue;
      this.runScript(s, out);
      this.walk(s, dt);
      this.updateState(s, out);
      if (this.t >= s.nextTx) {
        this.transmit(s, out, false);
        s.nextTx = this.t + (this.cfg.simPeriodMs + (this.rng() * 300 - 150)) / 1000;
      }
    }
    return out;
  }

  private runScript(s: SimTeam, out: string[]) {
    const script = s.sc.script;
    while (s.scriptIndex < script.length && script[s.scriptIndex]!.at <= this.t) {
      const { action } = script[s.scriptIndex]!;
      s.scriptIndex++;
      if (action === "pause") s.moving = false;
      else if (action === "resume") s.moving = true;
      else if (action === "footLost") s.footOk = false;
      else if (action === "footBack") s.footOk = true;
      else if (action === "victim") this.sendVictim(s, out);
      else if (action === "longPress") this.setState(s, "DETRESSE", out);
      else if (action === "click" && s.state !== "NORMAL") {
        this.setState(s, "NORMAL", out);
        s.stillSince = this.t;
      }
    }
  }

  private walk(s: SimTeam, dt: number) {
    // En détresse ou en alarme, le pompier ne bouge plus.
    if (!s.moving || s.state === "ALARME" || s.state === "DETRESSE") return;
    s.stillSince = this.t;
    let left = WALK_SPEED * dt;
    while (left > 1e-9) {
      const goal = s.sc.route[s.target]!;
      const dx = goal[0] - s.pos[0];
      const dy = goal[1] - s.pos[1];
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) {
        s.target = s.target + 1 >= s.sc.route.length ? s.sc.loopFrom : s.target + 1;
        continue;
      }
      const step = Math.min(left, d);
      s.heading = Math.atan2(dy, dx);
      s.pos = [s.pos[0] + (dx / d) * step, s.pos[1] + (dy / d) * step];
      left -= step;
      s.carry += step;
    }
    // Le pied ne connaît sa position qu'au moment où il se pose (un pas).
    while (s.carry >= STRIDE_M) {
      s.carry -= STRIDE_M;
      if (s.footOk) {
        s.steps++;
        s.foot = [s.pos[0], s.pos[1]];
      }
    }
  }

  private updateState(s: SimTeam, out: string[]) {
    const still = this.t - s.stillSince;
    if (s.state === "NORMAL" && still >= T_PREALARM) this.setState(s, "PREALARME", out);
    else if (s.state === "PREALARME" && still < 0.5) this.setState(s, "NORMAL", out);
    else if (s.state === "PREALARME" && this.t - s.stateSince >= T_ALARM)
      this.setState(s, "ALARME", out);
  }

  private setState(s: SimTeam, state: BeaconState, out: string[]) {
    s.state = state;
    s.stateSince = this.t;
    // Comme changerEtat() : envoi immédiat, répété 3 fois sauf retour à la normale.
    this.transmit(s, out, state !== "NORMAL");
  }

  /** Une trame est perdue ; répétée 3 fois, elle ne l'est que si les 3 le sont. */
  private lost(important: boolean): boolean {
    const p = important ? this.cfg.simLossRate ** 3 : this.cfg.simLossRate;
    return this.rng() < p;
  }

  private hops(): number {
    return this.rng() < this.cfg.simRelayRate ? 1 : 0;
  }

  private transmit(s: SimTeam, out: string[], important: boolean) {
    const seq = s.seq;
    s.seq = (s.seq + 1) % 256;
    if (this.lost(important)) return;
    const hops = this.hops();
    const d = Math.hypot(s.pos[0], s.pos[1]);
    const rssi = Math.round(-42 - d * 2.2 - (hops ? 4 : 0) - this.rng() * 9);
    const snr = Math.max(-10, Math.round(13 - d * 0.6 - this.rng() * 4));
    const fields = [
      `"id":"B${s.sc.id}"`,
      `"x":${s.foot[0].toFixed(1)}`,
      `"y":${s.foot[1].toFixed(1)}`,
      `"etage":0`,
      `"etat":"${s.state}"`,
      `"bat":100`,
      `"rssi":${rssi}`,
      `"snr":${snr}`,
      `"pas":${s.steps}`,
      `"pied":${s.footOk ? 1 : 0}`,
      `"seq":${seq}`,
      `"sauts":${hops}`,
    ];
    if (this.cfg.sendHeading) {
      const deg = ((((s.heading * 180) / Math.PI) % 360) + 360) % 360;
      fields.push(`"cap":${deg.toFixed(0)}`);
    }
    out.push(`{${fields.join(",")}}`);
  }

  private sendVictim(s: SimTeam, out: string[]) {
    s.seq = (s.seq + 1) % 256;
    if (this.lost(true)) return;
    out.push(
      `{"id":"B${s.sc.id}","type":"VICTIME","x":${s.foot[0].toFixed(1)},"y":${s.foot[1].toFixed(1)},"etage":0,"sauts":${this.hops()}}`,
    );
  }
}

/** Générateur pseudo-aléatoire reproductible (mulberry32), pour les tests. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
