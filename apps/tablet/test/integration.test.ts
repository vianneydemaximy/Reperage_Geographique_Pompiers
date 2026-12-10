import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createLevel,
  createManualElement,
  type Point,
} from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../src/config/tracking";
import { planFrameFor } from "../src/domain/beaconFrame";
import { levelGeometry } from "../src/domain/mapMatching";
import { matchStep } from "../src/domain/particleFilter";

const wall = (a: Point, b: Point) =>
  createManualElement({ kind: "wall", points: [a, b], thickness: 0.2 });
const door = {
  kind: "door" as const,
  position: [5, 0] as Point,
  width: 0.9,
  angle: 0,
  swing: "unknown" as const,
};

describe("règles communes aux deux suivis", () => {
  it("la direction réglée par le chef passe avant les murs et la config", () => {
    const l = createLevel("RDC", 0);
    l.elements.push(wall([0, 0], [10, 0]), wall([0, 0], [0, 10]));
    const cfg = { ...TRACKING_CONFIG, headingOffsetDeg: 30 };
    const f = planFrameFor(l, [1, 1], cfg, 1.234);
    expect(f.entrySource).toBe("chief");
    expect(f.entryAngle).toBeCloseTo(1.234);
    expect(planFrameFor(l, [1, 1], cfg).entrySource).toBe("walls");
  });

  it("une porte seulement détectée ne devient pas un passage", () => {
    const auto = createLevel("RDC", 0);
    auto.elements.push(createAutoElement(door, 0.5));
    expect(levelGeometry(auto, TRACKING_CONFIG).passages).toHaveLength(0);
    const manual = createLevel("RDC", 0);
    manual.elements.push(createManualElement(door));
    expect(levelGeometry(manual, TRACKING_CONFIG).passages).toHaveLength(1);
  });

  it("le filtre particulaire retient un binôme du bon côté d'un mur", () => {
    const l = createLevel("RDC", 0);
    l.elements.push(
      wall([0, 0], [20, 0]),
      wall([20, 0], [20, 3]),
      wall([20, 3], [0, 3]),
      wall([0, 3], [0, 0]),
    );
    // Couloir de 3 m : la mesure dérive lentement vers le mur du bas.
    let s = matchStep(null, [1, 1.5], 0, l, "B1");
    for (let i = 1; i <= 30; i++) s = matchStep(s, [1 + i * 0.5, 1.5 + i * 0.1], i * 2000, l, "B1");
    expect(s!.estimate[1]).toBeLessThan(3);
  });
});
