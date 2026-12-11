import { describe, expect, it } from "vitest";
import {
  createBuilding,
  createLevel,
  createManualElement,
  type Level,
  type Point,
} from "@reperage/plan-schema";
import { placeStartAt, teamPlanPosition } from "../src/app/trackingActions";
import { TRACKING_CONFIG } from "../src/config/tracking";
import {
  DEFAULT_CALIBRATION,
  beaconToPlan,
  dominantWallAxis,
  engageAt,
  headingToPlan,
  planFrameFor,
  snapToAxis,
  type PlanFrame,
} from "../src/domain/beaconFrame";
import { restartTrail } from "../src/domain/mapMatching";
import { parseTelemetryLine } from "../src/domain/telemetry";
import { EMPTY_TRACKING, applyMessage, clearTrails } from "../src/domain/tracking";
import { usePlanStore } from "../src/store/planStore";
import { useTrackingStore } from "../src/store/trackingStore";

const DEG = Math.PI / 180;
const close = (a: Point, b: Point, digits = 6) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};
/** Écart angulaire (rad) entre deux directions. */
const angleGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

const wall = (a: Point, b: Point) =>
  createManualElement({ kind: "wall", points: [a, b], thickness: 0.2 });

/** Rotation de `deg` degrés autour de `c`. */
const rot = ([x, y]: Point, deg: number, c: Point = [10, 10]): Point => {
  const r = deg * DEG;
  const dx = x - c[0];
  const dy = y - c[1];
  return [c[0] + dx * Math.cos(r) - dy * Math.sin(r), c[1] + dx * Math.sin(r) + dy * Math.cos(r)];
};

/** Bâtiment rectangulaire 20 × 20 m tourné de `deg`, entrée au milieu du bas. */
function building(deg: number, extra: Level["elements"] = []): { level: Level; entrance: Point } {
  const corners: Point[] = [
    [0, 0],
    [20, 0],
    [20, 20],
    [0, 20],
  ].map((p) => rot(p as Point, deg));
  const walls = corners.map((a, i) => wall(a, corners[(i + 1) % 4]!));
  // Couloir d'entrée perpendiculaire à la façade.
  walls.push(
    wall(rot([9, 20], deg), rot([9, 16], deg)),
    wall(rot([11, 20], deg), rot([11, 16], deg)),
  );
  return {
    level: { ...createLevel("RDC", 0), elements: [...walls, ...extra] },
    entrance: rot([10, 20], deg),
  };
}

describe("jauge d'orientation par binôme", () => {
  const frame: PlanFrame = {
    entrance: [5, 5],
    entryAngle: 0,
    mirror: false,
    distanceScale: 1,
    hasEntrance: true,
    entrySource: "config",
  };

  it("fait pivoter le trajet autour du point de départ", () => {
    const cal = { ...DEFAULT_CALIBRATION, rotationDeg: 90 };
    close(beaconToPlan([0, 0], cal, frame), [5, 5]);
    close(beaconToPlan([3, 0], cal, frame), [5, 8]); // 90° horaire, y vers le bas
  });

  it("le cône d'orientation tourne d'autant", () => {
    expect(headingToPlan(0, frame, { rotationDeg: -30 })).toBeCloseTo(-30 * DEG);
  });

  it("« Engager » garde la correction d'orientation du pied", () => {
    expect(engageAt([4, 4], 10, 12).rotationDeg).toBe(12);
    expect(engageAt([4, 4], 10).rotationDeg).toBe(0);
  });
});

describe("direction d'entrée alignée sur les murs", () => {
  it("retrouve la grille du bâtiment (à 90° près)", () => {
    const { level, entrance } = building(10);
    const axis = dominantWallAxis(level, entrance, 4, 0.4)!;
    expect(angleGap(4 * axis, 4 * 10 * DEG)).toBeLessThan(1e-6);
  });

  it("choisit, sur cette grille, la direction qui entre dans le bâtiment", () => {
    for (const deg of [0, 10, -25, 37]) {
      const { level, entrance } = building(deg);
      const f = planFrameFor(level, entrance, { ...TRACKING_CONFIG, entryHeadingDeg: null });
      expect(f.entrySource).toBe("walls");
      // Entrée en bas : entrer = monter, soit −90° tourné de `deg`.
      expect(angleGap(f.entryAngle, (deg - 90) * DEG)).toBeLessThan(1e-6);
    }
  });

  it("un mur parasite isolé ne fausse pas l'axe", () => {
    const { level, entrance } = building(0, [wall([9, 18.5], [10.2, 17.3])]); // 45°, 1,7 m
    const f = planFrameFor(level, entrance, { ...TRACKING_CONFIG, entryHeadingDeg: null });
    expect(angleGap(f.entryAngle, -90 * DEG)).toBeLessThan(1e-6);
  });

  it("sans mur près de l'entrée : direction vers le centre du plan", () => {
    const level: Level = {
      ...createLevel("RDC", 0),
      elements: [wall([0, 0], [1, 0]), wall([40, 40], [41, 41])],
    };
    const f = planFrameFor(level, [20, 0], {
      ...TRACKING_CONFIG,
      entryHeadingDeg: null,
      entryWallRadiusM: 2,
    });
    expect(f.entrySource).toBe("center");
  });

  it("désactivable dans la config", () => {
    const { level, entrance } = building(10);
    const f = planFrameFor(level, entrance, {
      ...TRACKING_CONFIG,
      entryHeadingDeg: null,
      entryAlignToWalls: false,
    });
    expect(f.entrySource).toBe("center");
  });

  it("snapToAxis prend la direction de la grille la plus proche", () => {
    expect(snapToAxis(80 * DEG, 5 * DEG)).toBeCloseTo(95 * DEG);
    expect(snapToAxis(-170 * DEG, 5 * DEG)).toBeCloseTo(-175 * DEG);
  });
});

