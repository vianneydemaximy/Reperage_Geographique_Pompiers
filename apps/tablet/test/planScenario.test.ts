import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createLevel,
  createManualElement,
  type Level,
  type Point,
} from "@reperage/plan-schema";
import {
  buildWalkGrid,
  cellOf,
  lineOfSight,
  nearestFree,
  pathTo,
  walkDistances,
} from "../src/domain/planRoutes";
import { planScenario } from "../src/domain/planScenario";
import { toPlanPoint } from "../src/domain/tracking";

const wall = (a: Point, b: Point) =>
  createAutoElement({ kind: "wall", points: [a, b], thickness: 0.2 }, 0.9);

/**
 * Bâtiment 20 × 10 m : un couloir en bas (y 7–10), deux pièces en haut (0–10 et 10–20 en x,
 * y 0–7) séparées par un mur, chacune ouverte sur le couloir par une porte. Entrée à gauche
 * du couloir.
 */
function building(): Level {
  const level = createLevel("RDC", 0);
  level.elements.push(
    wall([0, 0], [20, 0]),
    wall([20, 0], [20, 10]),
    wall([20, 10], [0, 10]),
    wall([0, 10], [0, 9]), // entrée : ouverture y 7,4–9 sur la façade gauche, côté couloir
    wall([0, 7.4], [0, 0]),
    wall([10, 0], [10, 7]),
    // mur entre pièces et couloir, avec deux portes (x 4–5 et x 15–16)
    wall([0, 7], [4, 7]),
    wall([5, 7], [15, 7]),
    wall([16, 7], [20, 7]),
    createManualElement({
      kind: "door",
      position: [4.5, 7],
      width: 0.9,
      angle: 0,
      swing: "unknown",
    }),
    createManualElement({
      kind: "door",
      position: [15.5, 7],
      width: 0.9,
      angle: 0,
      swing: "unknown",
    }),
  );
  return level;
}
const entrance = { position: [0, 8.2] as Point, heading: 0 }; // regarde vers +x (l'intérieur)

describe("trajets sur le plan", () => {
  it("le plus court chemin passe par la porte, pas à travers le mur", () => {
    const g = buildWalkGrid(building())!;
    const from = nearestFree(g, [1, 8.5]);
    const to = cellOf(g, [15, 3]);
    const cells = pathTo(g, walkDistances(g, from), to)!;
    expect(cells).not.toBeNull();
    for (const i of cells) expect(g.blocked[i]).toBe(0);
    // Il franchit y = 7 entre x 15 et 16 (la porte de la pièce de droite).
    const crossing = cells.find((i) => Math.abs(Math.floor(i / g.cols) * g.cell + g.y0 - 7) < 0.3);
    const x = (crossing! % g.cols) * g.cell + g.x0;
    expect(x).toBeGreaterThan(14.6);
    expect(x).toBeLessThan(16.4);
  });

  it("deux binômes, chaque segment du trajet reste dans l'espace libre", () => {
    const level = building();
    const r = planScenario(level, entrance, "explore", 7);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.scenario.devices).toHaveLength(4);
    const g = buildWalkGrid(level)!;
    for (const d of r.scenario.devices) {
      // Repère pompier → plan, puis segment par segment (sauf le pas de porte de l'entrée).
      const pts = d.path.map((p) => toPlanPoint({ x: p[0], y: p[1], heading: 0 }, entrance).m);
      for (let i = 2; i < pts.length; i++) expect(lineOfSight(g, pts[i - 1]!, pts[i]!)).toBe(true);
      expect(d.path[0]).toEqual([0, 0]);
    }
  });

  it("même graine, mêmes pièces (rejeu reproductible)", () => {
    const level = building();
    const a = planScenario(level, entrance, "explore", 3);
    const b = planScenario(level, entrance, "explore", 3);
    expect(a).toEqual(b);
  });

  it("variante homme à terre : le chef du binôme B finit immobile", () => {
    const r = planScenario(building(), entrance, "downed", 5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const chiefB = r.scenario.devices.find((d) => d.deviceId === "3")!;
    expect(chiefB.events?.map((e) => e.status)).toEqual(["prealarm", "immobile"]);
  });

  it("explique pourquoi c'est impossible sans murs", () => {
    const r = planScenario(createLevel("RDC", 0), entrance);
    expect(r.ok).toBe(false);
  });
});
