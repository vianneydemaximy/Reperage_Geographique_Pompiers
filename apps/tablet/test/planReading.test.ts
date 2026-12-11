import { describe, expect, it } from "vitest";
import { READ_MAX_SIDE, answerToDrawing, readScale } from "../src/domain/planReading";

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
});
