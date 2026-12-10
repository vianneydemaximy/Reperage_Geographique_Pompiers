import { describe, expect, it } from "vitest";
import { createLevel, createManualElement, type Point } from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../src/config/tracking";
import { DEFAULT_CALIBRATION, beaconToPlan, planFrameFor } from "../src/domain/beaconFrame";
import { planScenarios, planToBeacon } from "../src/domain/planWalk";
import { seededRng } from "../src/domain/simulation";

const wall = (a: Point, b: Point) =>
  createManualElement({ kind: "wall", points: [a, b], thickness: 0.2 });

/** Couloir central (y 6–8) bordé de deux grandes pièces ouvertes par une brèche. */
function level() {
  const l = createLevel("RDC", 0);
  l.elements.push(
    wall([0, 0], [30, 0]),
    wall([30, 0], [30, 14]),
    wall([30, 14], [0, 14]),
    wall([0, 14], [0, 8]),
    wall([0, 6], [0, 0]),
    wall([0, 6], [20, 6]),
    wall([22, 6], [30, 6]),
    wall([0, 8], [20, 8]),
    wall([22, 8], [30, 8]),
  );
  return l;
}

describe("trajets simulés sur le plan", () => {
  const l = level();
  const frame = planFrameFor(
    l,
    [0, 7],
    { ...TRACKING_CONFIG, mirror: true, distanceScale: 0.9 },
    0,
  );

  it("la conversion plan → pied est l'inverse de l'affichage", () => {
    const p: Point = [12, 3];
    const back = beaconToPlan(planToBeacon(p, frame), DEFAULT_CALIBRATION, frame);
    expect(back[0]).toBeCloseTo(p[0]);
    expect(back[1]).toBeCloseTo(p[1]);
  });

  it("part de l'origine du pied et s'enfonce dans le bâtiment", () => {
    const sc = planScenarios(l, frame, seededRng(1));
    expect(sc).not.toBeNull();
    for (const s of sc!) {
      expect(s.route[0]).toEqual([0, 0]);
      const far = Math.max(...s.route.map(([x, y]) => Math.hypot(x, y)));
      expect(far).toBeGreaterThan(5);
    }
  });

  it("renonce sans murs ou sans entrée", () => {
    const empty = createLevel("RDC", 0);
    expect(planScenarios(empty, frame, seededRng(1))).toBeNull();
    expect(planScenarios(l, planFrameFor(l, undefined, TRACKING_CONFIG), seededRng(1))).toBeNull();
  });
});
