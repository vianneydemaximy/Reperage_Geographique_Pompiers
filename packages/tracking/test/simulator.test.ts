import { describe, expect, it } from "vitest";
import {
  ScenarioSchema,
  StationMessageSchema,
  headingOf,
  mulberry32,
  simulate,
  type ScenarioInput,
  type TimelineEntry,
} from "../src";

/** Scénario minimal : un pompier qui marche tout droit vers l'avant (+y) à 1 m/s. */
function straight(patch: Partial<ScenarioInput["devices"][number]> = {}): ScenarioInput {
  return {
    id: "test",
    name: "Test",
    description: "",
    durationS: 10,
    devices: [
      {
        deviceId: "1",
        speedMps: 1,
        path: [
          [0, 0],
          [0, 20],
        ],
        ...patch,
      },
    ],
  };
}

const exact = { noiseM: 0 } as const;
const of = (timeline: TimelineEntry[], id = "1") =>
  timeline.filter((e) => e.message.deviceId === id);

describe("mulberry32", () => {
  it("est déterministe et reste dans [0, 1)", () => {
    const a = mulberry32(123);
    const b = mulberry32(123);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(Array.from({ length: 1000 }, () => b())).toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(124)()).not.toBe(mulberry32(123)());
  });
});

describe("headingOf — convention du cap", () => {
  it("avancer (+y) = 0°, droite (+x) = 90°, reculer (−y) = 180°, gauche (−x) = 270°", () => {
    expect(headingOf(0, 1)).toBe(0);
    expect(headingOf(1, 0)).toBe(90);
    expect(headingOf(0, -1)).toBe(180);
    expect(headingOf(-1, 0)).toBe(270);
    expect(headingOf(1, 1)).toBeCloseTo(45, 9);
  });
});

