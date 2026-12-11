import { describe, expect, it } from "vitest";
import { createLevel, type Level, type Point } from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../src/config/tracking";
import {
  DEFAULT_CALIBRATION,
  beaconToPlan,
  engageAt,
  headingToPlan,
  planFrameFor,
  recalibrate,
  relativeElevation,
  uncertaintyRadius,
  type PlanFrame,
} from "../src/domain/beaconFrame";
import { GatewaySimulator, seededRng } from "../src/domain/simulation";
import { parseTelemetryLine, splitLines, type TelemetryMessage } from "../src/domain/telemetry";
import {
  EMPTY_TRACKING,
  applyMessage,
  missedBetween,
  updateStale,
  type TrackingState,
} from "../src/domain/tracking";

const LINE =
  '{"id":"B1","x":12.4,"y":-3.1,"etage":0,"etat":"NORMAL","bat":100,"rssi":-41,"snr":12,"pas":48,"pied":1,"seq":57,"sauts":0}';

const close = (a: Point, b: Point) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

describe("lecture des trames de la passerelle", () => {
  it("trame de position du firmware actuel", () => {
    const m = parseTelemetryLine(LINE);
    expect(m).toMatchObject({
      type: "position",
      id: "B1",
      position: [12.4, -3.1],
      state: "NORMAL",
      battery: 100,
      rssi: -41,
      steps: 48,
      footOk: true,
      seq: 57,
      hops: 0,
      heading: null,
    });
  });

  it("trame de victime", () => {
    const m = parseTelemetryLine('{"id":"B2","type":"VICTIME","x":1.5,"y":2,"etage":0,"sauts":1}');
    expect(m).toEqual({ type: "victim", id: "B2", position: [1.5, 2], floor: 0, hops: 1 });
  });

  it("champs enrichis facultatifs (z, cap, immobilité, capteur de torse)", () => {
    const m = parseTelemetryLine(LINE.replace("}", ',"z":3.2,"cap":270,"immobile":12,"mpu":0}'));
    expect(m).toMatchObject({ elevation: 3.2, heading: 270, immobileS: 12, torsoSensorOk: false });
    expect(parseTelemetryLine(LINE)).toMatchObject({ elevation: null });
  });

  it("rejette ce qui n'est pas une trame", () => {
    for (const bad of [
      "# Passerelle prete - 869.525 MHz SF7",
      '{"id":"B1","x":1',
      '{"id":"B1","x":"1","y":2,"etat":"NORMAL"}',
      '{"id":"B1","x":1,"y":2,"etat":"INCONNU"}',
      '{"x":1,"y":2,"etat":"NORMAL"}',
      "[]",
      "",
    ])
      expect(parseTelemetryLine(bad)).toBeNull();
  });

  it("l'identifiant est nettoyé (jamais de code injecté dans l'affichage)", () => {
    const m = parseTelemetryLine(LINE.replace('"B1"', '"<img src=x>B1"'));
    expect(m?.id).toBe("imgsrcxB");
  });

  it("recompose une ligne coupée entre deux paquets USB", () => {
    const a = splitLines("", LINE.slice(0, 30));
    expect(a.lines).toEqual([]);
    const b = splitLines(a.rest, LINE.slice(30) + "\r\n# info\n{");
    expect(b.lines).toEqual([LINE, "# info"]);
    expect(b.rest).toBe("{");
  });
});

