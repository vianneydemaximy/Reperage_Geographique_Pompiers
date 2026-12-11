import { describe, expect, it } from "vitest";
import {
  READ_MAX_SIDE,
  answerToDrawing,
  answerToWalls,
  applyHomography,
  cutWallsAtDoors,
  readScale,
  type ReadWall,
} from "../src/domain/planReading";

describe("lecture du plan en ligne (ADR 0029)", () => {
  it("réduit l'image de travail sous la limite de l'API", () => {
    expect(readScale(3000, 2250) * 3000).toBeCloseTo(READ_MAX_SIDE);
    expect(readScale(1000, 800)).toBe(1);
  });

  it("ramène le rectangle dans l'image de travail", () => {
    const sent = { width: 1568, height: 1176 };
    const scale = 1568 / 3000;
    const quad = answerToDrawing({ found: true, x0: 400, y0: 200, x1: 1200, y1: 900 }, sent, scale);
    expect(quad).not.toBeNull();
    const [[x0, y0], , [x1, y1]] = quad!;
    expect(x0).toBeCloseTo(400 / scale);
    expect(y0).toBeCloseTo(200 / scale);
    expect(x1).toBeCloseTo(1200 / scale);
    expect(y1).toBeCloseTo(900 / scale);
  });

  it("remet dans l'ordre et borne les coordonnées", () => {
    const quad = answerToDrawing(
      { found: true, x0: 1300, y0: 900, x1: -20, y1: 100 },
      { width: 1000, height: 800 },
      1,
    );
    expect(quad).toEqual([
      [0, 100],
      [1000, 100],
      [1000, 800],
      [0, 800],
    ]);
  });

  it("refuse une réponse absente ou invraisemblable", () => {
    const sent = { width: 1000, height: 800 };
    expect(answerToDrawing(null, sent, 1)).toBeNull();
    expect(answerToDrawing({ found: false, x0: 0, y0: 0, x1: 500, y1: 500 }, sent, 1)).toBeNull();
    // Trop petit (< 4 %) puis toute l'image (> 95 %).
    expect(answerToDrawing({ found: true, x0: 0, y0: 0, x1: 100, y1: 100 }, sent, 1)).toBeNull();
    expect(answerToDrawing({ found: true, x0: 0, y0: 0, x1: 1000, y1: 800 }, sent, 1)).toBeNull();
  });

  it("ramène les murs dans l'image de travail et écarte les segments aberrants", () => {
    const sent = { width: 1000, height: 800 };
    const walls = answerToWalls(
      {
        found: true,
        x0: 0,
        y0: 0,
        x1: 1000,
        y1: 800,
        walls: [
          { x1: 100, y1: 100, x2: 600, y2: 100, kind: "exterieur" },
          { x1: 200, y1: 100, x2: 200, y2: 400, kind: "cloison" },
          { x1: 300, y1: 300, x2: 302, y2: 301, kind: "cloison" }, // trop court
          { x1: 900, y1: 100, x2: 1400, y2: 100, kind: "cloison" }, // hors image
        ],
      },
      sent,
      0.5,
    );
    expect(walls).toEqual([
      { a: [200, 200], b: [1200, 200], exterior: true },
      { a: [400, 200], b: [400, 800], exterior: false },
    ]);
    expect(answerToWalls({ found: false, x0: 0, y0: 0, x1: 0, y1: 0, walls: [] }, sent, 1)).toEqual(
      [],
    );
  });

  it("applique l'homographie (identité et translation)", () => {
    expect(applyHomography([1, 0, 0, 0, 1, 0, 0, 0, 1], [3, 4])).toEqual([3, 4]);
    expect(applyHomography([1, 0, 10, 0, 1, -5, 0, 0, 1], [3, 4])).toEqual([13, -1]);
  });

  it("ouvre un mur fermé là où une porte est détectée", () => {
    const wall: ReadWall = { a: [0, 0], b: [100, 0], exterior: false };
    const cut = cutWallsAtDoors([wall], [{ position: [50, 2], width: 20, angle: 0 }], 6);
    expect(cut).toEqual([
      { a: [0, 0], b: [40, 0], exterior: false },
      { a: [60, 0], b: [100, 0], exterior: false },
    ]);
    // Porte perpendiculaire ou loin du mur : le mur reste entier.
    expect(
      cutWallsAtDoors([wall], [{ position: [50, 0], width: 20, angle: Math.PI / 2 }], 6),
    ).toEqual([wall]);
    expect(cutWallsAtDoors([wall], [{ position: [50, 30], width: 20, angle: 0 }], 6)).toEqual([
      wall,
    ]);
  });
});