describe("réinitialiser le tracé", () => {
  it("efface les trajets mais garde positions, victimes et journal", () => {
    let s = EMPTY_TRACKING;
    const lines = [
      '{"id":"B1","x":0,"y":0,"etage":0,"etat":"NORMAL","bat":100,"rssi":-50,"snr":9,"pas":0,"pied":1,"seq":1,"sauts":0}',
      '{"id":"B1","x":5,"y":0,"etage":0,"etat":"NORMAL","bat":100,"rssi":-50,"snr":9,"pas":4,"pied":1,"seq":2,"sauts":0}',
      '{"id":"B1","type":"VICTIME","x":5,"y":0,"etage":0,"sauts":0}',
    ];
    lines.forEach((l, i) => {
      s = applyMessage(s, parseTelemetryLine(l)!, i, () => "l1", TRACKING_CONFIG).state;
    });
    expect(s.teams.B1!.trail.length).toBe(2);
    const cleared = clearTrails(s, 99);
    expect(cleared.teams.B1!.trail).toEqual([{ p: [5, 0], levelId: "l1", at: 99 }]);
    expect(cleared.teams.B1!.position).toEqual([5, 0]);
    expect(cleared.victims).toHaveLength(1);
    expect(cleared.events).toEqual(s.events);
  });

  it("le trajet recalé repart de la position affichée", () => {
    const m = restartTrail(
      {
        levelId: "l1",
        matched: [3, 4],
        correction: [0, 1],
        againstWall: false,
        trail: [
          { p: [0, 0], at: 0, gap: true },
          { p: [3, 4], at: 1, gap: false },
        ],
      },
      7,
    );
    expect(m.trail).toEqual([{ p: [3, 4], at: 7, gap: true }]);
    expect(m.correction).toEqual([0, 1]);
  });
});

describe("placement du point de départ en suivi", () => {
  it("engage les binômes déjà reçus au point touché sans aimanter une porte à 1,5 m", () => {
    const level: Level = {
      ...createLevel("RDC", 0),
      elements: [
        wall([0, 0], [60, 0]),
        wall([60, 0], [60, 40]),
        wall([60, 40], [0, 40]),
        wall([0, 40], [0, 0]),
        createManualElement({
          kind: "door",
          position: [24.1, 29.8],
          width: 0.9,
          angle: 0,
          swing: "unknown",
        }),
      ],
    };
    const b = { ...createBuilding("Test"), levels: [level] };
    usePlanStore.getState().open(b);
    const tracking = applyMessage(
      EMPTY_TRACKING,
      parseTelemetryLine(
        '{"id":"B1","x":32.4,"y":1.0,"z":0.5,"etage":0,"etat":"NORMAL","bat":100,"rssi":-51,"snr":11,"pas":43,"pied":1,"seq":88,"sauts":0}',
      )!,
      1000,
      () => level.id,
      TRACKING_CONFIG,
    ).state;
    useTrackingStore.getState().set({
      tracking,
      calibrations: {},
      teamLevels: {},
      placingStart: true,
      autoEngage: false,
      matching: {},
      particles: {},
    });

    placeStartAt([25.6, 29.8], level);

    const ent = usePlanStore.getState().building?.referenceEntrance;
    expect(ent?.position).toEqual([25.6, 29.8]);
    const st = useTrackingStore.getState();
    expect(st.placingStart).toBe(false);
    expect(st.autoEngage).toBe(true);
    expect(st.calibrations.B1?.origin).toEqual([32.4, 1.0]);
    expect(st.calibrations.B1?.originZ).toBe(0.5);
    const pos = teamPlanPosition(st.tracking.teams.B1!);
    close(pos!.p, [25.6, 29.8]);
  });
});