describe("simulate", () => {
  it("émet à la fréquence demandée, de startS à durationS inclus", () => {
    const at1 = simulate(straight(), { ...exact, rateHz: 1 }).map((e) => e.atMs);
    expect(at1).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]);
    const at2 = simulate(straight({ startS: 2 }), { ...exact, rateHz: 2 }).map((e) => e.atMs);
    expect(at2[0]).toBe(2000);
    expect(at2[1]).toBe(2500);
    expect(at2).toHaveLength(17); // 2,0 → 10,0 s par pas de 0,5 s
  });

  it("refuse une fréquence hors de [0,5 ; 4] Hz et des options incohérentes", () => {
    expect(() => simulate(straight(), { rateHz: 0.4 })).toThrow(RangeError);
    expect(() => simulate(straight(), { rateHz: 5 })).toThrow(RangeError);
    expect(() => simulate(straight(), { packetLoss: 1.5 })).toThrow(RangeError);
    expect(() => simulate(straight(), { noiseM: -1 })).toThrow(RangeError);
    expect(() => simulate(straight(), { headingDriftDegPerMin: Infinity })).toThrow(RangeError);
  });

  it("refuse un scénario invalide (deviceId en double, trajet vide)", () => {
    const dup = straight();
    dup.devices.push({ ...dup.devices[0]! });
    expect(() => simulate(dup)).toThrow();
    expect(() => simulate(straight({ path: [] }))).toThrow();
  });

  it("produit des messages conformes au contrat", () => {
    for (const e of simulate(straight(), { rateHz: 2, noiseM: 0.3, packetLoss: 0.2 })) {
      expect(StationMessageSchema.safeParse(e.message).success).toBe(true);
    }
  });

  it("marche le long du trajet à la vitesse donnée, avec le bon cap", () => {
    const t = simulate(straight(), exact);
    expect(t[0]!.message).toMatchObject({ x: 0, y: 0, heading: 0, seq: 0, floor: 0 });
    expect(t[4]!.message).toMatchObject({ x: 0, y: 4, heading: 0, seq: 4 });
    expect(t[10]!.message).toMatchObject({ x: 0, y: 10 });
  });

  it("cap : marcher vers +x donne 90, vers −y donne 180", () => {
    const right = simulate(
      straight({
        path: [
          [0, 0],
          [5, 0],
        ],
      }),
      exact,
    );
    expect(right[2]!.message).toMatchObject({ x: 2, y: 0, heading: 90 });
    const back = simulate(
      straight({
        path: [
          [0, 0],
          [0, -5],
        ],
      }),
      exact,
    );
    expect(back[2]!.message).toMatchObject({ x: 0, y: -2, heading: 180 });
  });

  it("tourne aux sommets et garde le dernier cap à l'arrêt", () => {
    const t = simulate(
      straight({
        path: [
          [0, 0],
          [0, 3],
          [2, 3],
        ],
      }),
      exact,
    );
    expect(t[2]!.message).toMatchObject({ x: 0, y: 2, heading: 0 });
    expect(t[4]!.message).toMatchObject({ x: 1, y: 3, heading: 90 });
    // Trajet de 5 m terminé à 5 s : reste au dernier point, cap conservé.
    for (const e of t.slice(5)) expect(e.message).toMatchObject({ x: 2, y: 3, heading: 90 });
  });

  it("respecte les pauses (le pompier reste sur place)", () => {
    const t = simulate(straight({ pauses: [{ atS: 2, durationS: 3 }] }), exact);
    const ys = t.map((e) => e.message.y);
    expect(ys).toEqual([0, 1, 2, 2, 2, 2, 3, 4, 5, 6, 7]);
  });

  it("fusionne des pauses qui se chevauchent", () => {
    const t = simulate(
      straight({
        pauses: [
          { atS: 2, durationS: 2 },
          { atS: 3, durationS: 2 },
        ],
      }),
      exact,
    );
    expect(t.map((e) => e.message.y)).toEqual([0, 1, 2, 2, 2, 2, 3, 4, 5, 6, 7]);
  });

  it("applique les changements de statut à partir de leur instant", () => {
    const t = simulate(
      straight({
        events: [
          { atS: 3, status: "prealarm" },
          { atS: 6, status: "distress" },
        ],
      }),
      exact,
    );
    expect(t.map((e) => e.message.status)).toEqual([
      "normal",
      "normal",
      "normal",
      "prealarm",
      "prealarm",
      "prealarm",
      "distress",
      "distress",
      "distress",
      "distress",
      "distress",
    ]);
  });

  it("silences : aucun message, mais le numéro de séquence continue", () => {
    const t = simulate(straight({ silences: [{ fromS: 3, toS: 6 }, { fromS: 9 }] }), exact);
    expect(t.map((e) => e.message.seq)).toEqual([0, 1, 2, 6, 7, 8]);
    expect(t.map((e) => e.atMs)).toEqual([0, 1000, 2000, 6000, 7000, 8000]);
  });

  it("perte de paquets : trous dans seq, taux proche de la consigne", () => {
    const long = { ...straight(), durationS: 2000 };
    const t = simulate(long, { ...exact, packetLoss: 0.1, seed: 7 });
    const emitted = 2001;
    const lost = emitted - t.length;
    expect(lost / emitted).toBeGreaterThan(0.08);
    expect(lost / emitted).toBeLessThan(0.12);
    const seqs = t.map((e) => e.message.seq);
    expect(seqs.some((s, i) => i > 0 && s - seqs[i - 1]! > 1)).toBe(true);
    expect(seqs.every((s, i) => i === 0 || s > seqs[i - 1]!)).toBe(true);
    expect(simulate(long, { ...exact, packetLoss: 1 })).toEqual([]);
  });

  it("est déterministe : mêmes entrées ⇒ même sortie ; graine différente ⇒ bruit différent", () => {
    const opts = { noiseM: 0.2, packetLoss: 0.1, headingDriftDegPerMin: 3, seed: 42 };
    const a = simulate(straight(), opts);
    expect(simulate(straight(), opts)).toEqual(a);
    expect(simulate(straight(), { ...opts, seed: 43 })).not.toEqual(a);
  });

  it("bruit gaussien : moyenne ≈ position vraie, écart-type ≈ noiseM", () => {
    const still = straight({ path: [[3, 4]] });
    const t = simulate({ ...still, durationS: 4000 }, { noiseM: 0.5, rateHz: 1, seed: 3 });
    const xs = t.map((e) => e.message.x);
    const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / xs.length);
    expect(mean).toBeCloseTo(3, 1);
    expect(sd).toBeGreaterThan(0.45);
    expect(sd).toBeLessThan(0.55);
  });

  it("dérive du cap : la trajectoire tourne autour de l'origine (sens horaire)", () => {
    // 90°/min pendant 60 s : à t = 60, rotation de 90° ; marcher 10 m vers +y finit vers +x.
    const t = simulate(
      {
        ...straight({
          speedMps: 1,
          path: [
            [0, 0],
            [0, 10],
          ],
        }),
        durationS: 60,
      },
      { ...exact, headingDriftDegPerMin: 90 },
    );
    const last = t[t.length - 1]!.message;
    expect(last.x).toBeCloseTo(10, 1);
    expect(last.y).toBeCloseTo(0, 1);
    expect(last.heading).toBeCloseTo(90, 1);
    const first = t[0]!.message;
    expect(first).toMatchObject({ x: 0, y: 0, heading: 0 });
  });

  it("étage : celui du point de départ du segment, puis celui du point atteint", () => {
    const t = simulate(
      straight({
        path: [
          [0, 0, 0],
          [0, 4, 1],
          [0, 8, 1],
        ],
      }),
      exact,
    );
    expect(t.map((e) => e.message.floor)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("batterie : décroît selon batteryDrainPerMin, jamais sous 0", () => {
    const t = simulate(
      { ...straight({ batteryStart: 50, batteryDrainPerMin: 30 }), durationS: 200 },
      exact,
    );
    expect(t[0]!.message.battery).toBe(50);
    expect(t[60]!.message.battery).toBe(20);
    expect(t[200]!.message.battery).toBe(0);
  });

  it("arrondit x/y au cm et le cap au dixième de degré", () => {
    for (const e of simulate(straight(), { noiseM: 0.37, seed: 9 })) {
      expect(Math.round(e.message.x * 100) / 100).toBe(e.message.x);
      expect(Math.round(e.message.y * 100) / 100).toBe(e.message.y);
      expect(Math.round(e.message.heading * 10) / 10).toBe(e.message.heading);
      expect(e.message.heading).toBeGreaterThanOrEqual(0);
      expect(e.message.heading).toBeLessThan(360);
    }
  });

  it("plusieurs pompiers : chronologie triée par instant, seq indépendant par boîtier", () => {
    const s: ScenarioInput = {
      ...straight(),
      devices: [
        { deviceId: "a", path: [[0, 0]], startS: 0.5 },
        { deviceId: "b", path: [[0, 0]] },
      ],
    };
    const t = simulate(s, { ...exact, rateHz: 2 });
    const ats = t.map((e) => e.atMs);
    expect([...ats].sort((x, y) => x - y)).toEqual(ats);
    expect(of(t, "a").map((e) => e.message.seq)).toEqual(of(t, "a").map((_e, i) => i));
    expect(of(t, "b")).toHaveLength(21);
    expect(of(t, "a")).toHaveLength(20);
  });

  it("applique les réglages conseillés du scénario, écrasés par les options explicites", () => {
    const s = { ...straight(), durationS: 500, defaults: { packetLoss: 0.5 } };
    expect(ScenarioSchema.parse(s).defaults).toEqual({ packetLoss: 0.5 });
    expect(simulate(s, exact).length).toBeLessThan(400);
    expect(simulate(s, { ...exact, packetLoss: 0 })).toHaveLength(501);
  });
});
