import { describe, expect, it } from "vitest";
import {
  createAutoElement,
  createLevel,
  createManualElement,
  type Level,
  type Point,
} from "@reperage/plan-schema";
import { TRACKING_CONFIG } from "../src/config/tracking";
import {
  firstCrossing,
  levelGeometry,
  matchStep,
  mergeOpening,
  snapUnavailableReason,
  type MatchState,
} from "../src/domain/mapMatching";

const cfg = { ...TRACKING_CONFIG, wallMarginM: 0.3, learnedOpeningRadiusM: 1.2 };

const wall = (points: Point[], confidence?: number) =>
  confidence === undefined
    ? createManualElement({ kind: "wall", points, thickness: 0.2 })
    : createAutoElement({ kind: "wall", points, thickness: 0.2 }, confidence);

/** Niveau étalonné avec un mur horizontal y = 0 de x = −10 à 10. */
function levelWith(elements: Level["elements"]): Level {
  return {
    ...createLevel("RDC", 0),
    scale: { metersPerPixel: 0.02, method: "manual", uncertainty: 0.05 },
    elements,
  };
}
const corridor = levelWith([
  wall([
    [-10, 0],
    [10, 0],
  ]),
]);
const geo = levelGeometry(corridor, cfg);

const at = (matched: Point, correction: Point = [0, 0]): MatchState => ({
  levelId: corridor.id,
  matched,
  correction,
  againstWall: false,
  trail: [{ p: matched, at: 0, gap: true }],
});
const step = (prev: MatchState | null, raw: Point, budget = 1, learned: Point[] = []) =>
  matchStep(prev, raw, corridor.id, geo, learned, budget, 1, cfg);

const close = (a: Point, b: Point) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

describe("géométrie du niveau", () => {
  it("ignore les murs détectés peu fiables, garde les murs vérifiés ou manuels", () => {
    const g = levelGeometry(
      levelWith([
        wall(
          [
            [0, 0],
            [1, 0],
          ],
          0.2,
        ),
        wall(
          [
            [0, 1],
            [1, 1],
            [1, 2],
          ],
          0.8,
        ),
        wall([
          [5, 5],
          [6, 5],
        ]),
      ]),
      { minWallConfidence: 0.4, doorMarginM: 0.3 },
    );
    expect(g.walls).toHaveLength(3); // 2 segments + 1 segment manuel
  });

  it("une porte et une issue deviennent des passages", () => {
    const g = levelGeometry(
      levelWith([
        createManualElement({
          kind: "door",
          position: [2, 0],
          width: 0.9,
          angle: 0,
          swing: "unknown",
        }),
        createManualElement({ kind: "emergencyExit", position: [8, 0], angle: 0, isFinal: true }),
      ]),
      { minWallConfidence: 0.4, doorMarginM: 0.3 },
    );
    expect(g.passages[0]?.radius).toBeCloseTo(0.75);
    expect(g.passages[1]?.radius).toBeCloseTo(0.9);
  });

  it("pas de recalage si l'échelle du plan n'est pas étalonnée", () => {
    const provisional = { ...corridor, scale: { ...corridor.scale, uncertainty: 1 } };
    expect(snapUnavailableReason(provisional, geo, cfg)).toMatch(/Échelle/);
    expect(snapUnavailableReason(corridor, geo, cfg)).toBeNull();
  });
});

describe("recalage sur les murs", () => {
  it("première mesure : affichée telle quelle", () => {
    const { state } = step(null, [3, -2]);
    close(state.matched, [3, -2]);
  });

  it("sans mur traversé, la mesure n'est pas modifiée", () => {
    const { state, opening } = step(at([0, -2]), [3, -1]);
    close(state.matched, [3, -1]);
    expect(opening).toBeNull();
  });

  it("dérive contre un mur : le point glisse le long, du bon côté", () => {
    // Marche le long du mur, la dérive l'emmène 0,4 m derrière.
    const { state, opening } = step(at([0, -0.5]), [2, 0.4]);
    close(state.matched, [2, -0.3]);
    expect(state.againstWall).toBe(true);
    expect(opening).toBeNull();
    close(state.correction, [0, -0.7]);
  });

  it("la correction est gardée : les pas suivants restent recalés", () => {
    const first = step(at([0, -0.5]), [2, 0.4]).state;
    const next = step(first, [4, 0.4]).state;
    close(next.matched, [4, -0.3]);
  });

  it("traversée franche au-delà de la marge d'erreur : la mesure gagne, ouverture signalée", () => {
    const { state, opening } = step(at([0, -0.5]), [0, 2.5], 1);
    close(state.matched, [0, 2.5]);
    close(opening!.position, [0, 0]);
    expect(opening!.angle).toBeCloseTo(0);
  });

  it("la marge d'erreur grandit avec la distance : même traversée tolérée plus tard", () => {
    const { state, opening } = step(at([0, -0.5]), [0, 2.5], 4);
    close(state.matched, [0, -0.3]);
    expect(opening).toBeNull();
  });

  it("une porte du plan se franchit librement", () => {
    const withDoor = levelWith([
      ...corridor.elements,
      createManualElement({
        kind: "door",
        position: [0, 0],
        width: 0.9,
        angle: 0,
        swing: "unknown",
      }),
    ]);
    const g = levelGeometry(withDoor, cfg);
    const { state } = matchStep(at([0, -1]), [0.2, 1], corridor.id, g, [], 1, 1, cfg);
    close(state.matched, [0.2, 1]);
  });

  it("une ouverture apprise se franchit ensuite librement", () => {
    const { state, opening } = step(at([0, -0.5]), [0, 2.5], 1, [[0.3, 0]]);
    close(state.matched, [0, 2.5]);
    expect(opening).toBeNull();
  });

  it("coincé dans un angle : le point ne traverse pas", () => {
    const corner = levelWith([
      wall([
        [-10, 0],
        [0, 0],
        [0, -10],
      ]),
    ]);
    const g = levelGeometry(corner, cfg);
    const { state } = matchStep(at([-1, -1]), [1, 1], corridor.id, g, [], 5, 1, cfg);
    expect(state.matched[0]).toBeLessThan(0);
    expect(state.matched[1]).toBeLessThan(0);
  });

  it("changement d'étage : le recalage repart de la mesure", () => {
    const { state } = matchStep(at([0, -0.5], [0, -1]), [5, 5], "autre", geo, [], 1, 1, cfg);
    close(state.matched, [5, 5]);
    close(state.correction, [0, 0]);
  });

  it("outils : premier mur coupé et fusion des ouvertures proches", () => {
    expect(firstCrossing([0, -1], [0, 1], geo.walls, [])?.point).toEqual([0, 0]);
    expect(firstCrossing([0, -1], [0, -0.5], geo.walls, [])).toBeNull();
    expect(mergeOpening([[0, 0]], [0.5, 0], 1.2)).toHaveLength(1);
    expect(mergeOpening([[0, 0]], [3, 0], 1.2)).toHaveLength(2);
  });
});