describe("repère du pied → repère du plan", () => {
  const frame = (angleDeg: number, mirror = false): PlanFrame => ({
    entrance: [10, 20],
    entryAngle: (angleDeg * Math.PI) / 180,
    mirror,
    distanceScale: 1,
    hasEntrance: true,
    entrySource: "config",
  });

  it("l'origine du pied est l'entrée", () => {
    close(beaconToPlan([0, 0], DEFAULT_CALIBRATION, frame(37)), [10, 20]);
  });

  it("avancer tout droit suit la direction d'entrée", () => {
    // Entrée orientée vers le haut de l'image (−90°, y vers le bas).
    close(beaconToPlan([5, 0], DEFAULT_CALIBRATION, frame(-90)), [10, 15]);
  });

  it("un virage à droite reste à droite (sens horaire, y vers le bas)", () => {
    // Face au haut de l'image, la droite est +x.
    close(beaconToPlan([0, 3], DEFAULT_CALIBRATION, frame(-90)), [13, 20]);
    // Capteur monté à l'envers : miroir.
    close(beaconToPlan([0, 3], DEFAULT_CALIBRATION, frame(-90, true)), [7, 20]);
  });

  it("le cap suit la même rotation que les positions", () => {
    const f = frame(-90);
    const h = headingToPlan(Math.PI / 2, f); // virage à droite
    const p = beaconToPlan([Math.cos(Math.PI / 2), Math.sin(Math.PI / 2)], DEFAULT_CALIBRATION, f);
    close([Math.cos(h), Math.sin(h)], [p[0] - 10, p[1] - 20]);
  });

  it("recaler place le point au toucher et décale le trajet passé d'autant", () => {
    const f = frame(0);
    const cal = recalibrate([4, 1], [30, 30], DEFAULT_CALIBRATION, f, 12);
    close(beaconToPlan([4, 1], cal, f), [30, 30]);
    close(beaconToPlan([0, 0], cal, f), [26, 29]);
    expect(cal.distanceAtCalibration).toBe(12);
  });

  it("engager : la position actuelle devient l'entrée et l'élévation relative repart de zéro", () => {
    const cal = engageAt([7, -2], 9, 0, 1.2);
    close(beaconToPlan([7, -2], cal, frame(45)), [10, 20]);
    expect(relativeElevation(4.2, cal)).toBeCloseTo(3.0);
    expect(relativeElevation(null, cal)).toBeNull();
  });

  it("le halo d'incertitude grandit avec la distance depuis le dernier calage", () => {
    const cfg = { driftRatio: 0.05, minUncertaintyM: 0.8, distanceScale: 1 };
    expect(uncertaintyRadius(5, DEFAULT_CALIBRATION, cfg)).toBe(0.8);
    expect(uncertaintyRadius(100, DEFAULT_CALIBRATION, cfg)).toBeCloseTo(5);
    expect(uncertaintyRadius(100, engageAt([0, 0], 90), cfg)).toBe(0.8);
  });

  it("direction d'entrée automatique : de l'entrée vers le centre du niveau", () => {
    const level: Level = {
      ...createLevel("RDC", 0),
      elements: [],
      source: undefined,
    };
    // Niveau vide : étendue par défaut ; on vérifie seulement le sens.
    const f = planFrameFor(level, [0, 0], { ...TRACKING_CONFIG, entryHeadingDeg: null });
    expect(f.hasEntrance).toBe(true);
    const forced = planFrameFor(level, [0, 0], {
      ...TRACKING_CONFIG,
      entryHeadingDeg: 90,
      headingOffsetDeg: 0,
    });
    expect(forced.entryAngle).toBeCloseTo(Math.PI / 2);
  });
});

const levelOf = () => "l1";
const feed = (s: TrackingState, lines: string[], t0 = 0, dt = 2000) => {
  const events: string[] = [];
  lines.forEach((l, i) => {
    const m = parseTelemetryLine(l) as TelemetryMessage;
    const r = applyMessage(s, m, t0 + i * dt, levelOf, TRACKING_CONFIG);
    s = r.state;
    events.push(...r.events.map((e) => `${e.teamId}:${e.text}`));
  });
  return { s, events };
};
const at = (patch: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(LINE), ...patch });

