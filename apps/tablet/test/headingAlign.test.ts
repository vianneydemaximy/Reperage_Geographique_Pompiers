import { describe, expect, it } from "vitest";
import { createLevel, createManualElement, type Level, type Point } from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../src/config/tracking";
import {
  DEFAULT_CALIBRATION,
  beaconToPlan,
  withRotation,
  type PlanFrame,
} from "../src/domain/beaconFrame";
import { straightLegEnding, wallHeadingCheck } from "../src/domain/headingAlign";

const DEG = Math.PI / 180;
const cfg = TRACKING_CONFIG;

const frame: PlanFrame = {
  entrance: [0, 0],
  entryAngle: 0,
  mirror: false,
  distanceScale: 1,
  hasEntrance: true,
  entrySource: "config",
};

const wall = (points: Point[]) => createManualElement({ kind: "wall", points, thickness: 0.2 });

/** Couloir de 3 m de large, orienté selon x. */
const corridor: Level = {
  ...createLevel("RDC", 0),
  elements: [
    wall([
      [0, -1.5],
      [40, -1.5],
    ]),
    wall([
      [0, 1.5],
      [40, 1.5],
    ]),
  ],
};

/** `n` pas de 1,3 m dans la direction `deg` (repère du pied). */
const walk = (deg: number, n: number): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => [
    1.3 * i * Math.cos(deg * DEG),
    1.3 * i * Math.sin(deg * DEG),
  ]);

describe("ligne droite", () => {
  it("reconnaît un trajet droit, même avec le bruit des pas", () => {
    const pts = walk(20, 10).map(([x, y], i): Point => [x!, y! + (i % 2 ? 0.2 : -0.2)]);
    const leg = straightLegEnding(pts, cfg)!;
    expect(leg.from).toEqual(pts[0]);
    expect(leg.to).toEqual(pts[10]);
  });

  it("s'arrête au dernier virage", () => {
    const pts: Point[] = [];
    for (let x = 0; x <= 10; x++) pts.push([x, 0]);
    for (let y = 1; y <= 8; y++) pts.push([10, y]);
    const leg = straightLegEnding(pts, cfg)!;
    expect(leg.from).toEqual([10, 0]);
    expect(leg.to).toEqual([10, 8]);
  });

  it("rien tant qu'il n'y a pas deux points", () => {
    expect(straightLegEnding([], cfg)).toBeNull();
    expect(straightLegEnding([[0, 0]], cfg)).toBeNull();
  });
});

describe("cap recalé sur les murs", () => {
  const check = (deg: number, steps = 8, level = corridor) => {
    const pts = walk(deg, steps);
    return wallHeadingCheck(
      level,
      { from: pts[0]!, to: pts[pts.length - 1]! },
      DEFAULT_CALIBRATION,
      frame,
      cfg,
    );
  };

  it("tourne le binôme pour suivre l'axe du couloir", () => {
    expect(check(12).deltaDeg).toBeCloseTo(-12, 1);
    expect(check(-9).deltaDeg).toBeCloseTo(9, 1);
  });

  it("retrouve aussi les couloirs dans l'autre sens et en travers", () => {
    expect(check(180 - 8).deltaDeg).toBeCloseTo(8, 1);
    expect(check(90 + 10).deltaDeg).toBeCloseTo(-10, 1);
  });

  it("ne corrige pas un écart trop grand : on ne sait pas quel mur est suivi", () => {
    expect(check(30).deltaDeg).toBeNull();
  });

  it("ne corrige pas le bruit de pas (zone morte)", () => {
    expect(check(1.5).deltaDeg).toBeNull();
  });

  it("ne corrige pas une ligne trop courte, et la signale", () => {
    const r = check(10, 2);
    expect(r.deltaDeg).toBeNull();
    expect(r.lengthM).toBeLessThan(cfg.alignMinLegM);
  });

  it("ne corrige pas sans mur à proximité", () => {
    const empty: Level = { ...createLevel("RDC", 0), elements: [] };
    expect(check(12, 8, empty).deltaDeg).toBeNull();
  });
});

describe("rotation autour du point actuel", () => {
  it("le point actuel ne bouge pas, le trajet passé pivote autour de lui", () => {
    const f: PlanFrame = { ...frame, entrance: [5, 5] };
    const here: Point = [4, 0];
    const next = withRotation(here, DEFAULT_CALIBRATION, f, 90);
    const shown = beaconToPlan(here, next, f);
    expect(shown[0]).toBeCloseTo(9);
    expect(shown[1]).toBeCloseTo(5);
    const start = beaconToPlan([0, 0], next, f); // 4 m derrière, tourné de 90° horaire
    expect(start[0]).toBeCloseTo(9);
    expect(start[1]).toBeCloseTo(1);
    expect(next.rotationDeg).toBe(90);
  });
});
