import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createBuilding,
  createLevel,
  createManualElement,
  type Building,
  type Level,
  type Point,
} from "@reperage/plan-schema";
import { matchStep, PARTICLES } from "../src/domain/mapMatch";
import { evaluateMatching } from "../src/domain/mapMatchEval";
import { planScenario } from "../src/domain/planScenario";
import { EMPTY_TRACKING, reduceMessage, type TrackingEntrance } from "../src/domain/tracking";

const wall = (a: Point, b: Point) =>
  createAutoElement({ kind: "wall", points: [a, b], thickness: 0.2 }, 0.9);
const door = (p: Point) =>
  createManualElement({ kind: "door", position: p, width: 0.9, angle: 0, swing: "unknown" });

/**
 * Bâtiment 30 × 14 m : couloir central (y 6–8), trois pièces au nord et trois au sud, chacune
 * ouverte sur le couloir par une porte. Entrée à gauche du couloir.
 */
function building(): { b: Building; level: Level; entrance: TrackingEntrance } {
  const level = createLevel("RDC", 0);
  level.elements.push(
    wall([0, 0], [30, 0]),
    wall([30, 0], [30, 14]),
    wall([30, 14], [0, 14]),
    wall([0, 14], [0, 8]),
    wall([0, 6], [0, 0]),
    wall([10, 0], [10, 6]),
    wall([20, 0], [20, 6]),
    wall([10, 8], [10, 14]),
    wall([20, 8], [20, 14]),
  );
  for (const y of [6, 8]) {
    // Murs du couloir, une porte de 1 m par pièce (x 4–5, 14–15, 24–25).
    level.elements.push(
      wall([0, y], [4, y]),
      wall([5, y], [14, y]),
      wall([15, y], [24, y]),
      wall([25, y], [30, y]),
    );
    for (const x of [4.5, 14.5, 24.5]) level.elements.push(door([x, y]));
  }
  const entrance: TrackingEntrance = { levelId: level.id, position: [0, 7], heading: 0 };
  const b: Building = { ...createBuilding("Test"), levels: [level] };
  return { b, level, entrance };
}

describe("recalage sur les murs", () => {
  it("réduit l'écart à la vraie position et les traversées de murs", () => {
    const { b, level, entrance } = building();
    const sc = planScenario(level, entrance, "explore", 3);
    expect(sc.ok).toBe(true);
    if (!sc.ok) return;
    // Dérive forte (8°/min) : sans recalage, la trace sort nettement des pièces.
    const ev = evaluateMatching(b, entrance, sc.scenario, {
      headingDriftDegPerMin: 8,
      noiseM: 0.15,
    });
    expect(ev.raw.mean).toBeGreaterThan(1);
    expect(ev.raw.wallCrossings).toBeGreaterThan(5);
    expect(ev.matched.mean).toBeLessThan(ev.raw.mean * 0.6);
    expect(ev.matched.wallCrossings).toBeLessThan(ev.raw.wallCrossings / 3);
  });

  it("sans dérive, ne dégrade pas la position", () => {
    const { b, level, entrance } = building();
    const sc = planScenario(level, entrance, "explore", 5);
    if (!sc.ok) throw new Error(sc.reason);
    const ev = evaluateMatching(b, entrance, sc.scenario, {
      headingDriftDegPerMin: 0,
      noiseM: 0.1,
    });
    expect(ev.matched.mean).toBeLessThan(0.6);
    expect(ev.matched.mean).toBeLessThan(ev.raw.mean + 0.2);
  });

  it("est déterministe : même suite de messages, mêmes positions (rejeu RETEX)", () => {
    const { level } = building();
    const run = () => {
      let s = matchStep(null, [1, 7], 0, level, "1");
      for (let i = 1; i <= 20; i++)
        s = matchStep(s, [1 + i * 0.5, 7 + i * 0.05], i * 500, level, "1");
      return s!.estimate;
    };
    expect(run()).toEqual(run());
  });

  it("ne bloque pas le pompier si toutes les hypothèses traversent un mur (plan faux)", () => {
    const { level } = building();
    // Départ dans le couloir, puis on « traverse » le mur nord en plein milieu (pas de porte).
    let s = matchStep(null, [7, 7], 0, level, "1");
    for (let i = 1; i <= 8; i++) s = matchStep(s, [7, 7 - i * 0.5], i * 500, level, "1");
    expect(s!.collapses).toBeGreaterThan(0);
    expect(s!.estimate[1]).toBeLessThan(5); // il a suivi le déplacement mesuré
    expect(s!.xs.length).toBe(PARTICLES);
  });

  it("garde la position brute à côté, et l'affiche quand le recalage est coupé", () => {
    const { b, entrance } = building();
    const msg = (seq: number, y: number) => ({
      deviceId: "1",
      seq,
      x: 0,
      y,
      heading: 0,
      floor: 0,
      status: "normal" as const,
      battery: 90,
      receivedAt: seq * 500,
    });
    let on = EMPTY_TRACKING;
    let off = EMPTY_TRACKING;
    for (let i = 0; i < 10; i++) {
      on = reduceMessage(on, msg(i, i * 0.6), { building: b, entrance, mapMatching: true });
      off = reduceMessage(off, msg(i, i * 0.6), { building: b, entrance });
    }
    expect(on.devices["1"]!.match).not.toBeNull();
    expect(on.devices["1"]!.raw.m).toEqual(off.devices["1"]!.pose.m);
    expect(on.devices["1"]!.rawTrail).toEqual(off.devices["1"]!.trail);
    expect(off.devices["1"]!.match).toBeNull();
  });
});
