import { describe, expect, it } from "vitest";
import { withoutTextRows } from "../src/steps/colors";
import { flightPitches, type Tread } from "../src/steps/stairs";

const treads = (count: number, pitch: number, from: number, to: number): Tread[] =>
  Array.from({ length: count }, (_, i) => ({ at: 100 + i * pitch, from, to }));

describe("marches d'escalier", () => {
  it("une volée de traits réguliers donne son espacement", () => {
    const [flight] = flightPitches(treads(9, 10, 0, 50));
    expect(flight!.pitch).toBeCloseTo(10);
    expect(flight!.treads).toBe(9);
  });

  it("des cloisons de sanitaires (peu nombreuses, très espacées) sont ignorées", () => {
    expect(flightPitches(treads(5, 24, 0, 32))).toHaveLength(0);
  });
});

describe("texte en couleur", () => {
  const box = (x: number, y = 0) => ({ x, y, w: 10, h: 12 });

  it("écarte les lettres d'un titre, garde les pictogrammes isolés", () => {
    const title = Array.from({ length: 8 }, (_, i) => box(i * 14));
    const symbols = [box(0, 200), box(40, 200), box(300, 200)];
    expect(withoutTextRows([...title, ...symbols])).toEqual(symbols);
  });
});