describe("suivi des binômes", () => {
  it("nouveau binôme, changements d'état et victime sont journalisés", () => {
    const { s, events } = feed(EMPTY_TRACKING, [
      at({ seq: 1 }),
      at({ seq: 2, etat: "PREALARME" }),
      at({ seq: 3, etat: "ALARME" }),
      '{"id":"B1","type":"VICTIME","x":1,"y":1,"etage":0,"sauts":0}',
      at({ seq: 5, etat: "NORMAL" }),
    ]);
    expect(events).toEqual([
      "B1:Connecté au réseau",
      "B1:Pré-alarme : immobile depuis 20 s",
      "B1:ALARME d'immobilité",
      "B1:Victime signalée",
      "B1:Retour à la normale",
    ]);
    expect(s.victims).toHaveLength(1);
    expect(s.events[0]?.text).toBe("Retour à la normale"); // le plus récent en premier
  });

  it("compte les trames perdues grâce au numéro de séquence", () => {
    expect(missedBetween(10, 11)).toBe(0);
    expect(missedBetween(10, 13)).toBe(2);
    expect(missedBetween(254, 1)).toBe(2); // passage 255 → 0
    expect(missedBetween(100, 3)).toBe(0); // grand saut = redémarrage de la ceinture
    const { s } = feed(EMPTY_TRACKING, [at({ seq: 1 }), at({ seq: 4 })]);
    expect(s.teams.B1?.missed).toBe(2);
    expect(s.teams.B1?.received).toBe(2);
  });

  it("direction déduite du déplacement quand la trame n'a pas de cap", () => {
    const { s } = feed(EMPTY_TRACKING, [at({ x: 0, y: 0 }), at({ x: 0, y: 2 })]);
    expect(s.teams.B1?.heading).toBeCloseTo(Math.PI / 2);
    expect(s.teams.B1?.headingSource).toBe("motion");
    expect(s.teams.B1?.distance).toBeCloseTo(2);
  });

  it("perte puis retour du capteur du pied", () => {
    const { events } = feed(EMPTY_TRACKING, [at({}), at({ pied: 0 }), at({ pied: 1 })]);
    expect(events).toContain("B1:Capteur du pied perdu");
    expect(events).toContain("B1:Capteur du pied retrouvé");
  });

  it("binôme sans nouvelles puis liaison rétablie", () => {
    const { s } = feed(EMPTY_TRACKING, [at({})], 0);
    const lost = updateStale(s, 10_000, 6500);
    expect(lost.state.stale).toEqual(["B1"]);
    expect(lost.events[0]?.text).toMatch(/Liaison perdue/);
    expect(updateStale(lost.state, 10_500, 6500).events).toEqual([]);
    const back = applyMessage(
      lost.state,
      parseTelemetryLine(LINE)!,
      11_000,
      levelOf,
      TRACKING_CONFIG,
    );
    expect(updateStale(back.state, 11_000, 6500).events[0]?.text).toBe("Liaison rétablie");
  });
});

describe("fausse passerelle", () => {
  const run = (seconds: number, sendHeading = false) => {
    const sim = new GatewaySimulator({ ...TRACKING_CONFIG, sendHeading }, seededRng(42));
    const lines: string[] = [];
    for (let t = 0; t < seconds * 10; t++) lines.push(...sim.advance(100));
    return lines;
  };

  it("produit uniquement des lignes que la vraie app sait lire", () => {
    const lines = run(150);
    const json = lines.filter((l) => l.startsWith("{"));
    expect(json.length).toBeGreaterThan(100);
    expect(json.every((l) => parseTelemetryLine(l) !== null)).toBe(true);
    expect(lines[0]).toMatch(/^# Passerelle/);
  });

  it("le scénario déroule pré-alarme, alarme, victime, détresse et pertes", () => {
    let s = EMPTY_TRACKING;
    const events: string[] = [];
    run(150).forEach((l, i) => {
      const m = parseTelemetryLine(l);
      if (!m) return;
      const r = applyMessage(s, m, i, levelOf, TRACKING_CONFIG);
      s = r.state;
      events.push(...r.events.map((e) => `${e.teamId}:${e.text}`));
    });
    expect(Object.keys(s.teams).sort()).toEqual(["B1", "B2"]);
    for (const e of [
      "B2:Pré-alarme : immobile depuis 20 s",
      "B2:ALARME d'immobilité",
      "B2:Retour à la normale",
      "B1:Victime signalée",
      "B1:Capteur du pied perdu",
      "B1:DÉTRESSE (bouton)",
    ])
      expect(events).toContain(e);
    expect(s.teams.B1!.missed).toBeGreaterThan(0);
    expect(s.teams.B1!.steps).toBeGreaterThan(20);
  });

  it("mode « cap transmis » : la direction vient de la boussole", () => {
    const m = run(10, true)
      .map(parseTelemetryLine)
      .find((x) => x?.type === "position");
    expect(m?.type === "position" && m.heading !== null).toBe(true);
  });
});
